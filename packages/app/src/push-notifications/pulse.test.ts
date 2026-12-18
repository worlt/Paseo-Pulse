import { createHash } from "node:crypto";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { DEFAULT_CLIENT_SETTINGS, normalizeAppSettings } from "@/hooks/use-settings/storage";
import { createNotificationOpenSource } from "@/notification-open/source.native";
import { resolvePulseTap } from "@/notification-open/pulse";
import { createNotificationOpenRouter } from "@/notification-open/model";
import {
  deliverPulse,
  deliverPulsePluginNotification,
  dismissPulseAgentCompletionNotifications,
  schedulePulseAgentCompletionDismissal,
  isPulseAgentCompletion,
  isPulseAgentAttention,
  pulseChannel,
  pulsePermission,
  subscribePulsePermission,
} from "./pulse";
import {
  forgetPulseHost,
  pendingPulseTap,
  pulseHostBinding,
  reservePulseTarget,
  takePulseTarget,
} from "./pulse-targets";
import { watchPulseTasks } from "./pulse-watch";
import { PulseSync } from "@/runtime/pulse-sync";
import { currentTransfers, transferSource } from "./pulse-transfer";
import { recordSubmission, readTasks, updateTasks, forgetTasks } from "./pulse-tasks";
import type { NotificationRequestInput } from "expo-notifications";

vi.mock("@/constants/build-profile", () => ({
  isPulseBuild: true,
  isPulseAndroid: true,
  isProfileBuild: false,
}));
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "sha256" },
  digestStringAsync: async (algorithm: string, data: string) =>
    createHash(algorithm).update(data).digest("hex"),
}));
const os = vi.hoisted(() => ({
  AndroidImportance: { NONE: 2, HIGH: 6 },
  AndroidNotificationVisibility: { PRIVATE: 2 },
  DEFAULT_ACTION_IDENTIFIER: "default",
  getNotificationChannelAsync: vi.fn<() => Promise<{ importance: number } | null>>(),
  setNotificationChannelAsync: vi.fn(async () => ({ importance: 6 })),
  getPermissionsAsync: vi.fn(async () => ({
    status: "granted",
    canAskAgain: true,
  })),
  requestPermissionsAsync: vi.fn(async () => ({ status: "denied" })),
  scheduleNotificationAsync: vi.fn(async (request: NotificationRequestInput) => request.identifier),
  dismissNotificationAsync: vi.fn(async () => undefined),
  setNotificationHandler: vi.fn(),
  addNotificationResponseReceivedListener: vi.fn(() => ({ remove: vi.fn() })),
  getLastNotificationResponseAsync: vi.fn(),
  clearLastNotificationResponse: vi.fn(),
}));
vi.mock("expo-notifications", () => os);
const storage = vi.hoisted(() => new Map<string, string>());
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    clear: async () => storage.clear(),
    getAllKeys: async () => [...storage.keys()],
    getItem: async (key: string) => storage.get(key) ?? null,
    multiGet: async (keys: string[]) => keys.map((key) => [key, storage.get(key) ?? null]),
    removeItem: async (key: string) => void storage.delete(key),
    setItem: async (key: string, value: string) => void storage.set(key, value),
  },
}));

