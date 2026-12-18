import { describe, expect, it, vi } from "vitest";
import {
  checkOnOpen,
  createMobileUpdateChecker,
  parseOfficialRelease,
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

  it("deduplicates app-open checks briefly while allowing a manual refresh", async () => {
    let now = 1_000;
    const fetchRelease = vi.fn().mockResolvedValue({
      version: "0.21.4",
      releaseUrl: release.html_url,
      androidAssetUrl: release.assets[0].browser_download_url,
    });
    const checker = createMobileUpdateChecker({
      fetchRelease,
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
        pulse: { status: "local-only", currentVersion: "0.21.3-pulse.1" },
      },
    });
  });
});
