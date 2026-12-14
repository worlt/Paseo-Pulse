// Run from packages/app with Node and the workspace copy of sharp.
const sharp = require("sharp");
const { join } = require("node:path");

// A terminal prompt followed by a pulse trace. Keep the adaptive mark inside the mask.
function render(file, size, scale, singleColor, background) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="-54 -54 108 108">
    ${background ? '<rect x="-54" y="-54" width="108" height="108" fill="#101D35"/>' : ""}
    <g transform="scale(${scale})" fill="none" stroke-linejoin="round" stroke-linecap="round">
      <path d="M-23 -11 L-12 0 L-23 11" stroke="#fff" stroke-width="6.5"/>
      <path d="M-6 6 H0 L6 -17 L13 16 L18 1 H25" stroke="${singleColor ? "#fff" : "#48E7C8"}" stroke-width="5.5"/>
    </g>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toFile(join(__dirname, file));
}

Promise.all([
  render("icon.png", 1024, 1.36, false, true),
  render("foreground.png", 1024, 1, false, false),
  render("monochrome.png", 1024, 1, true, false),
  render("notification.png", 96, 1.68, true, false),
]).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
