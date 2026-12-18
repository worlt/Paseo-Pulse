import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { pulseSync } from "@/runtime/pulse-sync";
import { startPulseSync } from "@/runtime/pulse-background-settings";
import { useTranslation } from "react-i18next";
import { Linking, Text, View } from "react-native";
import { Button } from "@/components/ui/button";
import { isPulseAndroid } from "@/constants/build-profile";
import { useAppVisible } from "@/hooks/use-app-visible";
import { pulsePermission } from "@/push-notifications/pulse";
import { StyleSheet } from "react-native-unistyles";
import { normalizeNotificationPreferences } from "@getpaseo/protocol/notification-preferences";
import { SettingsCard, SettingsRow, SettingsSection, SettingsSelect } from "@/components/settings";
import { smartMinutes, type PulseMode } from "@/runtime/pulse-background";
import {
  collectNotificationPlugins,
  hasConnectedHostMissingPushPreferences,
  setNotificationEventEnabled,
  setNotificationPluginMuted,
  type NotificationEventKey,
} from "@/components/settings/notifications-model";
import { Alert } from "@/components/ui/alert";
import { Switch } from "@/components/ui/switch";
import { isNative } from "@/constants/platform";
import { DesktopNotificationsSection } from "@/desktop/components/desktop-notifications-section";
import { useAppSettings } from "@/hooks/use-settings";
import { useConfiguredPluginsAcrossHosts } from "@/plugins/plugin-list";
import { useInstalledPlugins } from "@/plugins/registry";
import { useHosts } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";

const EVENT_KEYS: readonly NotificationEventKey[] = [
  "agentPermission",
  "agentError",
  "agentFinished",
  "terminalNeedsInput",
  "terminalFinished",
];

interface EventSwitchRowProps {
  eventKey: NotificationEventKey;
  label: string;
  description: string;
  value: boolean;
  disabled: boolean;
  onChange: (eventKey: NotificationEventKey, value: boolean) => void;
}

function EventSwitchRow({
  eventKey,
  label,
  description,
  value,
  disabled,
  onChange,
}: EventSwitchRowProps) {
  const handleChange = useCallback(
    (nextValue: boolean) => {
      onChange(eventKey, nextValue);
    },
    [eventKey, onChange],
  );

  return (
    <SettingsRow label={label} hint={description}>
      <Switch
        value={value}
        onValueChange={handleChange}
        disabled={disabled}
        accessibilityLabel={label}
        testID={`notifications-event-${eventKey}-switch`}
      />
    </SettingsRow>
  );
}

interface PluginSwitchRowProps {
  pluginId: string;
  label: string;
  muted: boolean;
  disabled: boolean;
  onToggleMuted: (pluginId: string, muted: boolean) => void;
}

function PluginSwitchRow({
  pluginId,
  label,
  muted,
  disabled,
  onToggleMuted,
}: PluginSwitchRowProps) {
  const handleChange = useCallback(
    (enabled: boolean) => {
      onToggleMuted(pluginId, !enabled);
    },
    [onToggleMuted, pluginId],
  );

  return (
    <SettingsRow label={label} hint={label !== pluginId ? pluginId : undefined}>
      <Switch
        value={!muted}
        onValueChange={handleChange}
        disabled={disabled}
        accessibilityLabel={label}
        testID={`notifications-plugin-switch-${pluginId}`}
      />
    </SettingsRow>
  );
}

function PulsePermissionRow() {
  const { t } = useTranslation();
  const visible = useAppVisible();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    void pulsePermission().then((value) => {
      if (active) setAllowed(value);
      return undefined;
    });
    return () => {
      active = false;
    };
  }, [visible]);
  const openSettings = useCallback(() => {
    void Linking.openSettings().catch(() => setAllowed(false));
  }, []);
  const status = allowed
    ? t("desktop.permissions.notifications.allowed")
    : t("desktop.permissions.notifications.denied");
  return (
    <SettingsRow
      label={t("settings.notifications.permission")}
      hint={allowed === null ? t("common.loading") : status}
    >
      <Button variant="outline" onPress={openSettings}>
        {t("settings.title")}
      </Button>
    </SettingsRow>
  );
}

