import { describe, expect, it, vi } from "vitest";
import {
  checkOnOpen,
  createMobileUpdateChecker,
  parseOfficialRelease,
  parsePulseBuildNumber,
  parsePulseRelease,
  shouldPromptPulseUpdate,
} from "./mobile-update-source";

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
      browser_download_url:
        "https://github.com/worlt/Paseo-Pulse/releases/download/v0.21.3-pulse.2/paseo-pulse.apk",
    },
  ],
};

describe("mobile update source", () => {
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
    });
    expect(parsePulseBuildNumber("0.21.3-pulse.18")).toBe(18);
    expect(parsePulseBuildNumber("0.21.3")).toBeNull();
  });

  it("deduplicates app-open checks briefly while allowing a manual refresh", async () => {
    let now = 1_000;
    const fetchRelease = vi.fn().mockResolvedValue({
      version: "0.21.4",
      releaseUrl: release.html_url,
      androidAssetUrl: release.assets[0].browser_download_url,
    });
    const fetchPulseRelease = vi.fn().mockResolvedValue({
      version: "0.21.3-pulse.2",
      buildNumber: 2,
      releaseUrl: pulseRelease.html_url,
      apkUrl: pulseRelease.assets[0].browser_download_url,
    });
    const checker = createMobileUpdateChecker({
      fetchRelease,
      fetchPulseRelease,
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
