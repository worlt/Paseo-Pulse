import AsyncStorage from "@react-native-async-storage/async-storage";
import { Buffer } from "buffer";
import { z } from "zod";
import type { HostProfile } from "@/types/host-connection";

// Never put routing identifiers in the system tray or accept a destination from intent extras.
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const jsonValue: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(jsonValue),
    z.record(z.string(), jsonValue),
  ]),
);
const pluginOpen = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("agent"),
    agentId: z.string().min(1).max(256),
  }),
  z.strictObject({
    type: z.literal("workspace"),
    workspaceId: z.string().min(1).max(256),
  }),
  z.strictObject({
    type: z.literal("screen"),
    screenId: z.string().min(1).max(256),
    params: z.record(z.string(), z.string()).optional(),
  }),
]);
export type PulsePluginOpenTarget = z.infer<typeof pluginOpen>;
export function parsePulsePluginOpenTarget(raw: unknown): PulsePluginOpenTarget | undefined {
  const result = pluginOpen.safeParse(raw);
  return result.success ? result.data : undefined;
}
export async function pulseHostBinding(host: Pick<HostProfile, "createdAt" | "connections">) {
  const crypto = await import("expo-crypto");
  const keys = host.connections
    .flatMap((item) => (item.type === "relay" ? [item.daemonPublicKeyB64] : []))
    .sort();
  return crypto.digestStringAsync(
    crypto.CryptoDigestAlgorithm.SHA256,
    JSON.stringify([host.createdAt, keys]),
  );
}
const targetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("agent"), serverId: id, agentId: id }),
  z.strictObject({
    kind: z.literal("terminal"),
    serverId: id,
    terminalId: id,
    workspaceId: id,
  }),
  z.strictObject({
    kind: z.literal("plugin"),
    serverId: id,
    pluginId: z.string().min(1).max(256),
    notificationId: z.string().min(1).max(256),
    open: pluginOpen.optional(),
    data: z.record(z.string(), jsonValue).optional(),
  }),
]);
export type PulseTarget = z.infer<typeof targetSchema>;
const entrySchema = z.strictObject({
  identifier: z.uuid().nullable(),
  target: targetSchema,
  created: z.number(),
  reason: z.enum(["finished", "error", "permission", "needs_input", "plugin"]),
  timestamp: z.number().nullable(),
  requestHash: z.string().length(64).nullable(),
  requests: z.array(z.string().length(64)).max(128).optional(),
  turn: z.string().min(1).max(256).optional(),
  attentionTime: z.number().optional(),
  opening: z.boolean().optional(),
  binding: z.string().length(64),
});
type Entry = z.infer<typeof entrySchema>;
const storageKey = "@pulse:notifications:v1";
const lifetime = 24 * 60 * 60 * 1000;
const limit = 128;
let writes = Promise.resolve();

