import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { Attention } from "./pulse";
import { transferSource } from "./pulse-transfer";
import { pulseHostBinding } from "./pulse-targets";
import { matchPrompt, onTaskChange, readTasks, updateTasks, type Task } from "./pulse-tasks";

type Client = Pick<DaemonClient, "subscribeAgentTimeline" | "fetchAgentTimeline">;
type Update = Parameters<Parameters<Client["subscribeAgentTimeline"]>[1]>[0];
type Notify = (message: Attention, turn: string) => Promise<void>;

// Keep only a scoped observation on the existing client. No alternate socket or polling timer.
export function watchPulseTasks(
  host: Parameters<typeof pulseHostBinding>[0] & { serverId: string },
  client: Client,
  current: () => boolean,
  notify: Notify,
  verify?: () => void,
) {
  const { serverId } = host;
  const binding = pulseHostBinding(host);
  const subscriptions = new Map<string, () => void>();
  const ready = new Set<string>();
  const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const retryAttempts = new Map<string, number>();
  const outcomes = new Map<string, Task["result"] | "cancel">();
  const identity = (agentId: string, turn: string) => JSON.stringify([agentId, turn]);
  function applyOutcome(task: Task) {
    if (!task.turn) return;
    const result = outcomes.get(identity(task.agentId, task.turn));
    if (result === "cancel") return "remove";
    if (result) task.result = result;
  }
  let stopped = false;
  let queue = Promise.resolve();
  const live = () => !stopped && current();
  const transfers = verify ? transferSource(serverId, live, verify, refresh) : undefined;
  function enqueue(run: (hash: string) => Promise<void>) {
    queue = queue
      .then(async () => {
        const hash = await binding;
        if (live()) return run(hash);
        return undefined;
      })
      .catch(() => undefined);
  }
  function publish(
    agentId: string,
    turn: string,
    reason: "finished" | "error" | "permission",
    timestamp: string,
  ) {
    return notify(
      {
        type: "agent_attention_required",
        payload: { agentId, reason, timestamp, shouldNotify: false },
      },
      turn,
    );
  }
  async function flush(hash: string, agentId: string, tasks: Task[]) {
    const sent = new Set<string>();
    for (const { turn, result } of tasks) {
      if (!turn || !result || sent.has(turn) || !live()) continue;
      await publish(agentId, turn, result.reason, result.timestamp);
      if (!live()) return;
      sent.add(turn);
      await updateTasks(serverId, hash, agentId, (task) =>
        task.turn === turn ? "remove" : undefined,
      );
    }
  }
  async function reconcile(hash: string, agentId: string) {
    if (!subscriptions.has(agentId)) return;
    const page = await client.fetchAgentTimeline(agentId, {
      direction: "tail",
      limit: 48,
      timeout: 5000,
    });
    if (!live() || page.agentId !== agentId || page.gap || page.hasNewer) return;
    const agent = page.agent;
    if (!agent || agent.id !== agentId) return;
    if (agent.archivedAt || agent.background || agent.internal) {
      await updateTasks(serverId, hash, agentId, () => "remove");
      return;
    }
    const tasks = await updateTasks(serverId, hash, agentId, (task) => {
      for (const { item, turnId } of page.entries) {
        if (item.type === "user_message" && matchPrompt(task, item, turnId) === "remove")
          return "remove";
      }
      return applyOutcome(task);
    });
    await flush(hash, agentId, tasks);
    const turn = agent.activeTurn?.turnId;
    // History rows lack a terminal disposition. Idle, attentionReason and timestamps alone are insufficient.
    if (
      live() &&
      turn &&
      agent.pendingPermissions.length &&
      tasks.some((t) => t.turn === turn && !t.result)
    ) {
      await publish(agentId, turn, "permission", agent.attentionTimestamp ?? agent.updatedAt);
    }
  }
  const refreshing = new Set<string>();
  function refresh(agentId: string) {
    if (refreshing.has(agentId)) return;
    refreshing.add(agentId);
    enqueue((hash) => {
      refreshing.delete(agentId);
      return reconcile(hash, agentId);
    });
  }
  function retry(agentId: string) {
    if (!live() || retryTimers.has(agentId)) return;
    const attempt = retryAttempts.get(agentId) ?? 0;
    retryAttempts.set(agentId, Math.min(attempt + 1, 5));
    const delay = Math.min(1000 * 2 ** attempt, 30000);
    retryTimers.set(
      agentId,
      setTimeout(() => {
        retryTimers.delete(agentId);
        if (live()) sync();
      }, delay),
    );
  }
  function handle(agentId: string, message: Update) {
    if (!live() || message.payload.agentId !== agentId) return;
    if (message.type === "agent.timeline.error") {
      transfers?.remove(agentId);
      ready.delete(agentId);
      subscriptions.delete(agentId);
      retry(agentId);
      return;
    }
    if (message.type !== "agent_stream") {
      transfers?.remove(agentId);
      if (message.type !== "agent.timeline.subscription_restored")
        enqueue(async (hash) => {
          for (const key of outcomes.keys())
            if (key.startsWith("[" + JSON.stringify(agentId) + ",")) outcomes.delete(key);
          await updateTasks(serverId, hash, agentId, (task) => {
            delete task.turn;
            delete task.result;
          });
        });
      refresh(agentId);
      if (transfers) sync();
      return;
    }
    const { event, timestamp } = message.payload;
    if (event.type === "timeline") transfers?.progress(agentId, event.turnId);
    if (event.type === "timeline" && event.item.type === "user_message") {
      const item = event.item;
      enqueue(async (hash) => {
        const tasks = await updateTasks(serverId, hash, agentId, (t) => {
          if (matchPrompt(t, item, event.turnId) === "remove") return "remove";
          return applyOutcome(t);
        });
        await flush(hash, agentId, tasks);
      });
      return;
    }
    if (
      event.type !== "turn_completed" &&
      event.type !== "turn_failed" &&
      event.type !== "turn_canceled"
    )
      return;
    const turn = event.turnId;
    if (!turn || !Number.isFinite(Date.parse(timestamp))) return;
    enqueue(async (hash) => {
      outcomes.set(
        identity(agentId, turn),
        event.type === "turn_canceled"
          ? "cancel"
          : { reason: event.type === "turn_completed" ? "finished" : "error", timestamp },
      );
      if (outcomes.size > 128) outcomes.delete(outcomes.keys().next().value!);
      let tasks = await readTasks(serverId, hash);
      if (tasks.some((t) => t.agentId === agentId && !t.turn)) {
        await reconcile(hash, agentId).catch(() => undefined);
      }
      if (!live()) return;
      tasks = await updateTasks(serverId, hash, agentId, applyOutcome);
      await flush(hash, agentId, tasks);
    });
  }
  function sync() {
    enqueue(async (hash) => {
      const tasks = await readTasks(serverId, hash);
      if (!live()) return;
      const wanted = new Set(tasks.map((task) => task.agentId));
      for (const [id, stop] of subscriptions)
        if (!wanted.has(id)) {
          const timer = retryTimers.get(id);
          if (timer) clearTimeout(timer);
          retryTimers.delete(id);
          retryAttempts.delete(id);
          transfers?.remove(id);
          ready.delete(id);
          stop();
          subscriptions.delete(id);
        }
      for (const id of wanted) {
        if (subscriptions.has(id)) {
          if (ready.has(id))
            transfers?.update(
              id,
              tasks.filter((task) => task.agentId === id),
            );
          continue;
        }
        const sub = client.subscribeAgentTimeline(id, (message) => handle(id, message));
        subscriptions.set(id, sub);
        void sub.ready
          .then(() => {
            if (live() && subscriptions.get(id) === sub) {
              retryAttempts.delete(id);
              ready.add(id);
              refresh(id);
              if (transfers) sync();
            }
            return undefined;
          })
          .catch(() => {
            if (subscriptions.get(id) === sub) {
              subscriptions.delete(id);
              retry(id);
            }
          });
      }
    });
  }
  const unsubscribe = onTaskChange((id) => {
    if (id === serverId) sync();
  });
  sync();
  return {
    refresh,
    stop() {
      stopped = true;
      for (const timer of retryTimers.values()) clearTimeout(timer);
      retryTimers.clear();
      transfers?.stop();
      unsubscribe();
      for (const stop of subscriptions.values()) stop();
      subscriptions.clear();
    },
  };
}