const host = { serverId: "host-a", createdAt: "2026-01-01", connections: [] };
const prefs = DEFAULT_CLIENT_SETTINGS.notifications;
const context = {
  serverId: host.serverId,
  host,
  eligible: () => prefs,
  pending: async () => [{ id: "private-request", kind: "question" }],
};
function attention(reason: "finished" | "error" | "permission" = "finished", time = 100) {
  return {
    type: "agent_attention_required" as const,
    payload: {
      agentId: "agent-id",
      timestamp: new Date(time).toISOString(),
      reason,
      shouldNotify: true,
      notification: {
        title: "private-title",
        body: "private-chat",
        data: {
          reason,
          serverId: host.serverId,
          agentId: "agent-id",
          workspaceId: "private-old",
        },
      },
    },
  };
}
function terminal() {
  return {
    type: "terminal_attention_required" as const,
    payload: {
      serverId: host.serverId,
      workspaceId: "work",
      terminalId: "term",
      reason: "needs_input" as const,
      shouldNotify: true,
      title: "private-title",
      body: "private-command",
      cwd: "/private-path",
    },
  };
}
function runtime() {
  const client = {
    isConnected: true,
    getLastServerInfoMessage: () => ({ serverId: host.serverId }),
    fetchAgent: vi.fn(async () => ({
      agent: { id: "agent-id", workspaceId: "moved" },
    })),
    listTerminals: vi.fn(async () => ({
      terminals: [{ id: "term", workspaceId: "work" }],
    })),
  };
  const snapshot = {
    connectionStatus: "online" as "online" | "connecting" | "offline",
    connectionEpoch: 1,
    client,
  };
  const hosts = [host];
  const subscribe = vi.fn((_id: string, _onChange: () => void) => vi.fn());
  return {
    getHosts: () => hosts,
    getSnapshot: () => ({ ...snapshot }),
    subscribe,
    snapshot,
    client,
  };
}
function sent(index = 0) {
  return os.scheduleNotificationAsync.mock.calls[index][0];
}
async function send(message: Parameters<typeof deliverPulse>[0] = attention("error")) {
  expect(await deliverPulse(message, context)).toBe(true);
  return sent(os.scheduleNotificationAsync.mock.calls.length - 1).identifier!;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  vi.clearAllMocks();
  os.getNotificationChannelAsync.mockResolvedValue(null);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("delivers eligible plugin alerts locally and stores a host-bound validated tap target", async () => {
  const message = {
    type: "plugin.notification" as const,
    payload: {
      serverId: host.serverId,
      pluginId: "paseo-notify",
      notificationId: "notification-1",
      title: "Build failed",
      body: "Open the report",
      open: {
        type: "screen" as const,
        screenId: "report",
        params: { runId: "42" },
      },
      data: { runId: 42, pulseMobile: true },
      shouldNotify: false,
    },
  };
  expect(await deliverPulsePluginNotification(message, context)).toBe(true);
  const request = sent();
  expect(request.content).toMatchObject({
    title: "Build failed",
    body: "Open the report",
  });
  expect(request.content.data).toBeUndefined();
  const opened = await resolvePulseTap(request.identifier!, runtime());
  expect(opened).toEqual({
    kind: "plugin",
    serverId: host.serverId,
    pluginId: "paseo-notify",
    notificationId: "notification-1",
    open: { type: "screen", screenId: "report", params: { runId: "42" } },
    data: { runId: 42 },
  });
  expect(await deliverPulsePluginNotification(message, context)).toBe(false);
});

it("does not lose a later plugin event when a sender reuses a notification id", async () => {
  const message = {
    type: "plugin.notification" as const,
    payload: {
      serverId: host.serverId,
      pluginId: "paseo-notify",
      notificationId: "reused-id",
      title: "Task finished",
      body: "First event",
      data: { eventId: "turn-1", pulseMobile: true },
      shouldNotify: false,
    },
  };
  expect(await deliverPulsePluginNotification(message, context)).toBe(true);
  expect(
    await deliverPulsePluginNotification(
      {
        ...message,
        payload: {
          ...message.payload,
          body: "Second event",
          data: { eventId: "turn-2", pulseMobile: true },
        },
      },
      context,
    ),
  ).toBe(true);
  expect(os.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
});

it("suppresses built-in agent attention alerts but preserves explicit plugin alerts", async () => {
  expect(isPulseAgentCompletion(attention("finished"))).toBe(true);
  expect(isPulseAgentCompletion(attention("error"))).toBe(false);
  expect(isPulseAgentAttention(attention("finished"))).toBe(true);
  expect(isPulseAgentAttention(attention("error"))).toBe(true);
  expect(isPulseAgentAttention(attention("permission"))).toBe(true);
  expect(await deliverPulse(attention("finished"), context)).toBe(false);
  const message = {
    type: "plugin.notification" as const,
    payload: {
      serverId: host.serverId,
      pluginId: "paseo-notify",
      notificationId: "task-finished",
      title: "推送任务完成了",
      body: "结果已就绪",
      data: { eventId: "turn:agent-id:turn-1:finished", pulseMobile: true },
      shouldNotify: false,
    },
  };
  expect(await deliverPulsePluginNotification(message, context)).toBe(true);
  expect(os.scheduleNotificationAsync).toHaveBeenCalledOnce();
  expect(sent().content).toMatchObject({
    title: "推送任务完成了",
    body: "结果已就绪",
  });
});

it("honors Notify mobile opt-in while enforcing host and plugin notification preferences", async () => {
  const message = {
    type: "plugin.notification" as const,
    payload: {
      serverId: host.serverId,
      pluginId: "paseo-notify",
      notificationId: "notification-2",
      title: "Build failed",
      body: "Details",
      shouldNotify: false,
    },
  };
  expect(await deliverPulsePluginNotification(message, context)).toBe(false);
  expect(
    await deliverPulsePluginNotification(
      {
        ...message,
        payload: {
          ...message.payload,
          data: { pulseMobile: true },
        },
      },
      context,
    ),
  ).toBe(true);
  await AsyncStorage.clear();
  os.scheduleNotificationAsync.mockClear();
  expect(
    await deliverPulsePluginNotification(
      {
        ...message,
        payload: {
          ...message.payload,
          shouldNotify: true,
          serverId: "wrong-host",
        },
      },
      context,
    ),
  ).toBe(false);
  expect(
    await deliverPulsePluginNotification(message, {
      ...context,
      eligible: () => ({
        ...prefs,
        plugins: { enabled: true, muted: ["paseo-notify"] },
      }),
    }),
  ).toBe(false);
  expect(os.scheduleNotificationAsync).not.toHaveBeenCalled();
});

function syncFixture() {
  const power = {
    startSync: vi.fn((_id: string) => true),
    syncSignal: vi.fn(),
    syncCurrent: vi.fn(() => true),
  };
  const sync = new PulseSync();
  const verify = vi.fn();
  const fetch = vi.fn();
  const source = transferSource("host", () => true, verify, fetch);
  const start = (allowed = true) => sync.start(power, () => allowed, "sync", "stop");
  const token = () => power.startSync.mock.calls.at(-1)![0];
  return { power, sync, source, verify, fetch, start, token };
}

it("Pulse requires a bound live turn, starts once, and shares a host check", async () => {
  const { sync, power, source, verify, fetch, start, token } = syncFixture();
  try {
    source.update("a", [{}, { turn: "closed", result: {} }]);
    start();
    expect(sync.snapshot()).toBe("unavailable");
    source.update("a", [{ turn: "first" }]);
    source.update("b", [{ turn: "second" }]);
    start(false);
    expect(power.startSync).not.toHaveBeenCalled();
    start();
    start();
    expect(power.startSync).toHaveBeenCalledOnce();
    const done = sync.task(token());
    for (let i = 0; i < 2; i++) sync.receive({ token: token(), state: "started" });
    expect(fetch).toHaveBeenCalledTimes(2);
    sync.receive({ token: token(), state: "check" });
    expect(verify).toHaveBeenCalledOnce();
    expect(power.syncSignal).toHaveBeenCalledWith(token(), "ack");
    source.progress("a", "other");
    source.progress("b", undefined);
    expect(power.syncSignal).toHaveBeenCalledOnce();
    source.progress("a", "first");
    source.progress("a", "first");
    expect(power.syncSignal).toHaveBeenCalledTimes(2);
    source.update("a", [{ turn: "replacement" }]);
    expect(sync.snapshot()).toBe("started");
    source.remove("b");
    await done;
    expect(sync.snapshot()).toBe("ended");
    expect(power.syncSignal).toHaveBeenLastCalledWith(token(), "stop");
  } finally {
    source.stop();
  }
});

it("Pulse drops queued checks after native expiry even before the end event arrives", async () => {
  const { sync, power, source, verify, start, token } = syncFixture();
  try {
    source.update("agent", [{ turn: "running" }]);
    start();
    const done = sync.task(token());
    power.syncCurrent.mockReturnValue(false);
    sync.receive({ token: token(), state: "check" });
    await done;
    expect(verify).not.toHaveBeenCalled();
    expect(sync.snapshot()).toBe("ended");
  } finally {
    source.stop();
  }
});

it.each(["stopped", "ended", "failed"] as const)(
  "Pulse releases JS on native %s and rejects stale events",
  async (state) => {
    const { sync, source, verify, start, token } = syncFixture();
    try {
      source.update("agent", [{ turn: "turn" }]);
      start();
      const previous = token();
      const done = sync.task(previous);
      sync.receive({ token: previous, state });
      await done;
      start();
      await sync.task(previous);
      sync.receive({ token: previous, state: "check" });
      sync.receive({ token: previous, state: "stopped" });
      expect(verify).not.toHaveBeenCalled();
      expect(sync.snapshot()).toBe("starting");
      const current = sync.task(token());
      sync.stop();
      await current;
      expect(sync.snapshot()).toBe("ended");
    } finally {
      source.stop();
    }
  },
);

it("Pulse releases the old subscription on host change and stops on a thrown probe", async () => {
  const { sync, power, source, verify, start, token } = syncFixture();
  let connected = true;
  const other = transferSource("other", () => connected, vi.fn(), vi.fn());
  try {
    other.update("agent", [{ turn: "x" }]);
    start();
    connected = false;
    sync.refresh();
    expect(sync.snapshot()).toBe("ended");
    source.update("agent", [{ turn: "x" }]);
    power.startSync.mockImplementationOnce(() => {
      throw Error("denied");
    });
    start();
    expect(sync.snapshot()).toBe("failed");
    start();
    const pending = sync.task(token());
    verify.mockImplementation(() => {
      throw Error("closed");
    });
    sync.receive({ token: token(), state: "check" });
    await pending;
    expect(power.syncSignal).toHaveBeenLastCalledWith(token(), "stop");
  } finally {
    source.stop();
    other.stop();
  }
});

it("uses Pulse defaults only for unset choices and posts only category text and random ids", async () => {
  expect(
    normalizeAppSettings({
      notifications: { events: { agentFinished: false } },
    }).notifications.events.agentFinished,
  ).toBe(false);
  await send(attention("error"));
  await send(attention("permission"));
  await deliverPulse(attention("permission", 200), {
    ...context,
    pending: async () => [{ id: "private-tool", kind: "tool" }],
  });
  await send(terminal());
  await send({
    type: "terminal_attention_required",
    payload: { ...terminal().payload, reason: "finished" },
  });
  expect(os.scheduleNotificationAsync.mock.calls.map(([request]) => request.content.body)).toEqual([
    "Agent errored",
    "Needs input",
    "Agent needs permission",
    "Terminal needs input",
    "Terminal finished",
  ]);
  for (const [request] of os.scheduleNotificationAsync.mock.calls) {
    expect(request).toEqual({
      identifier: expect.stringMatching(/^[a-f0-9-]{36}$/),
      trigger: { channelId: pulseChannel },
      content: {
        title: "Paseo Pulse",
        body: expect.any(String),
        sound: "default",
        autoDismiss: true,
      },
    });
  }
  expect(os.setNotificationChannelAsync).toHaveBeenCalledWith(
    pulseChannel,
    expect.objectContaining({ lockscreenVisibility: 2 }),
  );
  expect(
    JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys())),
  ).not.toContain("private-");
});
it("never prompts from an event, coalesces foreground asks, and respects refusal across reentry", async () => {
  os.getPermissionsAsync.mockResolvedValue({
    status: "denied",
    canAskAgain: true,
  });
  expect(await deliverPulse(attention("error"), context)).toBe(false);
  expect(os.requestPermissionsAsync).not.toHaveBeenCalled();
  await Promise.all([pulsePermission(true), pulsePermission(true)]);
  expect(await pulsePermission(true)).toBe(false);
  expect(os.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(os.scheduleNotificationAsync).not.toHaveBeenCalled();
  os.getPermissionsAsync.mockResolvedValue({
    status: "granted",
    canAskAgain: true,
  });
  expect(await deliverPulse(attention(), context)).toBe(false);
  expect(os.scheduleNotificationAsync).not.toHaveBeenCalled();
});
it("updates Pulse background eligibility after the first grant and removes the listener", async () => {
  const changes: boolean[] = [];
  const stop = subscribePulsePermission((value) => changes.push(value));
  try {
    os.getPermissionsAsync.mockResolvedValueOnce({
      status: "denied",
      canAskAgain: true,
    });
    os.requestPermissionsAsync.mockResolvedValueOnce({ status: "granted" });
    await Promise.all([pulsePermission(true), pulsePermission(true)]);
  } finally {
    stop();
  }
  await pulsePermission(true);
  expect(changes).toEqual([true]);
});

it("respects blocked channels, permanent denials, and permission errors", async () => {
  os.getNotificationChannelAsync.mockResolvedValueOnce({ importance: 2 });
  expect(await pulsePermission(true)).toBe(false);
  os.getPermissionsAsync.mockResolvedValueOnce({
    status: "denied",
    canAskAgain: false,
  });
  expect(await pulsePermission(true)).toBe(false);
  os.getPermissionsAsync.mockRejectedValueOnce(new Error("unavailable"));
  expect(await deliverPulse(attention(), context)).toBe(false);
  expect(os.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(os.scheduleNotificationAsync).not.toHaveBeenCalled();
});
it("keeps desktop-selected, focused, muted and mismatched events silent", async () => {
  const desktop = attention();
  desktop.payload.shouldNotify = false;
  const foreign = attention();
  foreign.payload.notification.data.serverId = "host-b";
  const wrong = attention();
  wrong.payload.notification.data.agentId = "wrong";
  const term = terminal();
  term.payload.serverId = "host-b";
  for (const message of [desktop, foreign, wrong, term])
    expect(await deliverPulse(message, context)).toBe(false);
  expect(await deliverPulse(attention(), { ...context, eligible: () => undefined })).toBe(false);
  expect(
    await deliverPulse(attention(), {
      ...context,
      eligible: () => ({ ...prefs, enabled: false }),
    }),
  ).toBe(false);
  expect(
    await deliverPulse(attention(), {
      ...context,
      eligible: () => ({
        ...prefs,
        events: { ...prefs.events, agentFinished: false },
      }),
    }),
  ).toBe(false);
  expect(os.getPermissionsAsync).not.toHaveBeenCalled();
});
it("suppresses internal completion alerts regardless of event age or turn", async () => {
  const older = attention("finished", 99);
  const newer = attention("finished", 101);
  await Promise.all([
    deliverPulse(older, context),
    deliverPulse(newer, { ...context, verifiedTurn: "phone-turn" }),
  ]);
  expect(os.scheduleNotificationAsync).not.toHaveBeenCalled();
});
it("skips resolved and invalidated requests and labels ambiguous requests generically", async () => {
  expect(
    await deliverPulse(attention("permission"), {
      ...context,
      pending: async () => [],
    }),
  ).toBe(false);
  let active = true;
  expect(
    await deliverPulse(attention("permission"), {
      ...context,
      eligible: () => (active ? prefs : undefined),
      pending: async () => {
        active = false;
        return context.pending();
      },
    }),
  ).toBe(false);
  await deliverPulse(attention("permission"), {
    ...context,
    pending: async () => [...(await context.pending()), { id: "other", kind: "tool" }],
  });
  expect(sent().content.body).toBe("Ready to review");
});
it("rolls back a failed schedule, expires targets and drops removed hosts", async () => {
  vi.useFakeTimers();
  os.scheduleNotificationAsync.mockRejectedValueOnce(new Error("failed"));
  expect(await deliverPulse(attention("error"), context)).toBe(false);
  expect(await takePulseTarget(sent().identifier!)).toBeNull();
  const id = await send();
  vi.advanceTimersByTime(86400000);
  expect(await takePulseTarget(id)).toBeNull();
  const second = await send();
  await forgetPulseHost(host.serverId);
  expect(await takePulseTarget(second)).toBeNull();
});
it("checks terminal ownership and limits identical terminal events to a short window", async () => {
  vi.useFakeTimers();
  const service = runtime();
  const id = await send(terminal());
  expect(await deliverPulse(terminal(), context)).toBe(false);
  expect(await resolvePulseTap(id, service)).toEqual({
    kind: "terminal",
    serverId: host.serverId,
    workspaceId: "work",
    terminalId: "term",
  });
  vi.advanceTimersByTime(10001);
  service.client.listTerminals.mockResolvedValue({
    terminals: [{ id: "term", workspaceId: "wrong" }],
  });
  expect(await resolvePulseTap(await send(terminal()), service)).toBeNull();
});
it("waits for cold start, ignores injected routes and consumes the local id once", async () => {
  const service = runtime();
  service.snapshot.connectionStatus = "connecting";
  const id = await send();
  os.getLastNotificationResponseAsync.mockResolvedValueOnce({
    actionIdentifier: "default",
    notification: {
      request: {
        ...sent(),
        content: { data: { serverId: "host-b", agentId: "injected" } },
      },
    },
  });
  const openAgent = vi.fn();
  const other = vi.fn();
  const stop = createNotificationOpenRouter({
    source: createNotificationOpenSource(),
    resolveLocalTap: (key) => resolvePulseTap(key, service),
    finishLocalTap: takePulseTarget,
    openAgent,
    openRoute: other,
    openTerminal: other,
    whenReadyToNavigate: async () => {},
  }).start();
  await vi.waitFor(() => expect(service.subscribe).toHaveBeenCalledTimes(1));
  expect(openAgent).not.toHaveBeenCalled();
  service.snapshot.connectionStatus = "online";
  service.subscribe.mock.calls[0][1]();
  await vi.waitFor(() =>
    expect(openAgent).toHaveBeenCalledWith({
      serverId: "host-a",
      agentId: "agent-id",
      workspaceId: "moved",
    }),
  );
  expect(os.clearLastNotificationResponse).toHaveBeenCalledTimes(1);
  expect(await resolvePulseTap(id, service)).toBeNull();
  expect(other).not.toHaveBeenCalled();
  stop();
});
it("keeps a failed tap for explicit retry, then consumes it after dispatch", async () => {
  const service = runtime();
  const id = await send();
  service.client.fetchAgent.mockRejectedValueOnce(new Error("offline"));
  const openAgent = vi.fn();
  const acknowledge = vi.fn();
  let retry: (() => void) | undefined;
  const stop = createNotificationOpenRouter({
    source: {
      subscribe: () => () => {},
      takeLaunchTap: async () => ({ id, data: undefined }),
      acknowledge,
    },
    resolveLocalTap: (key) => resolvePulseTap(key, service),
    finishLocalTap: takePulseTarget,
    retryLocalTap: (_id, again) => {
      retry = again;
    },
    openAgent,
    openRoute: vi.fn(),
    openTerminal: vi.fn(),
    whenReadyToNavigate: async () => {},
  }).start();
  await vi.waitFor(() => expect(retry).toBeDefined());
  expect(openAgent).not.toHaveBeenCalled();
  expect(await takePulseTarget(id, false)).not.toBeNull();
  retry!();
  await vi.waitFor(() => expect(openAgent).toHaveBeenCalledOnce());
  expect(acknowledge).toHaveBeenCalledOnce();
  expect(await takePulseTarget(id, false)).toBeNull();
  stop();
});

it("offers a failed open after restart without automatically navigating", async () => {
  const service = runtime();
  const id = await send();
  service.snapshot.connectionStatus = "offline";
  expect(await resolvePulseTap(id, service)).toBeNull();
  expect(await pendingPulseTap()).toBe(id);
  const retryLocalTap = vi.fn();
  const openAgent = vi.fn();
  service.snapshot.connectionStatus = "online";
  const stop = createNotificationOpenRouter({
    source: {
      subscribe: () => () => {},
      takeLaunchTap: async () => null,
      acknowledge: vi.fn(),
    },
    pendingLocalTap: pendingPulseTap,
    resolveLocalTap: (key) => resolvePulseTap(key, service),
    finishLocalTap: takePulseTarget,
    retryLocalTap,
    openAgent,
    openRoute: vi.fn(),
    openTerminal: vi.fn(),
    whenReadyToNavigate: async () => {},
  }).start();
  await vi.waitFor(() => expect(retryLocalTap).toHaveBeenCalledOnce());
  expect(openAgent).not.toHaveBeenCalled();
  retryLocalTap.mock.calls[0][1]();
  await vi.waitFor(() => expect(openAgent).toHaveBeenCalledOnce());
  expect(await pendingPulseTap()).toBeNull();
  stop();
});
it("deduplicates overlapping permission sets without losing a new request", async () => {
  for (const ids of [["a", "b"], ["b"], ["b", "c"], ["c", "b"]]) {
    await deliverPulse(attention("permission"), {
      ...context,
      pending: async () => ids.map((id) => ({ id, kind: "tool" })),
    });
  }
  expect(os.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
});

it("observes only bound phone submissions, ignores unrelated turns, and merges duplicate feeds", async () => {
  const binding = await pulseHostBinding(host);
  const agentId = "agent-id";
  await recordSubmission(host, agentId, "m");
  await recordSubmission(host, agentId, "rejected");
  await recordSubmission(host, agentId, "rejected", true);
  expect(await readTasks(host.serverId, binding)).toHaveLength(1);
  expect(
    await readTasks(host.serverId, await pulseHostBinding({ ...host, createdAt: "new" })),
  ).toEqual([]);
  const release = vi.fn();
  const subscribeAgentTimeline = vi.fn((_id: string, _dispatch: (m: unknown) => void) =>
    Object.assign(release, { ready: Promise.resolve() }),
  );
  const fetchAgentTimeline = vi.fn(async () => ({
    agentId,
    agent: { id: agentId, pendingPermissions: [] },
    entries: [
      {
        turnId: "t",
        item: {
          type: "user_message",
          clientMessageId: "m",
          text: "private-body",
        },
      },
    ],
  }));
  const watch = watchPulseTasks(
    host,
    { subscribeAgentTimeline, fetchAgentTimeline } as unknown as Parameters<
      typeof watchPulseTasks
    >[1],
    () => true,
    async (message, verifiedTurn) => {
      await deliverPulse(message, { ...context, verifiedTurn });
    },
    vi.fn(),
  );
  try {
    await vi.waitFor(() => expect(fetchAgentTimeline).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(currentTransfers().map((t) => t.turn)).toEqual(["t"]));
    const dispatch = subscribeAgentTimeline.mock.calls[0][1];
    for (const turnId of ["desktop", "t", "t"])
      dispatch({
        type: "agent_stream",
        payload: {
          agentId,
          event: { type: "turn_completed", turnId },
          timestamp: new Date(100).toISOString(),
        },
      });
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
    expect(currentTransfers()).toEqual([]);
    expect(await deliverPulse(attention("finished", 105), context)).toBe(false);
    expect(os.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await readTasks(host.serverId, binding)).toEqual([]);
    expect(
      JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys())),
    ).not.toContain("private-body");
  } finally {
    watch.stop();
  }
});

it("suppresses internal completion alerts across consecutive phone turns", async () => {
  const first = attention("finished", 100);
  first.payload.shouldNotify = false;
  expect(await deliverPulse(first, { ...context, verifiedTurn: "first" })).toBe(false);
  expect(await deliverPulse(attention("finished", 103), context)).toBe(false);
  expect(await deliverPulse(first, { ...context, verifiedTurn: "second" })).toBe(false);
  expect(await deliverPulse(attention("finished", 104), context)).toBe(false);
  expect(await deliverPulse(attention("finished", 105), context)).toBe(false);
});
it("re-subscribes to a phone task after a temporary timeline error", async () => {
  vi.useFakeTimers();
  const agentId = "retry-agent";
  await recordSubmission(host, agentId, "phone-message");
  const handlers: ((message: never) => void)[] = [];
  const subscribeAgentTimeline = vi.fn((_id: string, handler: (message: never) => void) => {
    handlers.push(handler);
    return Object.assign(vi.fn(), { ready: Promise.resolve() });
  });

  const fetchAgentTimeline = vi.fn(async () => ({
    agentId,
    agent: { id: agentId, pendingPermissions: [] },
    entries: [],
  }));
  const watch = watchPulseTasks(
    host,
    { subscribeAgentTimeline, fetchAgentTimeline } as unknown as Parameters<
      typeof watchPulseTasks
    >[1],
    () => true,
    vi.fn(async () => {}),
  );
  try {
    await vi.waitFor(() => expect(subscribeAgentTimeline).toHaveBeenCalledTimes(1));
    handlers[0]({
      type: "agent.timeline.error",
      payload: { agentId, error: "temporary" },
    } as never);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(subscribeAgentTimeline).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(fetchAgentTimeline).toHaveBeenCalled());
  } finally {
    watch.stop();
  }
});

