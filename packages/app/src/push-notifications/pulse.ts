import AsyncStorage from "@react-native-async-storage/async-storage";
import type { SessionOutboundMessage } from "@getpaseo/protocol/messages";
import {
  shouldDeliverNotification,
  type NotificationPreferences,
} from "@getpaseo/protocol/notification-preferences";
import { i18n } from "@/i18n/i18next";
import {
  discardPulseTarget,
  reservePulseTarget,
  pulseHostBinding,
  parsePulsePluginOpenTarget,
  findPulseAgentCompletionIdentifiers,
  forgetPulseTargetsUnlessOpening,
  type PulseTarget,
} from "./pulse-targets";

export const pulseChannel = "pulse-tasks-v1";
const askedKey = "@pulse:notification-permission-asked";
let asking: Promise<boolean> | undefined;
const permissionListeners = new Set<(allowed: boolean) => void>();

export function subscribePulsePermission(listener: (allowed: boolean) => void) {
  permissionListeners.add(listener);
  return () => permissionListeners.delete(listener);
}

async function checkPermission(request: boolean) {
  const notifications = await import("expo-notifications");
  const channel =
    (await notifications.getNotificationChannelAsync(pulseChannel)) ??
    (await notifications.setNotificationChannelAsync(pulseChannel, {
      name: "Paseo Pulse",
      importance: notifications.AndroidImportance.HIGH,
      lockscreenVisibility: notifications.AndroidNotificationVisibility.PRIVATE,
    }));
  if (!channel || channel.importance <= notifications.AndroidImportance.NONE) return false;
  const permission = await notifications.getPermissionsAsync();
  if (permission.status === "granted") return true;
  // Expo can report denied even before the first Android 13 prompt.
  if (!request || !permission.canAskAgain || (await AsyncStorage.getItem(askedKey))) return false;
  await AsyncStorage.setItem(askedKey, "1");
  return (await notifications.requestPermissionsAsync()).status === "granted";
}

export function pulsePermission(request = false): Promise<boolean> {
  if (asking) return asking;
  const result = checkPermission(request).catch(() => false);
  if (request) {
    asking = result.then((allowed) => {
      asking = undefined;
      for (const listener of permissionListeners) listener(allowed);
      return allowed;
    });
    return asking;
  }
  return result;
}

export type Attention = Extract<
  SessionOutboundMessage,
  { type: "agent_attention_required" | "terminal_attention_required" }
>;
interface Context {
  verifiedTurn?: string;
  serverId: string;
  host: Parameters<typeof pulseHostBinding>[0];
  eligible: (target: PulseTarget) => NotificationPreferences | undefined;
  pending: (agentId: string) => Promise<readonly { id: string; kind: string }[] | null>;
}

type PluginNotification = Extract<SessionOutboundMessage, { type: "plugin.notification" }>;

export async function deliverPulsePluginNotification(
  message: PluginNotification,
  context: Pick<Context, "serverId" | "host" | "eligible">,
): Promise<boolean> {
  const payload = message.payload;
  const sourceServerId = payload.serverId ?? context.serverId;
  const pulseMobile = payload.pluginId === "paseo-notify" && payload.data?.pulseMobile === true;
  if (
    (payload.pluginId === "paseo-notify" ? !pulseMobile : !payload.shouldNotify) ||
    sourceServerId !== context.serverId ||
    !payload.pluginId.trim() ||
    !payload.notificationId.trim()
  )
    return false;
  const target: PulseTarget = {
    kind: "plugin",
    serverId: context.serverId,
    pluginId: payload.pluginId,
    notificationId: payload.notificationId,
    ...(payload.open ? { open: parsePulsePluginOpenTarget(payload.open) } : {}),
    ...(payload.data ? { data: { ...payload.data } } : {}),
  };
  if (target.kind === "plugin" && target.data) {
    delete target.data.pulseMobile;
    if (Object.keys(target.data).length === 0) delete target.data;
  }
  const preferences = context.eligible(target);
  if (
    !preferences ||
    !shouldDeliverNotification(preferences, { kind: "plugin", pluginId: payload.pluginId }) ||
    !(await pulsePermission())
  )
    return false;

  const binding = await pulseHostBinding(context.host);
  const currentPreferences = context.eligible(target);
  if (
    !currentPreferences ||
    !shouldDeliverNotification(currentPreferences, {
      kind: "plugin",
      pluginId: payload.pluginId,
    })
  )
    return false;
  let identifier: string | null;
  try {
    identifier = await reservePulseTarget({
      target,
      reason: "plugin",
      timestamp: null,
      requestHash: null,
      binding,
    });
  } catch {
    return false;
  }
  if (!identifier) return false;
  try {
    const notifications = await import("expo-notifications");
    await notifications.scheduleNotificationAsync({
      identifier,
      content: { title: payload.title, body: payload.body, sound: "default", autoDismiss: true },
      trigger: { channelId: pulseChannel },
    });
    return true;
  } catch {
    await discardPulseTarget(identifier);
    return false;
  }
}

function getTarget(serverId: string, message: Attention): PulseTarget | null {
  if (message.type === "terminal_attention_required") {
    const { serverId: source, terminalId, workspaceId } = message.payload;
    if ((source !== undefined && source !== serverId) || !workspaceId) return null;
    return { kind: "terminal", serverId, terminalId, workspaceId };
  }
  const { agentId, notification, reason } = message.payload;
  const data = notification?.data;
  if (data && (data.serverId !== serverId || data.agentId !== agentId || data.reason !== reason))
    return null;
  return { kind: "agent", serverId, agentId };
}

