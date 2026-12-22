const { withAndroidManifest } = require("expo/config-plugins");

const services = [
  { name: "dev.worlt.pulsepower.PulseSyncService", type: "dataSync" },
  // Always-on mode keeps the host connection, which carries agent messages to this phone.
  { name: "dev.worlt.pulsepower.PulseKeepAliveService", type: "remoteMessaging" },
];

function addService(manifest) {
  const app = manifest.application[0];
  const entries = (app.service ??= []);
  for (const { name, type } of services) {
    if (entries.some((entry) => entry.$["android:name"] === name)) continue;
    entries.push({
      $: {
        "android:name": name,
        "android:exported": "false",
        "android:stopWithTask": "true",
        "android:foregroundServiceType": type,
      },
    });
  }
}
module.exports = (config) =>
  withAndroidManifest(config, (mod) => {
    addService(mod.modResults.manifest);
    return mod;
  });
module.exports.addService = addService;
