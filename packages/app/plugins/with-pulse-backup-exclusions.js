const fs = require("node:fs/promises");
const path = require("node:path");
const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");

const domains = [
  "root",
  "file",
  "database",
  "sharedpref",
  "external",
  "device_root",
  "device_file",
  "device_database",
  "device_sharedpref",
];

function excludesXml() {
  return domains
    .map((domain) => {
      const pathAttribute = ["database", "sharedpref"].includes(domain) ? "" : ' path="./"';
      return `    <exclude domain="${domain}"${pathAttribute} />`;
    })
    .join("\n");
}

function fullBackupRules() {
  return `<?xml version="1.0" encoding="utf-8"?>\n<full-backup-content>\n${excludesXml("full-backup-content")}\n</full-backup-content>\n`;
}

function extractionRules() {
  const rules = excludesXml("data-extraction-rules");
  return `<?xml version="1.0" encoding="utf-8"?>\n<data-extraction-rules>\n  <cloud-backup>\n${rules}\n  </cloud-backup>\n  <device-transfer>\n${rules}\n  </device-transfer>\n</data-extraction-rules>\n`;
}

function setBackupManifest(manifest) {
  const application = manifest.application?.[0];
  if (!application) throw new Error("Android manifest application element is missing");
  application.$ ??= {};
  Object.assign(application.$, {
    "android:allowBackup": "false",
    "android:fullBackupContent": "@xml/pulse_backup_rules",
    "android:dataExtractionRules": "@xml/pulse_data_extraction_rules",
  });
}

function withPulseBackupExclusions(config) {
  config = withAndroidManifest(config, (mod) => {
    setBackupManifest(mod.modResults.manifest);
    return mod;
  });
  return withDangerousMod(config, [
    "android",
    async (mod) => {
      const xmlDirectory = path.join(mod.modRequest.platformProjectRoot, "app/src/main/res/xml");
      await fs.mkdir(xmlDirectory, { recursive: true });
      await Promise.all([
        fs.writeFile(path.join(xmlDirectory, "pulse_backup_rules.xml"), fullBackupRules()),
        fs.writeFile(path.join(xmlDirectory, "pulse_data_extraction_rules.xml"), extractionRules()),
      ]);
      return mod;
    },
  ]);
}

module.exports = withPulseBackupExclusions;
module.exports.domains = domains;
module.exports.extractionRules = extractionRules;
module.exports.fullBackupRules = fullBackupRules;
module.exports.setBackupManifest = setBackupManifest;
