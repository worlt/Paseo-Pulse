import AsyncStorage from "@react-native-async-storage/async-storage";
import { z } from "zod";
import { pulseHostBinding } from "./pulse-targets";

const key = "@pulse:tasks:v1";
const token = z.string().min(1).max(256);
const schema = z.strictObject({
  serverId: token,
  binding: z.string().length(64),
  agentId: token,
  message: token,
  created: z.number(),
  turn: token.optional(),
  result: z
    .strictObject({ reason: z.enum(["finished", "error"]), timestamp: z.string() })
    .optional(),
});
export type Task = z.infer<typeof schema>;
type Host = Parameters<typeof pulseHostBinding>[0] & { serverId: string };
const limit = 128;
const day = 86400000;
let writes = Promise.resolve();
const listeners = new Set<(serverId: string) => void>();
export function onTaskChange(listener: (serverId: string) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
// Serialize submissions, live evidence, reconnect reads and host removal. Never store message text.
function edit<T>(change: (tasks: Task[]) => T | Promise<T>) {
  const result = writes.then(async () => {
    const raw = await AsyncStorage.getItem(key);
    let tasks: Task[] = [];
    const now = Date.now();
    if (raw) {
      try {
        tasks = z
          .array(schema)
          .max(limit)
          .parse(JSON.parse(raw))
          .filter((t) => t.created <= now && now - t.created < day);
      } catch {
        tasks = [];
      }
    }
    const previous = new Set(tasks.map((t) => t.serverId));
    const value = await change(tasks);
    const next = JSON.stringify(tasks.slice(-limit));
    if (raw !== next && (tasks.length || raw)) {
      if (tasks.length) await AsyncStorage.setItem(key, next);
      else await AsyncStorage.removeItem(key);
      for (const task of tasks) previous.add(task.serverId);
      for (const id of previous) for (const listener of listeners) listener(id);
    }
    return value;
  });
  writes = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
export function recordSubmission(
  host: Host,
  agentId: string,
  message: string | undefined,
  rejected = false,
) {
  if (!message) return Promise.resolve();
  return edit(async (tasks) => {
    const binding = await pulseHostBinding(host);
    const serverId = host.serverId;
    const index = tasks.findIndex(
      (t) =>
        t.serverId === serverId &&
        t.binding === binding &&
        t.agentId === agentId &&
        t.message === message,
    );
    if (rejected) {
      if (index >= 0 && !tasks[index].turn) tasks.splice(index, 1);
    } else if (index < 0)
      tasks.push(schema.parse({ serverId, binding, agentId, message, created: Date.now() }));
  });
}
export function forgetTasks(serverId: string) {
  return edit((tasks) => {
    for (let i = tasks.length - 1; i >= 0; i--)
      if (tasks[i].serverId === serverId) tasks.splice(i, 1);
  });
}
export function readTasks(serverId: string, binding: string) {
  return edit((tasks) => tasks.filter((t) => t.serverId === serverId && t.binding === binding));
}
export function updateTasks(
  serverId: string,
  binding: string,
  agentId: string,
  change: (task: Task) => void | "remove",
) {
  return edit((tasks) => {
    for (let i = tasks.length - 1; i >= 0; i--) {
      const task = tasks[i];
      if (task.serverId !== serverId || task.binding !== binding || task.agentId !== agentId)
        continue;
      if (change(task) === "remove") tasks.splice(i, 1);
      else schema.parse(task);
    }
    return tasks.filter(
      (t) => t.serverId === serverId && t.binding === binding && t.agentId === agentId,
    );
  });
}
export function matchPrompt(
  task: Task,
  item: { clientMessageId?: string; messageId?: string },
  turn?: string,
) {
  if (
    !turn ||
    !token.safeParse(turn).success ||
    (item.clientMessageId ?? item.messageId) !== task.message
  )
    return;
  if (task.turn && task.turn !== turn) return "remove";
  task.turn = turn;
}