function PulseBackgroundSection() {
  const { t } = useTranslation();
  const { settings, updateSettings, isLoading } = useAppSettings();
  const mode = settings.pulseBackground ?? "smart";
  const status = useSyncExternalStore(pulseSync.subscribe, pulseSync.snapshot, pulseSync.snapshot);
  const syncing = status === "starting" || status === "started";
  const syncHint = {
    starting: t("common.loading"),
    started: t("settings.notifications.background.syncTitle"),
    ended: t("settings.notifications.background.syncEnded"),
    idle: t("settings.notifications.background.syncHint"),
    failed: undefined,
    unavailable: undefined,
  }[status];
  const start = useCallback(
    () =>
      startPulseSync(
        t("settings.notifications.background.syncTitle"),
        t("settings.notifications.background.syncStop"),
      ),
    [t],
  );
  const [failed, setFailed] = useState(false);
  const choose = useCallback(
    (pulseBackground: PulseMode) => {
      setFailed(false);
      void updateSettings({ pulseBackground }).catch(() => setFailed(true));
    },
    [updateSettings],
  );
  const stop = useCallback(() => choose("stopped"), [choose]);
  const toggleTasks = useCallback(
    (pulseTaskAlerts: boolean) => {
      setFailed(false);
      void updateSettings({ pulseTaskAlerts }).catch(() => setFailed(true));
    },
    [updateSettings],
  );
  const options = (["smartShort", "smart", "smartLong", "save", "always", "stopped"] as const).map(
    (value) => ({
      value,
      label:
        value === "save" || value === "always" || value === "stopped"
          ? t(`settings.notifications.background.${value}`)
          : t("settings.notifications.background.smart", { minutes: smartMinutes(value) }),
    }),
  );
  return (
    <SettingsSection title="Paseo Pulse">
      <SettingsCard>
        <SettingsRow
          label={t("settings.notifications.background.tasks")}
          hint={t("settings.notifications.background.tasksHint")}
        >
          <Switch
            value={settings.pulseTaskAlerts !== false}
            onValueChange={toggleTasks}
            disabled={isLoading || !settings.notifications.enabled}
          />
        </SettingsRow>
        <SettingsSelect<PulseMode>
          label={t("settings.notifications.background.label")}
          hint={
            mode === "save" || mode === "always" || mode === "stopped"
              ? t(`settings.notifications.background.${mode}Hint`)
              : t("settings.notifications.background.smartHint", { minutes: smartMinutes(mode) })
          }
          value={mode}
          options={options}
          onValueChange={choose}
          disabled={isLoading}
        />
        <SettingsRow
          hint={t("settings.notifications.background.limit")}
          error={failed ? t("settings.notifications.background.failed") : undefined}
        >
          <Button variant="outline" onPress={stop} disabled={isLoading || mode === "stopped"}>
            {t("settings.notifications.background.stop")}
          </Button>
        </SettingsRow>
        <SettingsRow
          label={t("settings.notifications.background.syncLabel")}
          hint={syncHint}
          error={
            status === "failed" || status === "unavailable"
              ? t("settings.notifications.background.syncUnavailable")
              : undefined
          }
        >
          <Button
            variant="outline"
            onPress={syncing ? pulseSync.stop : start}
            disabled={
              !syncing &&
              (isLoading ||
                !settings.notifications.enabled ||
                settings.pulseTaskAlerts === false ||
                mode === "save" ||
                mode === "stopped")
            }
          >
            {syncing
              ? t("settings.notifications.background.syncStop")
              : t("settings.notifications.background.syncStart")}
          </Button>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  );
}

