// Independent, monotonically increasing Android build number, including same-tag fixes.
const versionCode = 1;

module.exports = {
  name: "Paseo Pulse",
  packageId: "dev.worlt.paseopulse",
  scheme: "paseopulse",
  versionCode,
  icon: "./pulse/icon.png",
  adaptiveIcon: {
    backgroundColor: "#101D35",
    foregroundImage: "./pulse/foreground.png",
    monochromeImage: "./pulse/monochrome.png",
  },
};