async function reserveCompletion() {
  return reservePulseTarget({
    target: { kind: "agent", serverId: host.serverId, agentId: "agent-id" },
    reason: "finished",
    timestamp: 100,
    requestHash: null,
    binding: await pulseHostBinding(host),
  });
}

it("waits for a settled focus and an idle callback before reading notifications", async () => {
  const identifier = await reserveCompletion();
  vi.useFakeTimers();
  let runIdle!: IdleRequestCallback;
  const idle = vi.fn((callback: IdleRequestCallback) => {
    runIdle = callback;
    return 1;
  });
  vi.stubGlobal("requestIdleCallback", idle);
  vi.stubGlobal("cancelIdleCallback", vi.fn());
  const read = vi.spyOn(AsyncStorage, "getItem");
  schedulePulseAgentCompletionDismissal(host.serverId, "agent-id", () => true);
  await vi.advanceTimersByTimeAsync(1499);
  expect(idle).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(read).not.toHaveBeenCalled();
  runIdle({ didTimeout: false, timeRemaining: () => 20 });
  await vi.advanceTimersByTimeAsync(0);
  expect(os.dismissNotificationAsync).toHaveBeenCalledWith(identifier);
});

it.each([0, 1500])("cancels pending cleanup after %i ms when focus changes", async (delay) => {
  await reserveCompletion();
  vi.useFakeTimers();
  let runIdle: IdleRequestCallback | undefined;
  vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) => {
    runIdle = callback;
    return 1;
  });
  const cancelIdle = vi.fn();
  vi.stubGlobal("cancelIdleCallback", cancelIdle);
  const read = vi.spyOn(AsyncStorage, "getItem");
  const cancel = schedulePulseAgentCompletionDismissal(host.serverId, "agent-id", () => true);
  await vi.advanceTimersByTimeAsync(delay);
  cancel();
  runIdle?.({ didTimeout: false, timeRemaining: () => 20 });
  await vi.advanceTimersByTimeAsync(2000);
  expect(read).not.toHaveBeenCalled();
  expect(os.dismissNotificationAsync).not.toHaveBeenCalled();
  expect(cancelIdle).toHaveBeenCalledTimes(delay === 1500 ? 1 : 0);
});

