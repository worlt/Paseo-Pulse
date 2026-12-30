import { useCallback, useEffect, useMemo } from "react";
import { Alert, ScrollView, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { AppearanceText as Text } from "@/appearance/text";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { Modal } from "@/components/ui/modal";
import { useAppActivelyVisible } from "@/hooks/use-app-visible";
import { openExternalUrl } from "@/utils/open-external-url";
import {
  cancelPulseDownload,
  downloadPercent,
  downloadPulseUpdate,
  hidePulseDownload,
  isTransferring,
  notifyPulseDownload,
  openPulseInstaller,
  pulseTransferLabel,
  showPulseDownload,
  usePulseDownload,
} from "./pulse-update-download";

const Spinner = withUnistyles(LoadingSpinner, (theme) => ({ color: theme.colors.foregroundMuted }));

export function PulseUpdateDialog() {
  const { t } = useTranslation();
  const { task, open } = usePulseDownload();
  const visible = useAppActivelyVisible();
  const busy = !!task && isTransferring(task);
  const percent = task ? downloadPercent(task) : null;
  const message = task ? pulseTransferLabel(t, task) : "";
  const title = t("settings.about.mobileUpdates.updateTitle");
  const status = task?.status;

  useEffect(() => {
    const current = usePulseDownload.getState().task;
    if (visible && current && isTransferring(current)) showPulseDownload();
  }, [visible]);

  useEffect(() => {
    if (busy || (open && !visible && (status === "failed" || status === "ready"))) {
      notifyPulseDownload(title, message, percent ?? -1, busy);
    } else {
      notifyPulseDownload("", "", -1, false);
    }
  }, [busy, message, open, percent, status, title, visible]);

  const release = task?.release;
  const retry = useCallback(() => {
    if (release) void downloadPulseUpdate(release);
  }, [release]);
  const openRelease = useCallback(() => {
    if (!release) return;
    void openExternalUrl(release.releaseUrl).then(hidePulseDownload, () => {
      Alert.alert(title, t("settings.about.mobileUpdates.browserFailed"));
    });
  }, [release, t, title]);
  if (!release || !open) return null;
  return (
    <Modal transparent animationType="fade" onRequestClose={hidePulseDownload}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <ScrollView contentContainerStyle={styles.content}>
            <Text style={styles.title}>
              {title} · v{release.version}
            </Text>
            <View style={styles.status}>
              {busy && percent === null ? <Spinner size={16} /> : null}
              <Text
                style={status === "failed" ? styles.error : styles.message}
                accessibilityLiveRegion={busy ? "none" : "polite"}
              >
                {message}
              </Text>
            </View>
            {percent !== null ? <ProgressBar percent={percent} /> : null}
            {busy ? (
              <>
                <Button variant="outline" onPress={hidePulseDownload}>
                  {t("settings.about.mobileUpdates.hide")}
                </Button>
                <Button variant="ghost" onPress={cancelPulseDownload}>
                  {t("common.actions.cancel")}
                </Button>
              </>
            ) : (
              <>
                {status === "failed" ? (
                  <>
                    <Button onPress={retry}>{t("common.actions.retry")}</Button>
                    <Button variant="outline" onPress={openRelease}>
                      {t("settings.about.mobileUpdates.releasePage")}
                    </Button>
                  </>
                ) : (
                  <Button onPress={openPulseInstaller}>
                    {t("settings.about.mobileUpdates.openInstaller")}
                  </Button>
                )}
                <Button variant="ghost" onPress={hidePulseDownload}>
                  {t("common.actions.close")}
                </Button>
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function ProgressBar({ percent }: { percent: number }) {
  const value = useMemo(() => ({ min: 0, max: 100, now: percent }), [percent]);
  const fill = useMemo(() => [styles.fill, { width: `${percent}%` as const }], [percent]);
  return (
    <View style={styles.track} accessibilityRole="progressbar" accessibilityValue={value}>
      <View style={fill} />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  overlay: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: theme.spacing[6],
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  card: {
    width: "100%",
    maxWidth: 400,
    maxHeight: "90%",
    borderRadius: theme.borderRadius.xl,
    backgroundColor: theme.colors.surface0,
    overflow: "hidden",
  },
  content: { padding: theme.spacing[4], gap: theme.spacing[3] },
  title: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  status: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  message: { flexShrink: 1, fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  error: { flexShrink: 1, fontSize: theme.fontSize.sm, color: theme.colors.statusDanger },
  track: {
    height: 6,
    borderRadius: theme.borderRadius.full,
    overflow: "hidden",
    backgroundColor: theme.colors.surface3,
    marginBottom: theme.spacing[2],
  },
  fill: { height: "100%", backgroundColor: theme.colors.accent },
}));
