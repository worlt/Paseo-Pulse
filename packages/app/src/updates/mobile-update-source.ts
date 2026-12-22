import { useCallback, useEffect, useSyncExternalStore } from "react";
import Constants from "expo-constants";
import { File, Paths } from "expo-file-system";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { z } from "zod";
import { requireOptionalNativeModule } from "expo-modules-core";
import { isNative } from "@/constants/platform";
import { isPulseAndroid, isPulseBuild } from "@/constants/build-profile";
import { resolveAppVersion } from "@/utils/app-version";
import { confirmDialog } from "@/utils/confirm-dialog";
import { openExternalUrl } from "@/utils/open-external-url";
import { useAppActivelyVisible } from "@/hooks/use-app-visible";
import { useAppSettings } from "@/hooks/use-settings";

export const MOBILE_UPDATE_DEDUPE_MS = 30_000;
const OFFICIAL_RELEASE_API_URL = "https://api.github.com/repos/getpaseo/paseo/releases/latest";
// Paseo Pulse publishes signed APKs as GitHub Releases tagged `v<upstream>-pulse.<versionCode>`.
export const PULSE_REPOSITORY_URL = "https://github.com/worlt/Paseo-Pulse";
export const PULSE_RELEASES_URL = `${PULSE_REPOSITORY_URL}/releases`;
const PULSE_RELEASE_API_URL = "https://api.github.com/repos/worlt/Paseo-Pulse/releases/latest";
const PULSE_DOWNLOAD_PREFIX = `${PULSE_RELEASES_URL}/download/`;
const PULSE_TAG_PATTERN = /^v?(\d+\.\d+\.\d+)-pulse\.(\d+)$/;

const GitHubReleaseSchema = z.object({
  tag_name: z.string(),
  html_url: z.string().url(),
  draft: z.boolean(),
  prerelease: z.boolean(),
  assets: z.array(
    z.object({
      name: z.string(),
      browser_download_url: z.string().url(),
    }),
  ),
});

export interface OfficialRelease {
  version: string;
  releaseUrl: string;
  androidAssetUrl: string;
}

export type MobileUpdateState =
  | { status: "idle" | "checking"; result: MobileUpdateResult | null; error: null }
  | { status: "ready"; result: MobileUpdateResult; error: null }
  | { status: "error"; result: MobileUpdateResult | null; error: string };

export interface PulseRelease {
  /** Full Pulse version, for example `0.21.3-pulse.16`. */
  version: string;
  /** The Android versionCode encoded in the tag. */
  buildNumber: number;
  releaseUrl: string;
  apkUrl: string;
}

export interface MobileUpdateResult {
  /** Null when the official release request failed. */
  official: {
    currentVersion: string | null;
    latestVersion: string;
    releaseUrl: string;
    status: "current" | "available";
  } | null;
  pulse: {
    currentVersion: string | null;
    status: "current" | "available" | "failed" | "not-applicable";
    latest: PulseRelease | null;
  };
}

interface UpdateCheckerOptions {
  fetchRelease: () => Promise<OfficialRelease>;
  /** Pulse builds also check the Pulse GitHub releases. Null skips that check. */
  fetchPulseRelease?: (() => Promise<PulseRelease>) | null;
  now?: () => number;
  dedupeMs?: number;
  currentOfficialVersion?: string | null;
  currentPulseVersion?: string | null;
}

export interface MobileUpdateChecker {
  getState(): MobileUpdateState;
  subscribe(listener: () => void): () => void;
  check(options?: { force?: boolean }): Promise<MobileUpdateState>;
}

export function parseOfficialRelease(payload: unknown): OfficialRelease {
  const release = GitHubReleaseSchema.parse(payload);
  if (release.draft || release.prerelease) {
    throw new Error("The latest GitHub release is not stable");
  }

  const version = normalizeVersion(release.tag_name);
  if (!version) {
    throw new Error("The latest GitHub release has no compatible version");
  }

  const androidAsset = release.assets.find((asset) => {
    const name = asset.name.toLowerCase();
    return name.includes("android") && name.endsWith(".apk");
  });
  if (!androidAsset) {
    throw new Error("The latest stable release has no Android APK");
  }

  return {
    version,
    releaseUrl: release.html_url,
    androidAssetUrl: androidAsset.browser_download_url,
  };
}