export function NotificationsSection() {
  const { t } = useTranslation();
  const { settings, updateSettings } = useAppSettings();
  const preferences = settings.notifications;
  const masterHint = preferences.enabled
    ? t("settings.notifications.enabled.description")
    : t("settings.notifications.enabled.pausedDescription");
  const configuredPlugins = useConfiguredPluginsAcrossHosts();
  const installedPlugins = useInstalledPlugins();
  const hosts = useHosts();
  const sessions = useSessionStore((state) => state.sessions);

  const plugins = useMemo(
    () =>
      collectNotificationPlugins({
        configuredPlugins,
        installedPlugins,
        mutedPluginIds: preferences.plugins.muted,
      }),
    [configuredPlugins, installedPlugins, preferences.plugins.muted],
  );
  const mutedPluginIds = useMemo(
    () => new Set(preferences.plugins.muted),
    [preferences.plugins.muted],
  );
  const showLegacyHostHint = useMemo(
    () => isNative && !isPulseAndroid && hasConnectedHostMissingPushPreferences(hosts, sessions),
    [hosts, sessions],
  );

  const handleMasterEnabledChange = useCallback(
    (enabled: boolean) => {
      void updateSettings((current) => ({
        notifications: normalizeNotificationPreferences({
          ...current.notifications,
          enabled,
        }),
      }));
    },
    [updateSettings],
  );

  const handleEventChange = useCallback(
    (eventKey: NotificationEventKey, enabled: boolean) => {
      void updateSettings((current) => ({
        notifications: setNotificationEventEnabled(current.notifications, eventKey, enabled),
      }));
    },
    [updateSettings],
  );

  const handlePluginsEnabledChange = useCallback(
    (enabled: boolean) => {
      void updateSettings((current) => ({
        notifications: normalizeNotificationPreferences({
          ...current.notifications,
          plugins: {
            ...current.notifications.plugins,
            enabled,
          },
        }),
      }));
    },
    [updateSettings],
  );

  const handlePluginMutedChange = useCallback(
    (pluginId: string, muted: boolean) => {
      void updateSettings((current) => ({
        notifications: setNotificationPluginMuted(current.notifications, pluginId, muted),
      }));
    },
    [updateSettings],
  );

  const emptyPluginsHint = useMemo(
    () => (
      <Text style={styles.emptyHint} testID="notifications-plugins-empty">
        {t("settings.notifications.plugins.empty")}
      </Text>
    ),
    [t],
  );
  const showEmptyPluginsRow = preferences.plugins.enabled && plugins.length === 0;
  const showPluginRows = preferences.plugins.enabled && plugins.length > 0;

  return (
    <View>
      <SettingsSection
        title={t("settings.notifications.title")}
        testID="notifications-master-section"
      >
        <SettingsCard testID="notifications-master-card">
          <SettingsRow
            label={t("settings.notifications.enabled.label")}
            hint={isPulseAndroid ? undefined : masterHint}
          >
            <Switch
              value={preferences.enabled}
              onValueChange={handleMasterEnabledChange}
              accessibilityLabel={t("settings.notifications.enabled.label")}
              testID="notifications-master-switch"
            />
          </SettingsRow>
          {isPulseAndroid && preferences.enabled ? <PulsePermissionRow /> : null}
        </SettingsCard>
        {showLegacyHostHint ? (
          <Alert
            size="sm"
            variant="info"
            title={t("settings.notifications.legacyHostTitle")}
            description={t("settings.notifications.legacyHostHint")}
            testID="notifications-legacy-host-alert"
          />
        ) : null}
      </SettingsSection>

      {isPulseAndroid ? <PulseBackgroundSection /> : null}
      <SettingsSection
        title={t("settings.notifications.events.title")}
        testID="notifications-events-section"
      >
        <View style={!preferences.enabled ? styles.disabledCard : undefined}>
          <SettingsCard testID="notifications-events-card">
            {EVENT_KEYS.map((eventKey) => (
              <EventSwitchRow
                key={eventKey}
                eventKey={eventKey}
                label={t(`settings.notifications.events.${eventKey}.label`)}
                description={t(`settings.notifications.events.${eventKey}.description`)}
                value={preferences.events[eventKey]}
                disabled={!preferences.enabled}
                onChange={handleEventChange}
              />
            ))}
          </SettingsCard>
        </View>
      </SettingsSection>

      {!isPulseAndroid && (
        <SettingsSection
          title={t("settings.notifications.plugins.title")}
          testID="notifications-plugins-section"
        >
          <View style={!preferences.enabled ? styles.disabledCard : undefined}>
            <SettingsCard testID="notifications-plugins-card">
              <SettingsRow
                label={t("settings.notifications.plugins.enabled.label")}
                hint={t("settings.notifications.plugins.enabled.description")}
              >
                <Switch
                  value={preferences.plugins.enabled}
                  onValueChange={handlePluginsEnabledChange}
                  disabled={!preferences.enabled}
                  accessibilityLabel={t("settings.notifications.plugins.enabled.label")}
                  testID="notifications-plugins-enabled-switch"
                />
              </SettingsRow>
              {showEmptyPluginsRow ? <SettingsRow hint={emptyPluginsHint} /> : null}
              {showPluginRows
                ? plugins.map((plugin) => (
                    <PluginSwitchRow
                      key={plugin.id}
                      pluginId={plugin.id}
                      label={plugin.label}
                      muted={mutedPluginIds.has(plugin.id)}
                      disabled={!preferences.enabled}
                      onToggleMuted={handlePluginMutedChange}
                    />
                  ))
                : null}
            </SettingsCard>
          </View>
        </SettingsSection>
      )}

      <DesktopNotificationsSection />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  disabledCard: {
    opacity: theme.opacity[50],
  },
  emptyHint: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
}));