// Serialize read-modify-write across hosts, the launch response and the live listener.
function edit<T>(change: (entries: Entry[]) => T): Promise<T> {
  const result = writes.then(async () => {
    const raw = await AsyncStorage.getItem(storageKey);
    const now = Date.now();
    let saved: Entry[] = [];
    if (raw) {
      try {
        saved = z.array(entrySchema).max(limit).parse(JSON.parse(raw));
      } catch {
        await AsyncStorage.removeItem(storageKey);
      }
    }
    const entries = saved.filter((entry) => entry.created <= now && now - entry.created < lifetime);
    const value = change(entries);
    const next = JSON.stringify(entries.slice(-limit));
    if (raw !== next) {
      if (entries.length) await AsyncStorage.setItem(storageKey, next);
      else if (raw) await AsyncStorage.removeItem(storageKey);
    }
    return value;
  });
  writes = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

type Reservation = Omit<Entry, "identifier" | "created">;
function sameAgentEvent(entry: Entry, event: Reservation) {
  if (event.requests) return false;
  if (entry.turn && event.turn) return entry.turn === event.turn;
  if (entry.timestamp === null || event.timestamp === null) return false;
  if (!entry.turn && !event.turn) return entry.timestamp >= event.timestamp;
  // Only deduplicate presentation. Never use attention time to establish task ownership.
  if (entry.attentionTime !== undefined) return entry.attentionTime === event.timestamp;
  if (Math.abs(entry.timestamp - event.timestamp) > 10000) return false;
  entry.attentionTime = event.turn ? entry.timestamp : event.timestamp;
  if (event.turn) entry.turn = event.turn;
  return true;
}

function samePluginNotification(entry: Entry, target: Extract<PulseTarget, { kind: "plugin" }>) {
  const previous = entry.target;
  if (
    previous.kind !== "plugin" ||
    previous.pluginId !== target.pluginId ||
    previous.notificationId !== target.notificationId
  )
    return false;

  // Paseo assigns a fresh notificationId for each send. Keep the local guard for
  // duplicate delivery, while allowing a reused id to represent a new event.
  const previousEventId = previous.data?.eventId;
  const nextEventId = target.data?.eventId;
  if (typeof previousEventId === "string" && typeof nextEventId === "string")
    return previousEventId === nextEventId;
  return true;
}
export function reservePulseTarget(event: Reservation) {
  const target = targetSchema.parse(event.target);
  if (target.kind === "plugin" && Buffer.byteLength(JSON.stringify(target), "utf8") > 4096) {
    throw new Error("Plugin notification target exceeds local storage limit");
  }
  return edit((entries) => {
    const created = Date.now();
    if (
      entries.some((entry) => {
        const previous = entry.target;
        if (
          entry.binding !== event.binding ||
          previous.serverId !== target.serverId ||
          entry.reason !== event.reason
        )
          return false;
        if (target.kind === "agent") {
          if (previous.kind !== "agent" || previous.agentId !== target.agentId) return false;
          return sameAgentEvent(entry, event);
        }
        if (target.kind === "plugin") {
          return samePluginNotification(entry, target);
        }
        // Terminal events have neither a turn id nor a timestamp.
        return (
          previous.kind === "terminal" &&
          previous.terminalId === target.terminalId &&
          previous.workspaceId === target.workspaceId &&
          created - entry.created < 10000
        );
      })
    )
      return null;
    if (
      event.requests &&
      target.kind === "agent" &&
      event.requests.every((hash) =>
        entries.some(
          (entry) =>
            entry.binding === event.binding &&
            entry.target.serverId === target.serverId &&
            entry.target.kind === "agent" &&
            entry.target.agentId === target.agentId &&
            (entry.requestHash === hash || entry.requests?.includes(hash)),
        ),
      )
    )
      return null;
    const identifier = crypto.randomUUID();
    entries.push({ ...event, target, identifier, created });
    return identifier;
  });
}

export function pendingPulseTap() {
  return edit(
    (entries) => entries.find((entry) => entry.opening && entry.identifier)?.identifier ?? null,
  );
}
export function takePulseTarget(identifier: string, consume = true, opening = false) {
  return edit((entries) => {
    const matches = entries.filter((candidate) => candidate.identifier === identifier);
    if (matches.length !== 1 || !identifier) return null;
    const entry = matches[0];
    if (opening) {
      for (const other of entries) delete other.opening;
      entry.opening = true;
    }
    if (consume) entry.identifier = null;
    return { target: entry.target, binding: entry.binding };
  });
}

export function discardPulseTarget(identifier: string) {
  return edit((entries) => {
    const index = entries.findIndex((entry) => entry.identifier === identifier);
    if (index >= 0) entries.splice(index, 1);
  });
}

function isPulseAgentCompletion(entry: Entry, serverId: string, agentId: string) {
  const isAgentCompletion =
    entry.reason === "finished" &&
    entry.target.kind === "agent" &&
    entry.target.agentId === agentId;
  const isPluginCompletion =
    entry.reason === "plugin" &&
    entry.target.kind === "plugin" &&
    entry.target.data?.kind === "completed" &&
    (entry.target.open?.type === "agent"
      ? entry.target.open.agentId === agentId
      : entry.target.data.agentId === agentId);
  return entry.target.serverId === serverId && (isAgentCompletion || isPluginCompletion);
}

export function findPulseAgentCompletionIdentifiers(serverId: string, agentId: string) {
  return edit((entries) =>
    entries.flatMap((entry) =>
      entry.identifier && !entry.opening && isPulseAgentCompletion(entry, serverId, agentId)
        ? [entry.identifier]
        : [],
    ),
  );
}

export function forgetPulseTargetsUnlessOpening(identifiers: string[]) {
  if (!identifiers.length) return Promise.resolve();
  const selected = new Set(identifiers);
  return edit((entries) => {
    for (const entry of entries) {
      if (entry.identifier && selected.has(entry.identifier) && !entry.opening) {
        entry.identifier = null;
      }
    }
  });
}

export function forgetPulseHost(serverId: string) {
  return edit((entries) => {
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].target.serverId === serverId) entries.splice(i, 1);
    }
  });
}
