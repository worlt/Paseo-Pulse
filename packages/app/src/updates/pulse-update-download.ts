import { File, Paths, type DownloadProgress } from "expo-file-system";
import { requireOptionalNativeModule } from "expo-modules-core";
import { create } from "zustand";
import { getIsAppActivelyVisible } from "@/utils/app-visibility";
import type { TFunction } from "i18next";
import type { PulseRelease } from "./mobile-update-source";

interface PulsePowerUpdater {
  installApk(fileUri: string): void;
  updateApkNotification(title: string, message: string, percent: number, ongoing: boolean): void;
}

type DownloadFailure = "secure" | "timeout" | "storage" | "incomplete" | "download" | "installer";
export type PulseTransfer = { release: PulseRelease } & (
  | { status: "connecting" | "retrying" }
  | ({ status: "downloading" } & DownloadProgress)
  | { status: "ready" | "opened"; uri: string }
  | { status: "failed"; reason: DownloadFailure }
);

interface DownloadState {
  task: PulseTransfer | null;
  open: boolean;
}

export const usePulseDownload = create<DownloadState>(() => ({ task: null, open: false }));

export function isTransferring(task: PulseTransfer) {
  return (
    task.status === "connecting" || task.status === "retrying" || task.status === "downloading"
  );
}

export function downloadPercent(task: PulseTransfer): number | null {
  if (task.status !== "downloading" || task.totalBytes <= 0) return null;
  return Math.min(100, Math.floor((task.bytesWritten * 100) / task.totalBytes));
}

export function pulseTransferLabel(t: TFunction, task: PulseTransfer): string {
  if (task.status === "failed") return t(`settings.about.mobileUpdates.errors.${task.reason}`);
  if (task.status !== "downloading") return t(`settings.about.mobileUpdates.${task.status}`);
  const written = (task.bytesWritten / 1_048_576).toFixed(1);
  const percent = downloadPercent(task);
  const size =
    percent === null
      ? `${written} MiB`
      : `${percent}%  ·  ${written} / ${(task.totalBytes / 1_048_576).toFixed(1)} MiB`;
  return `${t("settings.about.mobileUpdates.pulseDownloading")} ${size}`;
}

export function showPulseDownload() {
  usePulseDownload.setState({ open: true });
}

export function hidePulseDownload() {
  usePulseDownload.setState({ open: false });
}

function fail(release: PulseRelease, reason: DownloadFailure) {
  usePulseDownload.setState({ task: { status: "failed", release, reason }, open: true });
}

function downloadFailure(error: unknown): DownloadFailure {
  const message = error instanceof Error ? error.message : String(error);
  if (/ssl|tls|certificate|certpath/i.test(message)) return "secure";
  if (/timeout|timed out/i.test(message)) return "timeout";
  if (/ENOSPC|no space left/i.test(message)) return "storage";
  return "download";
}

function connectionInterrupted(error: unknown): boolean {
  return (
    error instanceof Error &&
    /connection (closed|reset|refused)|unexpected end of stream|timed? ?out|unknownhost|unable to resolve host|failed to connect/i.test(
      error.message,
    ) &&
    !/certificate|certpath|trust anchor|hostname/i.test(error.message)
  );
}

export function openPulseInstaller() {
  const { task } = usePulseDownload.getState();
  if (task?.status !== "ready" && task?.status !== "opened") return;
  try {
    const updater = requireOptionalNativeModule<PulsePowerUpdater>("PulsePower");
    if (!updater) return fail(task.release, "installer");
    updater.installApk(task.uri);
    // ACTION_VIEW confirms dispatch only. Android still owns confirmation and installation.
    usePulseDownload.setState({ task: { ...task, status: "opened" } });
  } catch {
    fail(task.release, "installer");
  }
}

let active: AbortController | null = null;

export function cancelPulseDownload() {
  active?.abort();
}

async function fetchApk(
  release: PulseRelease,
  destination: File,
  controller: AbortController,
  watchProgress: () => void,
): Promise<File> {
  let received = false;
  function download(apiUrl?: string) {
    watchProgress();
    return File.downloadFileAsync(apiUrl ?? release.apkUrl, destination, {
      headers: apiUrl ? { Accept: "application/octet-stream" } : undefined,
      idempotent: true,
      signal: controller.signal,
      onProgress({ bytesWritten, totalBytes }) {
        if (controller.signal.aborted || controller !== active || bytesWritten <= 0) return;
        received = true;
        watchProgress();
        usePulseDownload.setState({
          task: {
            status: "downloading",
            release,
            bytesWritten,
            totalBytes: release.apkSize ?? totalBytes,
          },
        });
      },
    });
  }
  try {
    return await download();
  } catch (error) {
    // The same asset can be reachable via GitHub's API when github.com is unavailable.
    // Never restart a partial transfer or retry a certificate failure.
    if (controller.signal.aborted || received || !connectionInterrupted(error)) throw error;
    usePulseDownload.setState({ task: { status: "retrying", release } });
    return download(release.apkApiUrl);
  }
}

export async function downloadPulseUpdate(release: PulseRelease): Promise<void> {
  if (active) return showPulseDownload();
  const controller = new AbortController();
  active = controller;
  usePulseDownload.setState({ open: true, task: { status: "connecting", release } });
  let destination: File | undefined;
  let complete = false;
  let stalled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function watchProgress() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stalled = true;
      controller.abort();
    }, 30_000);
  }

  try {
    destination = new File(Paths.cache, "paseo-pulse-update.apk");
    const file = await fetchApk(release, destination, controller, watchProgress);
    if (controller.signal.aborted) return;
    const size = file.size;
    if (!size || (release.apkSize !== undefined && size !== release.apkSize)) {
      return fail(release, "incomplete");
    }
    complete = true;
    const uri = file.contentUri;
    const launch = usePulseDownload.getState().open && getIsAppActivelyVisible();
    usePulseDownload.setState({ task: { status: "ready", release, uri }, open: true });
    if (launch) openPulseInstaller();
  } catch (error) {
    if (!controller.signal.aborted) fail(release, complete ? "installer" : downloadFailure(error));
  } finally {
    clearTimeout(timer);
    active = null;
    if (stalled) fail(release, "timeout");
    else if (controller.signal.aborted) usePulseDownload.setState({ task: null, open: false });
    if (!complete) {
      try {
        if (destination?.exists) destination.delete();
      } catch {
        // An inaccessible cache file must not mask the original download error.
      }
    }
  }
}

export function notifyPulseDownload(
  title: string,
  message: string,
  percent: number,
  ongoing: boolean,
) {
  requireOptionalNativeModule<PulsePowerUpdater>("PulsePower")?.updateApkNotification?.(
    title,
    message,
    percent,
    ongoing,
  );
}
