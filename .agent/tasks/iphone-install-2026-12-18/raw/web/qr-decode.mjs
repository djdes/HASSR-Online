// Decode a QR SVG the way a phone camera does: rasterize, then read pixels.
// Usage: node qr-decode.mjs <file.svg> [...more.svg]
import { readFileSync } from "node:fs";

import { createCanvas, loadImage } from "@napi-rs/canvas";
import jsQR from "jsqr";

for (const file of process.argv.slice(2)) {
  const image = await loadImage(readFileSync(file));
  const scale = 4;
  const canvas = createCanvas(image.width * scale, image.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  console.log(`${file}\t${jsQR(data.data, data.width, data.height)?.data ?? "NOT DECODED"}`);
}
