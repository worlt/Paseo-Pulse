import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadOptions } from "expo-file-system";
import {
  cancelPulseDownload,
  downloadPercent,
  hidePulseDownload,
  openPulseInstaller,
  usePulseDownload,
} from "./pulse-update-download";
import {
  checkOnOpen,
  createMobileUpdateChecker,
  fetchOfficialRelease,
  fetchPulseRelease,
  installPulseUpdate,
  parseOfficialRelease,
  parsePulseBuildNumber,
  parsePulseRelease,
  shouldPromptPulseUpdate,
} from "./mobile-update-source";

const apk = vi.hoisted(() => ({
  download: vi.fn(),
  remove: vi.fn(),
  install: vi.fn(),
  visible: vi.fn(() => true),
}));
vi.mock("@/utils/app-visibility", () => ({ getIsAppActivelyVisible: apk.visible }));
vi.mock("@/constants/build-profile", () => ({ isPulseBuild: true, isPulseAndroid: true }));
vi.mock("@/hooks/use-settings", () => ({ useAppSettings: vi.fn() }));
vi.mock("@/hooks/use-app-visible", () => ({ useAppActivelyVisible: vi.fn() }));
vi.mock("@/utils/open-external-url", () => ({ openExternalUrl: vi.fn() }));
vi.mock("@/utils/confirm-dialog", () => ({ confirmDialog: vi.fn() }));
vi.mock("expo-file-system", () => ({
  File: class {
    static downloadFileAsync = apk.download;
    exists = true;
    delete = apk.remove;
  },
  Paths: { cache: "cache" },
}));
vi.mock("expo-modules-core", () => ({
  requireOptionalNativeModule: () => ({ installApk: apk.install }),
}));

const release = {
  tag_name: "v0.21.4",
  html_url: "https://github.com/getpaseo/paseo/releases/tag/v0.21.4",
  draft: false,
  prerelease: false,
  assets: [
    {
      name: "paseo-v0.21.4-android.apk",
      browser_download_url: "https://github.com/getpaseo/paseo/releases/download/v0.21.4/app.apk",
    },
  ],
};

const pulseRelease = {
  tag_name: "v0.21.3-pulse.2",
  html_url: "https://github.com/worlt/Paseo-Pulse/releases/tag/v0.21.3-pulse.2",
  draft: false,
  prerelease: false,
  assets: [
    {
      name: "paseo-pulse-0.21.3-pulse.2-release.apk",
      id: 42,
      size: 1000,
      browser_download_url:
        "https://github.com/worlt/Paseo-Pulse/releases/download/v0.21.3-pulse.2/paseo-pulse-0.21.3-pulse.2-release.apk",
    },
  ],
};