export function parsePulseRelease(payload: unknown): PulseRelease {
  const release = GitHubReleaseSchema.parse(payload);
  if (release.draft || release.prerelease) {
    throw new Error("The latest Pulse release is not stable");
  }

  const match = PULSE_TAG_PATTERN.exec(release.tag_name.trim());
  if (!match) {
    throw new Error("The latest Pulse release tag is not a Pulse version");
  }
  if (!release.html_url.startsWith(`${PULSE_RELEASES_URL}/`)) {
    throw new Error("The latest Pulse release is outside the Pulse repository");
  }

  const apk = release.assets.find((asset) => {
    const name = asset.name.toLowerCase();
    return (
      name.startsWith("paseo-pulse") &&
      name.endsWith(".apk") &&
      asset.browser_download_url.startsWith(PULSE_DOWNLOAD_PREFIX)
    );
  });
  if (!apk) {
    throw new Error("The latest Pulse release has no Pulse APK");
  }

  return {
    version: `${match[1]}-pulse.${match[2]}`,
    buildNumber: Number(match[2]),
    releaseUrl: release.html_url,
    apkUrl: apk.browser_download_url,
  };
}

/** Reads the Pulse build number from a version such as `0.21.3-pulse.18`. */
export function parsePulseBuildNumber(version: string | null): number | null {
  if (!version) return null;
  const match = /-pulse\.(\d+)$/.exec(version.trim());
  return match ? Number(match[1]) : null;
}