async function permissionLabel(context: Context, agentId: string) {
  // Attention can precede the permission feed and carries no request ID.
  const pending = await context.pending(agentId);
  if (!pending?.length) return null;
  const crypto = await import("expo-crypto");
  const requests = await Promise.all(
    pending
      .slice(0, 128)
      .map((request) =>
        crypto.digestStringAsync(
          crypto.CryptoDigestAlgorithm.SHA256,
          JSON.stringify([context.serverId, agentId, request.id]),
        ),
      ),
  );
  if (pending.length !== 1)
    return { body: i18n.t("sidebar.statusBucket.readyToReview"), requestHash: null, requests };
  const request = pending[0];
  let body = i18n.t("settings.notifications.events.agentPermission.label");
  if (request.kind === "other") body = i18n.t("sidebar.statusBucket.readyToReview");
  if (request.kind === "question") body = i18n.t("sidebar.statusBucket.needsInput");
  return { body, requestHash: requests[0], requests };
}

function selected(message: Attention, context: Context) {
  return (
    !isPulseAgentCompletion(message) &&
    (message.payload.shouldNotify ||
      (message.type === "agent_attention_required" && !!context.verifiedTurn))
  );
}
export function isPulseAgentAttention(message: Attention): boolean {
  // paseo-notify owns agent attention events on Pulse.
  return message.type === "agent_attention_required";
}
export function isPulseAgentCompletion(message: Attention): boolean {
  return message.type === "agent_attention_required" && message.payload.reason === "finished";
}

export async function dismissPulseAgentCompletionNotifications(
  serverId: string,
  agentId: string,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  if (!isCurrent()) return;
  const identifiers = await findPulseAgentCompletionIdentifiers(serverId, agentId);
  if (!identifiers.length || !isCurrent()) return;
  const notifications = await import("expo-notifications");
  if (!isCurrent()) return;
  await Promise.all(
    identifiers.map((identifier) =>
      notifications.dismissNotificationAsync(identifier).catch(() => undefined),
    ),
  );
  await forgetPulseTargetsUnlessOpening(identifiers);
}

export function schedulePulseAgentCompletionDismissal(
  serverId: string,
  agentId: string,
  isCurrent: () => boolean,
): () => void {
  let cancelled = false;
  let idle: ReturnType<typeof requestIdleCallback> | undefined;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  const current = () => !cancelled && isCurrent();
  const dismiss = () => {
    if (!current()) return;
    // Cleanup is best-effort and must never reject into the navigation lifecycle.
    void dismissPulseAgentCompletionNotifications(serverId, agentId, current).catch(
      () => undefined,
    );
  };
  // Let navigation and chat layout settle before even reading the registry. Keep busy
  // frames available to the UI by leaving the idle callback without a forced timeout.
  const timer = setTimeout(() => {
    if (!current()) return;
    if (typeof requestIdleCallback === "function") idle = requestIdleCallback(dismiss);
    else fallback = setTimeout(dismiss, 0);
  }, 1500);
  return () => {
    cancelled = true;
    clearTimeout(timer);
    if (idle !== undefined) cancelIdleCallback(idle);
    if (fallback !== undefined) clearTimeout(fallback);
  };
}

function eventTime(message: Attention) {
  return message.type === "agent_attention_required" ? Date.parse(message.payload.timestamp) : null;
}
export async function deliverPulse(message: Attention, context: Context): Promise<boolean> {
  if (!selected(message, context)) return false;
  const target = getTarget(context.serverId, message);
  if (!target) return false;
  const event =
    message.type === "agent_attention_required"
      ? { kind: "agent" as const, reason: message.payload.reason }
      : { kind: "terminal" as const, reason: message.payload.reason };
  const timestamp = eventTime(message);
  if (timestamp !== null && !Number.isFinite(timestamp)) return false;
  const allowed = () => {
    const prefs = context.eligible(target);
    return prefs && shouldDeliverNotification(prefs, event);
  };
  if (!allowed() || !(await pulsePermission()) || !allowed()) return false;
  let body: string;
  let requestHash = null;
  let requests: string[] | undefined;
  if (target.kind === "agent" && event.reason === "permission") {
    const label = await permissionLabel(context, target.agentId);
    if (!label) return false;
    body = label.body;
    requestHash = label.requestHash;
    requests = label.requests;
  } else if (target.kind === "terminal") {
    body =
      event.reason === "needs_input"
        ? i18n.t("settings.notifications.events.terminalNeedsInput.label")
        : i18n.t("settings.notifications.events.terminalFinished.label");
  } else {
    body =
      event.reason === "error"
        ? i18n.t("settings.notifications.events.agentError.label")
        : i18n.t("settings.notifications.events.agentFinished.label");
  }
  const notifications = await import("expo-notifications");
  const binding = await pulseHostBinding(context.host);
  if (!allowed()) return false;
  const identifier = await reservePulseTarget({
    target,
    reason: event.reason,
    timestamp,
    requestHash,
    requests,
    turn: context.verifiedTurn,
    binding,
  });
  if (!identifier) return false;
  try {
    if (allowed()) {
      await notifications.scheduleNotificationAsync({
        identifier,
        content: { title: "Paseo Pulse", body, sound: "default", autoDismiss: true },
        trigger: { channelId: pulseChannel },
      });
      return true;
    }
  } catch {
    // Don't log SDK errors, which can include the payload. Allow a later retry.
    await discardPulseTarget(identifier);
    if (context.verifiedTurn) throw new Error("Local notification unavailable");
    return false;
  }
  await discardPulseTarget(identifier);
  return false;
}