it("drops an obsolete focus while its notification registry is being read", async () => {
  const identifier = await reserveCompletion();
  const raw = storage.get("@pulse:notifications:v1")!;
  let completeRead!: (value: string) => void;
  vi.spyOn(AsyncStorage, "getItem").mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        completeRead = resolve;
      }),
  );
  let current = true;
  const work = dismissPulseAgentCompletionNotifications(host.serverId, "agent-id", () => current);
  await vi.waitFor(() => expect(completeRead).toBeDefined());
  current = false;
  completeRead(raw);
  await work;
  expect(os.dismissNotificationAsync).not.toHaveBeenCalled();
  expect(await takePulseTarget(identifier!, false)).not.toBeNull();
});

it("contains storage failures in deferred cleanup when idle callbacks are unavailable", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("requestIdleCallback", undefined);
  vi.spyOn(AsyncStorage, "getItem").mockRejectedValueOnce(new Error("unavailable"));
  schedulePulseAgentCompletionDismissal(host.serverId, "agent-id", () => true);
  await vi.advanceTimersByTimeAsync(1501);
  expect(os.dismissNotificationAsync).not.toHaveBeenCalled();
});

it("dismisses only the finished notification for the manually focused agent", async () => {
  const finished = await reservePulseTarget({
    target: { kind: "agent", serverId: host.serverId, agentId: "agent-id" },
    reason: "finished",
    timestamp: 100,
    requestHash: null,
    binding: await pulseHostBinding(host),
  });
  const pluginFinished = await reservePulseTarget({
    target: {
      kind: "plugin",
      serverId: host.serverId,
      pluginId: "paseo-notify",
      notificationId: "completion-event",
      open: { type: "screen", screenId: "notifications" },
      data: { agentId: "agent-id", kind: "completed" },
    },
    reason: "plugin",
    timestamp: null,
    requestHash: null,
    binding: await pulseHostBinding(host),
  });
  const otherAgent = await reservePulseTarget({
    target: {
      kind: "plugin",
      serverId: host.serverId,
      pluginId: "paseo-notify",
      notificationId: "other-event",
      open: { type: "screen", screenId: "notifications" },
      data: { agentId: "another-agent", kind: "completed" },
    },
    reason: "plugin",
    timestamp: null,
    requestHash: null,
    binding: await pulseHostBinding(host),
  });
  const sameAgentPermission = await reservePulseTarget({
    target: {
      kind: "plugin",
      serverId: host.serverId,
      pluginId: "paseo-notify",
      notificationId: "permission-event",
      open: { type: "agent", agentId: "agent-id" },
      data: { agentId: "agent-id", kind: "permission_waiting" },
    },
    reason: "plugin",
    timestamp: null,
    requestHash: null,
    binding: await pulseHostBinding(host),
  });
  expect(finished).toBeTruthy();
  expect(pluginFinished).toBeTruthy();
  expect(otherAgent).toBeTruthy();
  expect(sameAgentPermission).toBeTruthy();
  await dismissPulseAgentCompletionNotifications(host.serverId, "agent-id");
  expect(os.dismissNotificationAsync).toHaveBeenCalledWith(finished!);
  expect(os.dismissNotificationAsync).toHaveBeenCalledWith(pluginFinished!);
  expect(os.dismissNotificationAsync).toHaveBeenCalledTimes(2);
  expect(await takePulseTarget(finished!, false)).toBeNull();
  expect(await takePulseTarget(pluginFinished!, false)).toBeNull();
  expect(await takePulseTarget(otherAgent!, false)).not.toBeNull();
  expect(os.dismissNotificationAsync).not.toHaveBeenCalledWith(sameAgentPermission);
  expect(await takePulseTarget(sameAgentPermission!, false)).not.toBeNull();
});

