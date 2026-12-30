import { useEffect } from "react";
import { AppRegistry, AppState } from "react-native";
import { isPulseAndroid } from "@/constants/build-profile";
import { useSessionStore } from "@/stores/session-store";
import { pulseSync, type SyncPower, type SyncEvent } from "./pulse-sync";
import type { Transfer } from "@/push-notifications/pulse-transfer";
import { requireOptionalNativeModule } from "expo-modules-core";
import { useAppSettings } from "@/hooks/use-settings";
import { pulsePermission, subscribePulsePermission } from "@/push-notifications/pulse";
import { getHostRuntimeStore } from "./host-runtime";
import { effectiveMode, PulseTimers } from "./pulse-background";
import { pulseNetwork } from "./pulse-network-native";
import { useTranslation } from "react-i18next";

interface Power extends SyncPower {
  limited(): boolean;
  scheduleCheck(delay: number): boolean;
  // Absent from a native build that predates always-on keep-alive.
  startKeepAlive?(title: string, text: string, stop: string): boolean;
  stopKeepAlive?(): void;
  addListener(event: "syncState", listener: (event: SyncEvent) => void): { remove(): void };
  addListener(
    event: "powerChanged" | "resumeCheck" | "timerDue" | "keepAliveStopped" | "keepAliveCheck",
    listener: () => void,
  ): { remove(): void };
}

// Tapping Stop on the keep-alive notification lasts until the process ends.
let keepAliveDeclined = false;
let keepAlivePreference: string | undefined;

if (isPulseAndroid)
  AppRegistry.registerHeadlessTask(
    "PulseSync",
    () => (data: { token: string }) => pulseSync.task(data.token),
  );

function activeTransfer(item: Transfer) {
  const session = useSessionStore.getState().sessions[item.serverId];
  const agent = session?.agents.get(item.agentId);
  return (
    !!agent &&
    !agent.archivedAt &&
    !agent.background &&
    agent.turn.phase === "open" &&
    agent.turn.turnId === item.turn &&
    !agent.pendingPermissions.length &&
    !Array.from(session.pendingPermissions.values()).some((request) => request.agentId === agent.id)
  );
}

let begin: ((title: string, stop: string) => void) | undefined;
export function startPulseSync(title: string, stop: string) {
  begin?.(title, stop);
}

export function PulseBackgroundSettings() {
  const { t } = useTranslation();
  const { settings, isLoading, error } = useAppSettings();
  const preference = settings.pulseBackground ?? "smart";
  const enabled = !isLoading && !error && settings.notifications.enabled;
  const independent = settings.pulseTaskAlerts !== false;
  useEffect(() => {
    const store = getHostRuntimeStore();
    const power = requireOptionalNativeModule<Power>("PulsePower");
    const timers = power?.scheduleCheck
      ? new PulseTimers((delay) => power.scheduleCheck(delay))
      : undefined;
    let current = true;
    let revision = 0;
    let allowed = false;
    let restricted = true;
    let alwaysOn = false;
    const recover = () => {
      if (current) store.recoverPulseNetwork(alwaysOn && !keepAliveDeclined ? "always" : "normal");
    };
    const network = pulseNetwork()?.addListener("networkRestored", recover);
    // Choosing a mode again in settings undoes a Stop tapped on the notification.
    if (preference !== keepAlivePreference) keepAliveDeclined = false;
    keepAlivePreference = preference;
    // Android starts a foreground service only from a visible app, so a start that was refused
    // while hidden is retried on the next return to the foreground.
    const keepAlive = () => {
      if (!power?.startKeepAlive) return;
      if (!alwaysOn || keepAliveDeclined) {
        power.stopKeepAlive?.();
        return;
      }
      if (AppState.currentState !== "active") return;
      power.startKeepAlive(
        t("settings.notifications.background.keepAliveTitle"),
        t("settings.notifications.background.keepAliveText"),
        t("settings.notifications.background.keepAliveStop"),
      );
    };
    const declined = power?.addListener("keepAliveStopped", () => {
      keepAliveDeclined = true;
    });
    const maintenance = power?.addListener("keepAliveCheck", () => {
      if (current && alwaysOn && !keepAliveDeclined && AppState.currentState === "background") {
        store.recoverPulseNetwork("maintenance");
      }
    });
    const sync = power?.addListener("syncState", pulseSync.receive);
    const sessions = useSessionStore.subscribe(() => pulseSync.refresh());
    const hosts = store.subscribeAll(() => pulseSync.refresh());
    begin = (title, stop) => {
      if (power)
        pulseSync.start(
          power,
          (item) => independent && !restricted && activeTransfer(item),
          title,
          stop,
        );
    };
    const refresh = () => {
      // A notification subscription is itself background work. The server-side
      // paseo-notify plugin can emit while no Agent is running, so the smart
      // task-only policy would suspend the connection and lose that event.
      // Keep the notification-capable connection alive whenever local
      // notifications are enabled and permission has been granted.
      const requestedMode = enabled && allowed ? "always" : preference;
      const mode = effectiveMode(requestedMode, enabled && allowed, power?.limited() ?? true);
      store.setPulseMode(mode, timers?.schedule);
      if (restricted && mode !== "stopped" && mode !== "save" && AppState.currentState !== "active")
        recover();
      restricted = mode === "stopped" || mode === "save";
      if (restricted) pulseSync.stop();
      // Only the user's own choice of Always on shows the ongoing notification. The connection
      // mode above is forced to "always" for notifications without holding the phone awake.
      alwaysOn = preference === "always" && mode !== "stopped";
      keepAlive();
    };
    const visibility = () => {
      const visible = AppState.currentState === "active";
      if (visible) store.setAppVisible(true);
      refresh();
      if (!visible) store.setAppVisible(false);
      if (enabled && visible) {
        // A fast switch to the background must not discard the initial permission result.
        const check = ++revision;
        void pulsePermission().then((value) => {
          if (current && check === revision) {
            allowed = value;
            refresh();
          }
          return undefined;
        });
      }
    };
    const unsubscribe = subscribePulsePermission((value) => {
      revision++;
      allowed = value;
      refresh();
    });
    const subscription = power?.addListener("powerChanged", refresh);
    const due =
      timers &&
      power?.addListener("timerDue", () => {
        if (!current) return;
        // A long pause may have expired an idle window before a ping or retry.
        store.refreshPulse();
        timers.flush();
      });
    const resume = power?.addListener("resumeCheck", () => {
      if (current && AppState.currentState !== "active" && !restricted) {
        recover();
        timers?.flush();
      }
    });
    const state = AppState.addEventListener("change", visibility);
    visibility();
    return () => {
      current = false;
      begin = undefined;
      store.setPulseMode("stopped");
      pulseSync.stop();
      power?.stopKeepAlive?.();
      declined?.remove();
      maintenance?.remove();
      sessions();
      hosts();
      sync?.remove();
      network?.remove();
      unsubscribe();
      state.remove();
      subscription?.remove();
      due?.remove();
      resume?.remove();
    };
  }, [enabled, preference, independent, t]);
  return null;
}
