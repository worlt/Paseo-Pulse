import { useCallback, useEffect, useSyncExternalStore } from "react";
import Constants from "expo-constants";
import { z } from "zod";
import { isPulseBuild } from "@/constants/build-profile";
import { resolveAppVersion } from "@/utils/app-version";
import { useAppActivelyVisible } from "@/hooks/use-app-visible";
import { useAppSettings } from "@/hooks/use-settings";

export const MOBILE_UPDATE_DEDUPE_MS = 30_000;
const OFFICIAL_RELEASE_API_URL = "https://api.github.com/repos/getpaseo/paseo/releases/latest";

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

export interface MobileUpdateResult {
  official: {
    currentVersion: string | null;
    latestVersion: string;
    releaseUrl: string;
    status: "current" | "available";
  };
  pulse: {
    currentVersion: string | null;
    status: "local-only" | "not-applicable";
  };
}

interface UpdateCheckerOptions {
  fetchRelease: () => Promise<OfficialRelease>;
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

export function createMobileUpdateChecker({
  fetchRelease,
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
    inFlight = fetchRelease()
      .then((release) => {
        const result = createMobileUpdateResult({
          release,
          currentOfficialVersion,
          currentPulseVersion,
        });
        lastCheckedAt = now();
        setState({ status: "ready", result, error: null });
        return state;
      })
      .catch((error: unknown) => {
        lastCheckedAt = now();
        const message = error instanceof Error ? error.message : "Update check failed";
        setState({ status: "error", result: state.result, error: message });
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

const mobileUpdateChecker = createMobileUpdateChecker({
  fetchRelease: () => fetchOfficialRelease(),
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
export function MobileUpdateCheckHost() {
  const visible = useAppActivelyVisible();
  const { settings, isLoading, error } = useAppSettings();
  const enabled = !isLoading && !error && settings.pulseCheckOnOpen !== false;
  useEffect(() => {
    checkOnOpen(visible, enabled, () => mobileUpdateChecker.check());
  }, [visible, enabled]);
  return null;
}

function createMobileUpdateResult(input: {
  release: OfficialRelease;
  currentOfficialVersion: string | null;
  currentPulseVersion: string | null;
}): MobileUpdateResult {
  return {
    official: {
      currentVersion: input.currentOfficialVersion,
      latestVersion: input.release.version,
      releaseUrl: input.release.releaseUrl,
      status:
        input.currentOfficialVersion &&
        compareVersions(input.release.version, input.currentOfficialVersion) <= 0
          ? "current"
          : "available",
    },
    pulse: {
      currentVersion: input.currentPulseVersion,
      status: input.currentPulseVersion ? "local-only" : "not-applicable",
    },
  };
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