it("leaves a completion notification alone while its tap is opening the agent", async () => {
  const identifier = await reservePulseTarget({
    target: { kind: "agent", serverId: host.serverId, agentId: "agent-id" },
    reason: "finished",
    timestamp: 100,
    requestHash: null,
    binding: await pulseHostBinding(host),
  });
  expect(identifier).toBeTruthy();
  await takePulseTarget(identifier!, false, true);
  await dismissPulseAgentCompletionNotifications(host.serverId, "agent-id");
  expect(os.dismissNotificationAsync).not.toHaveBeenCalled();
  expect(await takePulseTarget(identifier!, false)).not.toBeNull();
});

it("preserves a tap that starts while its completion notification is being dismissed", async () => {
  const identifier = await reservePulseTarget({
    target: { kind: "agent", serverId: host.serverId, agentId: "agent-id" },
    reason: "finished",
    timestamp: 100,
    requestHash: null,
    binding: await pulseHostBinding(host),
  });
  let finishDismissal!: () => void;
  os.dismissNotificationAsync.mockImplementationOnce(
    () =>
      new Promise<undefined>((resolve) => {
        finishDismissal = () => resolve(undefined);
      }),
  );
  const dismissal = dismissPulseAgentCompletionNotifications(host.serverId, "agent-id");
  await vi.waitFor(() => expect(os.dismissNotificationAsync).toHaveBeenCalledWith(identifier));
  expect(await takePulseTarget(identifier!, false, true)).not.toBeNull();
  finishDismissal();
  await dismissal;
  expect(await takePulseTarget(identifier!, false)).not.toBeNull();
});
it.each(["turn_failed", "turn_canceled"])(
  "matches a late canonical message after %s and never guesses from idle",
  async (type) => {
    const agentId = "late";
    await recordSubmission(host, agentId, "phone");
    const release = vi.fn();
    let dispatch: (m: unknown) => void = () => {};
    const fetchAgentTimeline = vi.fn(async () => ({
      agentId,
      agent: {
        id: agentId,
        status: "idle",
        attentionReason: "finished",
        pendingPermissions: [],
      },
      entries: [],
    }));
    const subscribeAgentTimeline = (_id: string, handler: typeof dispatch) => {
      dispatch = handler;
      return Object.assign(release, { ready: Promise.resolve() });
    };
    const notify = vi.fn(async () => {});
    const watch = watchPulseTasks(
      host,
      { subscribeAgentTimeline, fetchAgentTimeline } as unknown as Parameters<
        typeof watchPulseTasks
      >[1],
      () => true,
      notify,
    );
    try {
      await vi.waitFor(() => expect(fetchAgentTimeline).toHaveBeenCalledOnce());
      const sendEvent = (event: unknown) =>
        dispatch({
          type: "agent_stream",
          payload: { agentId, event, timestamp: new Date(100).toISOString() },
        });
      sendEvent({ type, turnId: "turn" });
      await vi.waitFor(() => expect(fetchAgentTimeline).toHaveBeenCalledTimes(2));
      expect(notify).not.toHaveBeenCalled();
      sendEvent({
        type: "timeline",
        turnId: "turn",
        item: { type: "user_message", clientMessageId: "phone" },
      });
      await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
      if (type === "turn_failed")
        expect(notify).toHaveBeenCalledWith(
          expect.objectContaining({
            payload: expect.objectContaining({ reason: "error" }),
          }),
          "turn",
        );
      else expect(notify).not.toHaveBeenCalled();
    } finally {
      watch.stop();
    }
  },
);

