// Render downloaded QR SVGs offline in Chromium and decode them with jsQR.
// Usage: node decode-svgs.js <dir-with-svgs>
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const DEC = "/tmp/claude-0/s/680583998125/scratchpad/qr-decode/node_modules/";
const jsQR = require(DEC + "jsqr");
const { PNG } = require(DEC + "pngjs");
const dir = process.argv[2];
(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 700, height: 900 } });
  await context.route("**/*", (r) => r.abort()); // no network at all
  const page = await context.newPage();
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".svg")).sort()) {
    const svg = fs.readFileSync(path.join(dir, f));
    await page.setContent(`<body style="margin:0;background:#fff"><img id="q" width="440" src="data:image/svg+xml;base64,${svg.toString("base64")}"></body>`);
    await page.waitForFunction(() => { const i = document.getElementById("q"); return i.complete && i.naturalWidth > 0; });
    const buf = await page.locator("#q").screenshot();
    const png = PNG.sync.read(buf);
    const hit = jsQR(new Uint8ClampedArray(png.data), png.width, png.height, { inversionAttempts: "attemptBoth" });
    const text = (await page.evaluate(async (src) => { const t = await (await fetch(src)).text(); return [...t.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]).join(" | "); }, `data:image/svg+xml;base64,${svg.toString("base64")}`).catch(() => ""));
    console.log(JSON.stringify({ file: f, bytes: svg.length, decoded: hit ? hit.data : null, caption: text }));
  }
  await browser.close();
})().catch((e) => { console.error(String(e).slice(0, 500)); process.exit(1); });
