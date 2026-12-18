const { withAndroidManifest } = require("expo/config-plugins");

function addService(manifest) {
  const app = manifest.application[0];
  const services = (app.service ??= []);
  const name = "dev.worlt.pulsepower.PulseSyncService";
  if (services.some((entry) => entry.$["android:name"] === name)) return;
  services.push({
    $: {
      "android:name": name,
      "android:exported": "false",
      "android:stopWithTask": "true",
      "android:foregroundServiceType": "dataSync",
    },
  });
}
module.exports = (config) =>
  withAndroidManifest(config, (mod) => {
    addService(mod.modResults.manifest);
    return mod;
  });
module.exports.addService = addService;