it("retains confirmed results across a restart and removes detached host records", async () => {
  const binding = await pulseHostBinding(host);
  await recordSubmission(host, "a", "m");
  await updateTasks(host.serverId, binding, "a", (t) => {
    t.turn = "t";
    t.result = { reason: "error", timestamp: new Date(100).toISOString() };
  });
  expect((await readTasks(host.serverId, binding))[0].result?.reason).toBe("error");
  await forgetTasks(host.serverId);
  expect(await readTasks(host.serverId, binding)).toEqual([]);
});
it("rejects push and non-default actions before local lookup", async () => {
  await send();
  const source = createNotificationOpenSource();
  for (const [actionIdentifier, trigger] of [
    ["default", { type: "push", channelId: pulseChannel }],
    ["approve", sent().trigger],
  ]) {
    os.getLastNotificationResponseAsync.mockResolvedValueOnce({
      actionIdentifier,
      notification: { request: { ...sent(), trigger } },
    });
    expect(await source.takeLaunchTap()).toEqual({ id: "", data: undefined });
  }
  expect(await takePulseTarget(sent().identifier!)).not.toBeNull();
});

it("clears an unreadable index and rejects ambiguous notification identifiers", async () => {
  const id = await send();
  const [key] = await AsyncStorage.getAllKeys();
  const raw = await AsyncStorage.getItem(key);
  const [entry] = JSON.parse(raw!);
  await AsyncStorage.setItem(key, JSON.stringify([entry, entry]));
  expect(await takePulseTarget(id)).toBeNull();
  await AsyncStorage.setItem(key, "{");
  expect(await takePulseTarget(id)).toBeNull();
  expect(await AsyncStorage.getItem(key)).toBeNull();
});

