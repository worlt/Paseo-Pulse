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
    console.log(JSON.stringify({ name, scheme, icon, android, version, eas: extra.eas, owner }));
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
    expect(readVariant(variant)).toMatchObject({
      name,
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
    scheme: "paseopulse",
    android: { package: "dev.worlt.paseopulse" },
  });
  expect(config.android.googleServicesFile).toBeUndefined();
  expect(config.eas).toBeUndefined();
  expect(config.owner).toBeUndefined();
  expect(config.version).toBe(
    `${require("../package.json").version}-pulse.${config.android.versionCode}`,
  );
}, 30_000);

it("rejects a typo instead of generating a production app", () => {
  expect(() => readVariant("pusle")).toThrow(/APP_VARIANT/);
}, 30_000);
