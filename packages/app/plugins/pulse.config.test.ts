import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, it } from "vitest";

// Expo caches app.config.js for the lifetime of the process.
function readVariant(variant: string) {
  const output = execFileSync(
    process.execPath,
    [
      "-e",
      `
    const fromExpo = require("node:module").createRequire(require.resolve("expo/package.json"));
    const { exp } = fromExpo("@expo/config").getConfig(".", { skipPlugins: true });
    const { name, scheme, icon, android, version, extra, owner } = exp;
    // skipPlugins strips the plugins array from exp. Inspect the input before serialization.
    const { getDynamicConfig } = fromExpo("@expo/config/build/getConfig");
    const raw = getDynamicConfig(require.resolve("./app.config.js"), {projectRoot:process.cwd(),config:{}});
    android.sync = raw.config.plugins.includes("./plugins/with-pulse-sync");
    android.backupExclusions = raw.config.plugins.includes(
      "./plugins/with-pulse-backup-exclusions",
    );
    console.log(JSON.stringify({ name, scheme, icon, android, version, pulse: extra.pulse, eas: extra.eas, owner }));
  `,
    ],
    {
      cwd: resolve(__dirname, ".."),
      env: {
        ...process.env,
        APP_VARIANT: variant,
        GOOGLE_SERVICES_FILE_PROD: "unused-prod.json",
        GOOGLE_SERVICES_FILE_DEBUG: "unused-debug.json",
      },
      encoding: "utf8",
      stdio: "pipe",
    },
  );
  return JSON.parse(output);
}

it.each([
  ["production", "Paseo", "sh.paseo", "unused-prod.json"],
  ["development", "Paseo Debug", "sh.paseo.debug", "unused-debug.json"],
])(
  "keeps the upstream %s identity",
  (variant, name, packageId, googleServicesFile) => {
    const config = readVariant(variant);
    expect(config.android.permissions).not.toContain("android.permission.ACCESS_NETWORK_STATE");
    expect(config.android.permissions).not.toContain(
      "android.permission.FOREGROUND_SERVICE_DATA_SYNC",
    );
    expect(config.android.sync).toBe(false);
    expect(config.android.backupExclusions).toBe(false);
    expect(config).toMatchObject({
      name,
      pulse: false,
      scheme: "paseo",
      icon: "./assets/images/icon.png",
      android: { package: packageId, googleServicesFile },
    });
  },
  30_000,
);

it("isolates Pulse from upstream links and services", () => {
  const config = readVariant("pulse");
  expect(config).toMatchObject({
    name: "Paseo Pulse",
    pulse: true,
    scheme: "paseopulse",
    android: { package: "dev.worlt.paseopulse" },
  });
  expect(config.android.googleServicesFile).toBeUndefined();
  expect(config.android.permissions).toContain("android.permission.ACCESS_NETWORK_STATE");
  expect(config.android.sync).toBe(true);
  expect(config.android.backupExclusions).toBe(true);
  expect(config.android.permissions).toContain("android.permission.FOREGROUND_SERVICE_DATA_SYNC");
  // Always-on mode holds the heartbeat awake inside its foreground service.
  expect(config.android.permissions).toContain(
    "android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING",
  );
  expect(config.android.permissions).toContain("android.permission.WAKE_LOCK");
  expect(config.android.permissions).toContain("android.permission.REQUEST_INSTALL_PACKAGES");
  expect(config.eas).toBeUndefined();
  expect(config.owner).toBeUndefined();
  expect(config.version).toBe(
    `${require("../package.json").version}-pulse.${config.android.versionCode}`,
  );
}, 30_000);

it("bundles the Pulse Android client from this checkout even with shared node_modules", () => {
  const output = execFileSync(
    process.execPath,
    [
      "-e",
      `
      const config = require("./metro.config.cjs");
      const context = {
        originModulePath: require.resolve("./index.ts"),
        resolveRequest: () => ({ type: "sourceFile", filePath: "shared-client" }),
      };
      const entries = ["@getpaseo/client", "@getpaseo/client/internal/daemon-client"].map(
        name => config.resolver.resolveRequest(context, name, "android").filePath
      );
      entries.push(config.resolver.resolveRequest(context, "@getpaseo/client", "ios").filePath);
      console.log(JSON.stringify(entries));
    `,
    ],
    {
      cwd: resolve(__dirname, ".."),
      env: { ...process.env, APP_VARIANT: "pulse" },
      encoding: "utf8",
    },
  );
  expect(JSON.parse(output)).toEqual([
    resolve(__dirname, "../../client/dist/index.js"),
    resolve(__dirname, "../../client/dist/daemon-client.js"),
    "shared-client",
  ]);
}, 30_000);

it("rejects a typo instead of generating a production app", () => {
  expect(() => readVariant("pusle")).toThrow(/APP_VARIANT/);
}, 30_000);

it("declares the private, task-bound sync and keep-alive services once", () => {
  const { addService } = require("./with-pulse-sync");
  const manifest: { application: Array<{ $?: Record<string, string> }> } = { application: [{}] };
  addService(manifest);
  addService(manifest);
  expect(manifest.application[0]).toEqual({
    service: [
      {
        $: {
          "android:name": "dev.worlt.pulsepower.PulseSyncService",
          "android:exported": "false",
          "android:stopWithTask": "true",
          "android:foregroundServiceType": "dataSync",
        },
      },
      {
        $: {
          "android:name": "dev.worlt.pulsepower.PulseKeepAliveService",
          "android:exported": "false",
          "android:stopWithTask": "true",
          "android:foregroundServiceType": "remoteMessaging",
        },
      },
    ],
  });
});

it("excludes every app-data domain from Pulse cloud backup and device transfer", () => {
  const {
    domains,
    extractionRules,
    fullBackupRules,
    setBackupManifest,
  } = require("./with-pulse-backup-exclusions");
  const manifest: { application: Array<{ $?: Record<string, string> }> } = {
    application: [{}],
  };
  setBackupManifest(manifest);
  expect(manifest.application[0].$).toMatchObject({
    "android:allowBackup": "false",
    "android:fullBackupContent": "@xml/pulse_backup_rules",
    "android:dataExtractionRules": "@xml/pulse_data_extraction_rules",
  });
  for (const domain of domains) {
    const pathAttribute = ["database", "sharedpref"].includes(domain) ? "" : ' path="./"';
    expect(fullBackupRules()).toContain(`domain="${domain}"${pathAttribute}`);
  }
  const extraction = extractionRules();
  const cloudRules = extraction.match(/<cloud-backup>([\s\S]*?)<\/cloud-backup>/)?.[1] ?? "";
  const transferRules =
    extraction.match(/<device-transfer>([\s\S]*?)<\/device-transfer>/)?.[1] ?? "";
  expect(cloudRules).not.toBe("");
  expect(transferRules).not.toBe("");
  for (const domain of domains) {
    const pathAttribute = ["database", "sharedpref"].includes(domain) ? "" : ' path="./"';
    expect(cloudRules).toContain(`domain="${domain}"${pathAttribute}`);
    expect(transferRules).toContain(`domain="${domain}"${pathAttribute}`);
  }
});