it("releases the cold launch listener after the connection deadline", async () => {
  const service = runtime();
  service.snapshot.connectionStatus = "connecting";
  vi.useFakeTimers();
  const id = await send();
  const tap = resolvePulseTap(id, service);
  await vi.waitFor(() => expect(service.subscribe).toHaveBeenCalledOnce());
  await vi.advanceTimersByTimeAsync(8000);
  expect(await tap).toBeNull();
  expect(service.subscribe.mock.results[0].value).toHaveBeenCalledOnce();
  expect(service.client.fetchAgent).not.toHaveBeenCalled();
});

it.each(["removed", "repaired", "offline", "wrong-host", "wrong-agent", "epoch"])(
  "rejects %s targets",
  async (reason) => {
    const service = runtime();
    const id = await send();
    if (reason === "removed") service.getHosts().pop();
    if (reason === "repaired") service.getHosts()[0] = { ...host, createdAt: "different" };
    if (reason === "offline") service.snapshot.connectionStatus = "offline";
    if (reason === "wrong-host")
      service.client.getLastServerInfoMessage = () => ({ serverId: "host-b" });
    if (reason === "wrong-agent")
      service.client.fetchAgent.mockResolvedValue({
        agent: { id: "wrong", workspaceId: "moved" },
      });
    if (reason === "epoch")
      service.client.fetchAgent.mockImplementation(async () => {
        service.snapshot.connectionEpoch++;
        return { agent: { id: "agent-id", workspaceId: "moved" } };
      });
    expect(await resolvePulseTap(id, service)).toBeNull();
  },
);
