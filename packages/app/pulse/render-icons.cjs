// Run from packages/app with Node and the workspace copy of sharp.
const sharp = require("sharp");
const { join } = require("node:path");

// icon-source.png is the user-approved, black-background artwork.
// Keep black as transparency for Android's adaptive and notification masks.
const source = join(__dirname, "icon-source.png");
const CANVAS_SIZE = 1024;
const ARTWORK_SIZE = Math.round(CANVAS_SIZE * 0.68);
const PADDING_BEFORE = Math.floor((CANVAS_SIZE - ARTWORK_SIZE) / 2);
const PADDING_AFTER = CANVAS_SIZE - ARTWORK_SIZE - PADDING_BEFORE;

async function renderMask(artwork, file, size) {
  const { data, info } = await sharp(artwork)
    .resize(size, size, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const alpha = Buffer.alloc(info.width * info.height);

  for (let pixel = 0; pixel < alpha.length; pixel += 1) {
    const offset = pixel * info.channels;
    alpha[pixel] = Math.max(data[offset], data[offset + 1], data[offset + 2]);
  }

  await sharp({
    create: {
      width: info.width,
      height: info.height,
      channels: 3,
      background: { r: 255, g: 255, b: 255 },
    },
  })
    .joinChannel(alpha, {
      raw: { width: info.width, height: info.height, channels: 1 },
    })
    .png()
    .toFile(join(__dirname, file));
}

async function main() {
  const resizedArtwork = await sharp(source)
    .resize(ARTWORK_SIZE, ARTWORK_SIZE, { fit: "fill" })
    .png()
    .toBuffer();
  const artwork = await sharp(resizedArtwork)
    .extend({
      top: PADDING_BEFORE,
      bottom: PADDING_AFTER,
      left: PADDING_BEFORE,
      right: PADDING_AFTER,
      background: { r: 0, g: 0, b: 0 },
    })
    .png()
    .toBuffer();

  await Promise.all([
    sharp(artwork).png().toFile(join(__dirname, "icon.png")),
    renderMask(artwork, "foreground.png", CANVAS_SIZE),
    renderMask(artwork, "monochrome.png", CANVAS_SIZE),
    renderMask(artwork, "notification.png", 96),
  ]);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