describe("Pulse APK download", () => {
  const latest = parsePulseRelease(pulseRelease);
  const file = { contentUri: "content://test/update", size: 1000 };
  beforeEach(() => {
    vi.clearAllMocks();
    usePulseDownload.setState({ task: null, open: false });
    apk.download.mockReset().mockResolvedValue(file);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it("shares an in-flight APK across both update entry points and tracks its bytes", async () => {
    const first = installPulseUpdate(latest);
    expect(usePulseDownload.getState()).toMatchObject({
      open: true,
      task: { status: "connecting" },
    });
    const second = installPulseUpdate(latest);
    const options: DownloadOptions = apk.download.mock.calls[0][2];
    options.onProgress?.({ bytesWritten: 250, totalBytes: -1 });
    const progress = usePulseDownload.getState().task;
    expect(progress && downloadPercent(progress)).toBe(25);
    await Promise.all([first, second]);
    expect(apk.download).toHaveBeenCalledOnce();
    expect(apk.install).toHaveBeenCalledOnce();
    expect(usePulseDownload.getState().task?.status).toBe("opened");
  });

  it("falls back to the same GitHub release asset when the website connection times out", async () => {
    apk.download.mockRejectedValueOnce(new Error("java.net.SocketTimeoutException: timeout"));
    await installPulseUpdate(latest);
    expect(apk.download.mock.calls[0][0]).toBe(latest.apkUrl);
    expect(apk.download.mock.calls[1][0]).toBe(
      "https://api.github.com/repos/worlt/Paseo-Pulse/releases/assets/42",
    );
    expect(apk.download.mock.calls[1][2].headers).toEqual({ Accept: "application/octet-stream" });
    expect(apk.install).toHaveBeenCalledOnce();
  });

  it("reconnects once for the reported TLS closure, then shows a safe error and permits retry", async () => {
    const error = new Error(
      "FileSystem.downloadFileAsync rejected: javax.net.ssl.SSLHandshakeException: Connection closed",
    );
    apk.download.mockRejectedValueOnce(error).mockRejectedValueOnce(error);
    await installPulseUpdate(latest);
    expect(apk.download).toHaveBeenCalledTimes(2);
    expect(apk.install).not.toHaveBeenCalled();
    expect(apk.remove).toHaveBeenCalledOnce();
    expect(usePulseDownload.getState()).toEqual({
      open: true,
      task: { status: "failed", reason: "secure", release: latest },
    });
    await installPulseUpdate(latest);
    expect(apk.install).toHaveBeenCalledWith(file.contentUri);
  });

  it("does not retry a certificate failure or a partially received transfer", async () => {
    apk.download.mockRejectedValueOnce(
      new Error("SSLHandshakeException: certificate rejected, connection closed"),
    );
    await installPulseUpdate(latest);
    expect(apk.download).toHaveBeenCalledOnce();
    apk.download.mockImplementationOnce((_url, _file, options: DownloadOptions) => {
      options.onProgress?.({ bytesWritten: 1, totalBytes: -1 });
      throw new Error("connection reset");
    });
    await installPulseUpdate(latest);
    expect(apk.download).toHaveBeenCalledTimes(2);
    expect(apk.install).not.toHaveBeenCalled();
  });

  it("discards a truncated file before handing anything to Android", async () => {
    apk.download.mockResolvedValueOnce({ ...file, size: 900 });
    await installPulseUpdate(latest);
    expect(apk.install).not.toHaveBeenCalled();
    expect(apk.remove).toHaveBeenCalledOnce();
    expect(usePulseDownload.getState().task).toMatchObject({
      status: "failed",
      reason: "incomplete",
    });
  });

  it("ignores late progress and completion after cancellation", async () => {
    const job = installPulseUpdate(latest);
    const options: DownloadOptions = apk.download.mock.calls[0][2];
    cancelPulseDownload();
    expect(options.signal?.aborted).toBe(true);
    await job;
    options.onProgress?.({ bytesWritten: 1000, totalBytes: 1000 });
    expect(usePulseDownload.getState()).toEqual({ task: null, open: false });
    expect(apk.remove).toHaveBeenCalledOnce();
    expect(apk.install).not.toHaveBeenCalled();
  });

  it("aborts stalled transfers without timing out a progressing download", async () => {
    vi.useFakeTimers();
    apk.download.mockImplementationOnce(
      (_url, _file, options: DownloadOptions) =>
        new Promise((_resolve, reject) => options.signal?.addEventListener("abort", reject)),
    );
    const job = installPulseUpdate(latest);
    const options: DownloadOptions = apk.download.mock.calls[0][2];
    vi.advanceTimersByTime(20_000);
    options.onProgress?.({ bytesWritten: 500, totalBytes: 1000 });
    vi.advanceTimersByTime(20_000);
    expect(options.signal?.aborted).toBe(false);
    vi.advanceTimersByTime(10_000);
    await job;
    expect(usePulseDownload.getState().task).toMatchObject({ status: "failed", reason: "timeout" });
    expect(apk.install).not.toHaveBeenCalled();
  });

  it("waits for a tap if hidden or backgrounded and distinguishes an installer error", async () => {
    const job = installPulseUpdate(latest);
    hidePulseDownload();
    await job;
    expect(apk.install).not.toHaveBeenCalled();
    expect(usePulseDownload.getState().task?.status).toBe("ready");
    apk.visible.mockReturnValueOnce(false);
    await installPulseUpdate(latest);
    expect(apk.install).not.toHaveBeenCalled();
    apk.install.mockImplementationOnce(() => {
      throw new Error("private native error");
    });
    openPulseInstaller();
    expect(usePulseDownload.getState().task).toMatchObject({
      status: "failed",
      reason: "installer",
    });
    expect(apk.remove).not.toHaveBeenCalled();
  });
});

describe("mobile update source", () => {
  it("distinguishes quota exhaustion from other refusals without showing response bodies", async () => {
    for (const [remaining, reason] of [
      ["0", "limited"],
      ["10", "blocked"],
    ]) {
      const request = fetchOfficialRelease(
        async () =>
          new Response("private response", {
            status: 403,
            headers: { "x-ratelimit-remaining": remaining },
          }),
      );
      await expect(request).rejects.toMatchObject({ message: reason });
    }
  });
  it("times out an unresponsive upstream while keeping a usable Pulse release", async () => {
    vi.useFakeTimers();
    try {
      const checker = createMobileUpdateChecker({
        fetchRelease: () =>
          fetchOfficialRelease(
            (_url, options) =>
              new Promise((_resolve, reject) => options?.signal?.addEventListener("abort", reject)),
          ),
        fetchPulseRelease: async () => parsePulseRelease(pulseRelease),
        currentPulseVersion: "0.21.3-pulse.1",
      });
      const result = checker.check();
      vi.advanceTimersByTime(12_000);
      expect(await result).toMatchObject({
        status: "ready",
        result: { officialFailure: "timeout", pulse: { status: "available" } },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("distinguishes an official rate limit from an available Pulse update", async () => {
    const checker = createMobileUpdateChecker({
      fetchRelease: () => fetchOfficialRelease(async () => new Response(null, { status: 429 })),
      fetchPulseRelease: async () => parsePulseRelease(pulseRelease),
      currentPulseVersion: "0.21.3-pulse.1",
    });
    expect(await checker.check()).toMatchObject({
      status: "ready",
      result: { officialFailure: "limited", pulse: { status: "available" } },
    });
  });
  it("does not query from background startup or when disabled", () => {
    const check = vi.fn();
    checkOnOpen(false, true, check);
    checkOnOpen(true, false, check);
    expect(check).not.toHaveBeenCalled();
    checkOnOpen(true, true, check);
    expect(check).toHaveBeenCalledOnce();
  });
  it("accepts a stable Android release and keeps its official identity", () => {
    expect(parseOfficialRelease(release)).toEqual({
      version: "0.21.4",
      releaseUrl: release.html_url,
      androidAssetUrl: release.assets[0].browser_download_url,
    });
  });

  it("rejects prereleases and releases without an Android APK", () => {
    expect(() => parseOfficialRelease({ ...release, prerelease: true })).toThrow("not stable");
    expect(() => parseOfficialRelease({ ...release, assets: [] })).toThrow("Android APK");
  });

  it("parses a stable Pulse release and its build number", () => {
    expect(parsePulseRelease(pulseRelease)).toEqual({
      version: "0.21.3-pulse.2",
      buildNumber: 2,
      releaseUrl: pulseRelease.html_url,
      apkUrl: pulseRelease.assets[0].browser_download_url,
      apkSize: 1000,
      apkApiUrl: "https://api.github.com/repos/worlt/Paseo-Pulse/releases/assets/42",
    });
    expect(parsePulseBuildNumber("0.21.3-pulse.18")).toBe(18);
    expect(parsePulseBuildNumber("0.21.3")).toBeNull();
  });

  it("rejects an unrelated release page, mismatched tag or external APK", () => {
    expect(() => parsePulseRelease({ ...pulseRelease, html_url: release.html_url })).toThrow();
    const asset = pulseRelease.assets[0];
    for (const url of [
      asset.browser_download_url.replace("pulse.2/", "pulse.1/"),
      "https://example.org/other.apk",
    ]) {
      expect(() =>
        parsePulseRelease({ ...pulseRelease, assets: [{ ...asset, browser_download_url: url }] }),
      ).toThrow();
    }
  });

  it("shows a missing official Android asset separately from a Pulse network failure", async () => {
    const checker = createMobileUpdateChecker({
      fetchRelease: async () => parseOfficialRelease({ ...release, assets: [] }),
      fetchPulseRelease: () =>
        fetchPulseRelease(async () => {
          throw new TypeError("network request failed");
        }),
      currentPulseVersion: "0.21.3-pulse.1",
    });
    expect(await checker.check()).toMatchObject({
      status: "error",
      error: "missingApk",
      result: { officialFailure: "missingApk", pulse: { status: "failed", failure: "network" } },
    });
  });

  it("deduplicates app-open checks briefly while allowing a manual refresh", async () => {
    let now = 1_000;
    const fetchRelease = vi.fn().mockResolvedValue({
      version: "0.21.4",
      releaseUrl: release.html_url,
      androidAssetUrl: release.assets[0].browser_download_url,
    });
    const fetchPulse = vi.fn().mockResolvedValue({
      version: "0.21.3-pulse.2",
      buildNumber: 2,
      releaseUrl: pulseRelease.html_url,
      apkUrl: pulseRelease.assets[0].browser_download_url,
    });
    const checker = createMobileUpdateChecker({
      fetchRelease,
      fetchPulseRelease: fetchPulse,
      now: () => now,
      currentOfficialVersion: "0.21.3",
      currentPulseVersion: "0.21.3-pulse.1",
    });

    await checker.check();
    await checker.check();
    expect(fetchRelease).toHaveBeenCalledTimes(1);

    await checker.check({ force: true });
    expect(fetchRelease).toHaveBeenCalledTimes(2);

    now += 30_001;
    await checker.check();
    expect(fetchRelease).toHaveBeenCalledTimes(3);
    expect(checker.getState()).toMatchObject({
      status: "ready",
      result: {
        official: { status: "available", currentVersion: "0.21.3" },
        pulse: {
          status: "available",
          currentVersion: "0.21.3-pulse.1",
          latest: { buildNumber: 2 },
        },
      },
    });
  });

  it("suppresses only the selected Pulse build", () => {
    const state = {
      status: "ready" as const,
      error: null,
      result: {
        official: null,
        pulse: {
          currentVersion: "0.21.3-pulse.1",
          status: "available" as const,
          latest: {
            version: "0.21.3-pulse.2",
            buildNumber: 2,
            releaseUrl: pulseRelease.html_url,
            apkUrl: pulseRelease.assets[0].browser_download_url,
          },
        },
      },
    };
    expect(shouldPromptPulseUpdate(state, 2)).toBeNull();
    expect(shouldPromptPulseUpdate(state, 1)?.buildNumber).toBe(2);
  });
});
