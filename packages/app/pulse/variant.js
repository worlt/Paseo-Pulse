// Independent, monotonically increasing Android build number, including same-tag fixes.
const versionCode = 16;

module.exports = {
  name: "Paseo Pulse",
  packageId: "dev.worlt.paseopulse",
  scheme: "paseopulse",
  versionCode,
  icon: "./pulse/icon.png",
  adaptiveIcon: {
    backgroundColor: "#000000",
    foregroundImage: "./pulse/foreground.png",
    monochromeImage: "./pulse/monochrome.png",
  },
};