export function createMobileUpdateChecker({
  fetchRelease,
  fetchPulseRelease = null,
  now = Date.now,
  dedupeMs = MOBILE_UPDATE_DEDUPE_MS,
  currentOfficialVersion = resolveAppVersion(),
  currentPulseVersion = resolvePulseVersion(),
}: UpdateCheckerOptions): MobileUpdateChecker {
  let state: MobileUpdateState = { status: "idle", result: null, error: null };
  let lastCheckedAt = 0;
  let inFlight: Promise<MobileUpdateState> | null = null;
  const listeners = new Set<() => void>();

  function notify() {
    for (const listener of listeners) listener();
  }

  function setState(nextState: MobileUpdateState) {
    state = nextState;
    notify();
  }

  async function check({ force = false }: { force?: boolean } = {}) {
    if (inFlight) return inFlight;
    if (!force && lastCheckedAt > 0 && now() - lastCheckedAt < dedupeMs) {
      return state;
    }

    setState({ status: "checking", result: state.result, error: null });
    // The official and Pulse channels fail independently, so one outage never hides the other.
    inFlight = Promise.allSettled([
      fetchRelease(),
      fetchPulseRelease ? fetchPulseRelease() : Promise.resolve(null),
    ])
      .then(([officialOutcome, pulseOutcome]) => {
        lastCheckedAt = now();
        const official = officialOutcome.status === "fulfilled" ? officialOutcome.value : null;
        const pulse = pulseOutcome.status === "fulfilled" ? pulseOutcome.value : null;
        const pulseFailed = pulseOutcome.status === "rejected";
        const result = createMobileUpdateResult({
          release: official,
          pulseRelease: pulse,
          pulseFailed,
          currentOfficialVersion,
          currentPulseVersion,
        });
        const pulseUsable = fetchPulseRelease !== null && !pulseFailed;
        if (!official && !pulseUsable) {
          const reason = officialOutcome.status === "rejected" ? officialOutcome.reason : null;
          const message = reason instanceof Error ? reason.message : "Update check failed";
          setState({ status: "error", result, error: message });
          return state;
        }
        setState({ status: "ready", result, error: null });
        return state;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    check,
  };
}

export async function fetchOfficialRelease(
  fetcher: typeof fetch = fetch,
): Promise<OfficialRelease> {
  const response = await fetcher(OFFICIAL_RELEASE_API_URL, {
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!response.ok) {
    throw new Error(`Official release request failed: ${response.status}`);
  }
  return parseOfficialRelease(await response.json());
}

export async function fetchPulseRelease(fetcher: typeof fetch = fetch): Promise<PulseRelease> {
  const response = await fetcher(PULSE_RELEASE_API_URL, {
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!response.ok) {
    throw new Error(`Pulse release request failed: ${response.status}`);
  }
  return parsePulseRelease(await response.json());
}

const mobileUpdateChecker = createMobileUpdateChecker({
  fetchRelease: () => fetchOfficialRelease(),
  fetchPulseRelease: isPulseBuild ? () => fetchPulseRelease() : null,
});

export function useMobileUpdateState(): MobileUpdateState {
  return useSyncExternalStore(
    mobileUpdateChecker.subscribe,
    mobileUpdateChecker.getState,
    mobileUpdateChecker.getState,
  );
}

export function useRefreshMobileUpdates(): () => Promise<MobileUpdateState> {
  return useCallback(() => mobileUpdateChecker.check({ force: true }), []);
}

export function checkOnOpen(visible: boolean, enabled: boolean, check: () => unknown) {
  if (visible && enabled) void check();
}

/** Asks before downloading and installing a Pulse release. */
export async function confirmPulseUpdate(t: TFunction, release: PulseRelease): Promise<void> {
  const confirmed = await confirmDialog({
    title: t("settings.about.mobileUpdates.pulsePromptTitle"),
    message: t("settings.about.mobileUpdates.pulsePromptMessage", {
      version: `v${release.version}`,
    }),
    confirmLabel: t("settings.about.mobileUpdates.pulsePromptConfirm"),
    cancelLabel: t("settings.about.mobileUpdates.pulsePromptLater"),
  });
  if (!confirmed) return;
  try {
    await installPulseUpdate(release);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : t("settings.about.mobileUpdates.failed");
    if (isNative) Alert.alert(t("settings.about.mobileUpdates.pulseInstallFailedTitle"), message);
  }
}

interface PulsePowerUpdater {
  installApk(fileUri: string): void;
}

export async function installPulseUpdate(release: PulseRelease): Promise<void> {
  if (!isPulseAndroid) {
    await openExternalUrl(release.apkUrl);
    return;
  }

  const destination = new File(Paths.cache, "paseo-pulse-update.apk");
  try {
    const file = await File.downloadFileAsync(release.apkUrl, destination, { idempotent: true });
    const updater = requireOptionalNativeModule<PulsePowerUpdater>("PulsePower");
    if (!updater) throw new Error("The Pulse update installer is unavailable in this build");
    updater.installApk(file.contentUri);
  } catch (error) {
    if (destination.exists) destination.delete();
    throw error;
  }
}

export type PulseUpdatePromptChoice = "install" | "later" | "skip";

export async function promptPulseUpdate(
  t: TFunction,
  release: PulseRelease,
): Promise<PulseUpdatePromptChoice> {
  if (!isNative) {
    return (await confirmDialog({
      title: t("settings.about.mobileUpdates.pulsePromptTitle"),
      message: t("settings.about.mobileUpdates.pulsePromptMessage", {
        version: `v${release.version}`,
      }),
      confirmLabel: t("settings.about.mobileUpdates.pulsePromptConfirm"),
      cancelLabel: t("settings.about.mobileUpdates.pulsePromptLater"),
    }))
      ? "install"
      : "later";
  }

  return new Promise((resolve) => {
    Alert.alert(
      t("settings.about.mobileUpdates.pulsePromptTitle"),
      t("settings.about.mobileUpdates.pulsePromptMessage", { version: `v${release.version}` }),
      [
        {
          text: t("settings.about.mobileUpdates.pulsePromptLater"),
          style: "cancel",
          onPress: () => resolve("later"),
        },
        {
          text: t("settings.about.mobileUpdates.pulsePromptSkip"),
          onPress: () => resolve("skip"),
        },
        {
          text: t("settings.about.mobileUpdates.pulsePromptConfirm"),
          onPress: () => resolve("install"),
        },
      ],
      { cancelable: true, onDismiss: () => resolve("later") },
    );
  });
}

// One prompt per release build for the life of the process; the About page stays available.
let promptedPulseBuild: number | null = null;

export function shouldPromptPulseUpdate(
  state: MobileUpdateState,
  skippedBuild?: number,
): PulseRelease | null {
  const pulse = state.result?.pulse;
  if (state.status !== "ready" || pulse?.status !== "available" || !pulse.latest) return null;
  if (skippedBuild === pulse.latest.buildNumber) return null;
  if (promptedPulseBuild === pulse.latest.buildNumber) return null;
  promptedPulseBuild = pulse.latest.buildNumber;
  return pulse.latest;
}

export function MobileUpdateCheckHost() {
  const { t } = useTranslation();
  const visible = useAppActivelyVisible();
  const { settings, updateSettings, isLoading, error } = useAppSettings();
  const enabled = !isLoading && !error && settings.pulseCheckOnOpen !== false;
  const state = useMobileUpdateState();
  useEffect(() => {
    checkOnOpen(visible, enabled, () => mobileUpdateChecker.check());
  }, [visible, enabled]);
  useEffect(() => {
    if (!visible || !enabled) return;
    const release = shouldPromptPulseUpdate(state, settings.pulseSkippedUpdateBuild);
    if (!release) return;
    void promptPulseUpdate(t, release).then((choice) => {
      if (choice === "skip") {
        return updateSettings({ pulseSkippedUpdateBuild: release.buildNumber });
      }
      if (choice === "install") {
        return installPulseUpdate(release).catch((error) => {
          const message =
            error instanceof Error ? error.message : t("settings.about.mobileUpdates.failed");
          if (isNative) {
            Alert.alert(t("settings.about.mobileUpdates.pulseInstallFailedTitle"), message);
          }
        });
      }
      return undefined;
    });
  }, [state, visible, enabled, settings.pulseSkippedUpdateBuild, t, updateSettings]);
  return null;
}

function createMobileUpdateResult(input: {
  release: OfficialRelease | null;
  pulseRelease: PulseRelease | null;
  pulseFailed: boolean;
  currentOfficialVersion: string | null;
  currentPulseVersion: string | null;
}): MobileUpdateResult {
  const { release } = input;
  return {
    official: release
      ? {
          currentVersion: input.currentOfficialVersion,
          latestVersion: release.version,
          releaseUrl: release.releaseUrl,
          status:
            input.currentOfficialVersion &&
            compareVersions(release.version, input.currentOfficialVersion) <= 0
              ? "current"
              : "available",
        }
      : null,
    pulse: {
      currentVersion: input.currentPulseVersion,
      status: resolvePulseStatus(input),
      latest: input.pulseRelease,
    },
  };
}

function resolvePulseStatus(input: {
  pulseRelease: PulseRelease | null;
  pulseFailed: boolean;
  currentPulseVersion: string | null;
}): MobileUpdateResult["pulse"]["status"] {
  if (!input.currentPulseVersion) return "not-applicable";
  if (input.pulseFailed) return "failed";
  if (!input.pulseRelease) return "not-applicable";
  const currentBuild = parsePulseBuildNumber(input.currentPulseVersion);
  if (currentBuild === null) return "available";
  return input.pulseRelease.buildNumber > currentBuild ? "available" : "current";
}

function resolvePulseVersion(): string | null {
  if (!isPulseBuild) return null;
  const version = Constants.expoConfig?.version;
  return typeof version === "string" && version.trim().length > 0 ? version : resolveAppVersion();
}

function normalizeVersion(value: string): string | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?$/.exec(value.trim());
  return match ? `${match[1]}.${match[2]}.${match[3]}` : null;
}

function compareVersions(left: string, right: string): number {
  const leftVersion = normalizeVersion(left);
  const rightVersion = normalizeVersion(right);
  if (!leftVersion || !rightVersion) return left.localeCompare(right);

  const leftParts = leftVersion.split(".").map(Number);
  const rightParts = rightVersion.split(".").map(Number);
  for (let index = 0; index < leftParts.length; index += 1) {
    if (leftParts[index] !== rightParts[index]) {
      return leftParts[index] > rightParts[index] ? 1 : -1;
    }
  }
  return 0;
}
