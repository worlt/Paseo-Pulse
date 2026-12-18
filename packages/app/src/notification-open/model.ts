import type { JsonValue } from "@getpaseo/protocol/agent-types";
import type { PluginNotificationOpenTarget } from "@getpaseo/protocol/messages";
import { buildHostRootRoute } from "@/utils/host-routes";
import type { NotificationOpenSource, NotificationTap } from "./source";

export const WEB_NOTIFICATION_CLICK_EVENT = "paseo:web-notification-click";

export type NotificationOpenTarget =
  | { kind: "agent"; serverId: string; agentId: string; workspaceId?: string }
  | { kind: "terminal"; serverId: string; workspaceId: string; terminalId: string }
  | {
      kind: "plugin";
      serverId: string;
      pluginId: string;
      notificationId: string;
      open?: PluginNotificationOpenTarget;
      data?: Record<string, JsonValue>;
    }
  | { kind: "host"; serverId: string };

function readId(data: object, key: string): string {
  const value: unknown = Reflect.get(data, key);
  return typeof value === "string" ? value.trim() : "";
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePluginOpenTarget(raw: unknown): PluginNotificationOpenTarget | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const type = readId(raw, "type");
  if (type === "agent") {
    const agentId = readId(raw, "agentId");
    return agentId ? { type: "agent", agentId } : undefined;
  }
  if (type === "workspace") {
    const workspaceId = readId(raw, "workspaceId");
    return workspaceId ? { type: "workspace", workspaceId } : undefined;
  }
  if (type === "screen") {
    const screenId = readId(raw, "screenId");
    if (!screenId) return undefined;
    const rawParams = Reflect.get(raw, "params");
    if (rawParams === undefined) {
      return { type: "screen", screenId };
    }
    if (!isPlainRecord(rawParams)) return undefined;
    const params: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawParams)) {
      if (!key.trim() || typeof value !== "string") return undefined;
      params[key] = value;
    }
    return { type: "screen", screenId, params };
  }
  return undefined;
}

export function parseNotificationOpenTarget(data: unknown): NotificationOpenTarget | null {
  if (!isPlainRecord(data)) return null;
  const serverId = readId(data, "serverId");
  if (!serverId) return null;
  if (readId(data, "kind") === "plugin") {
    const pluginId = readId(data, "pluginId");
    const notificationId = readId(data, "notificationId");
    if (!pluginId || !notificationId) return null;
    const open = parsePluginOpenTarget(Reflect.get(data, "open"));
    const rawData = Reflect.get(data, "data");
    const payloadData = isPlainRecord(rawData) ? (rawData as Record<string, JsonValue>) : undefined;
    return {
      kind: "plugin",
      serverId,
      pluginId,
      notificationId,
      ...(open ? { open } : {}),
      ...(payloadData ? { data: payloadData } : {}),
    };
  }
  const workspaceId = readId(data, "workspaceId");
  const terminalId = readId(data, "terminalId");
  if (workspaceId && terminalId) return { kind: "terminal", serverId, workspaceId, terminalId };
  const agentId = readId(data, "agentId");
  if (agentId) return { kind: "agent", serverId, agentId };
  return { kind: "host", serverId };
}

interface NotificationOpenRouterDeps {
  source: NotificationOpenSource;
  resolveLocalTap?: (identifier: string) => Promise<NotificationOpenTarget | null>;
  finishLocalTap?: (identifier: string) => Promise<unknown>;
  pendingLocalTap?: () => Promise<string | null>;
  retryLocalTap?: (identifier: string, retry: () => void, cancel: () => void) => void;
  openAgent: (target: { serverId: string; agentId: string; workspaceId?: string }) => void;
  openRoute: (route: string) => void;
  openTerminal: (target: Extract<NotificationOpenTarget, { kind: "terminal" }>) => void;
  openPlugin?: (
    target: Extract<NotificationOpenTarget, { kind: "plugin" }>,
  ) => void | Promise<void>;
  whenReadyToNavigate: () => Promise<void>;
}

export function createNotificationOpenRouter(deps: NotificationOpenRouterDeps) {
  const handledIds = new Set<string>();
  let launchTaken = false;
  let latestTap = 0;
  async function receive(tap: NotificationTap, retrying = false) {
    if (deps.resolveLocalTap && !tap.id) {
      deps.source.acknowledge(tap);
      return;
    }
    if (!retrying && handledIds.has(tap.id)) return;
    handledIds.add(tap.id);
    const sequence = ++latestTap;
    await deps.whenReadyToNavigate();
    const target = deps.resolveLocalTap
      ? await deps.resolveLocalTap(tap.id).catch(() => null)
      : parseNotificationOpenTarget(tap.data);
    if (deps.resolveLocalTap && sequence !== latestTap) return;
    const finish = () => {
      void deps.finishLocalTap?.(tap.id).catch(() => undefined);
    };
    const offerRetry = () => {
      deps.retryLocalTap?.(
        tap.id,
        () => {
          if (sequence === latestTap) void receive(tap, true);
        },
        () => {
          if (sequence === latestTap) finish();
        },
      );
    };
    async function dispatch() {
      if (target?.kind === "agent") {
        deps.openAgent({
          serverId: target.serverId,
          agentId: target.agentId,
          ...(target.workspaceId ? { workspaceId: target.workspaceId } : {}),
        });
      } else if (target?.kind === "terminal") {
        deps.openTerminal(target);
      } else if (target?.kind === "plugin") {
        if (deps.openPlugin) {
          await deps.openPlugin(target);
        } else {
          deps.openRoute(buildHostRootRoute(target.serverId));
        }
      } else if (target?.kind === "host") {
        deps.openRoute(buildHostRootRoute(target.serverId));
      }
    }
    try {
      await dispatch();
      if (deps.resolveLocalTap && sequence !== latestTap) return;
      if (deps.resolveLocalTap) {
        if (target) finish();
        else offerRetry();
      }
    } catch (error) {
      if (!deps.resolveLocalTap) throw error;
      offerRetry();
    }
    if (!retrying) deps.source.acknowledge(tap);
  }
  return {
    start() {
      const beforeLaunch = latestTap;
      const unsubscribe = deps.source.subscribe((tap) => {
        void receive(tap);
      });
      if (!launchTaken) {
        launchTaken = true;
        void deps.source
          .takeLaunchTap()
          .then(async (tap) => {
            if (deps.resolveLocalTap && latestTap !== beforeLaunch) return undefined;
            if (tap) return receive(tap);
            if (!deps.pendingLocalTap) return undefined;
            await deps.whenReadyToNavigate();
            const id = await deps.pendingLocalTap();
            if (id && latestTap === beforeLaunch)
              deps.retryLocalTap?.(
                id,
                () => {
                  if (latestTap === beforeLaunch) void receive({ id, data: undefined }, true);
                },
                () => {
                  if (latestTap === beforeLaunch)
                    void deps.finishLocalTap?.(id).catch(() => undefined);
                },
              );
            return undefined;
          })
          .catch(() => undefined);
      }
      return unsubscribe;
    },
  };
}
