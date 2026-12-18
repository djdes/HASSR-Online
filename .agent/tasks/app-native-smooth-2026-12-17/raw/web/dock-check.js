// QR page on the shared tablet: the dock is first in <body>, the spacer is last, the dock sits at
// the bottom of the screen, and the end of the form is not hidden under it.
const { chromium } = require("playwright");
const fs = require("fs");
const S = "/tmp/claude-0/s/680583998125/scratchpad";
const OUT = S + "/dockcheck";
const UA = "Mozilla/5.0 (Linux; Android 11; T10 Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 WeSetupApp/1.3.0 (android)";
const HUB = fs.readFileSync(S + "/smooth/hub-path.txt", "utf8").trim();
(async () => {
  const browser = await chromium.launch();
  const result = {};
  for (const [name, viewport] of [["tablet", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }]]) {
    const ctx = await browser.newContext({ storageState: S + "/smooth/tablet-state.json", userAgent: UA, viewport, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.setDefaultTimeout(240000);
    const res = await page.goto("http://localhost:3000" + HUB, { waitUntil: "load" });
    const raw = await res.text();
    const info = await page.evaluate(() => {
      const body = document.body;
      const dock = document.getElementById("kiosk-dock");
      const r = dock && dock.querySelector(".kd-bar").getBoundingClientRect();
      const kids = [...body.children].map((e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (e.className && typeof e.className === "string" ? "." + e.className.split(" ")[0] : ""));
      return {
        firstChildren: kids.slice(0, 3),
        lastChildren: kids.slice(-3),
        dockBarBottomGap: r ? Math.round(innerHeight - r.bottom) : null,
        dockBarHeight: r ? Math.round(r.height) : null,
        expectInHead: !!document.head.querySelector('link[rel="expect"][href="#kiosk-dock"]'),
        spaces: document.querySelectorAll(".kd-space").length,
        vtName: dock ? getComputedStyle(dock.querySelector(".kd-bar")).viewTransitionName : null,
      };
    });
    info.status = res.status();
    info.rawDockBeforeForm = raw.indexOf('id="kiosk-dock"') < raw.indexOf("<main") || raw.indexOf('id="kiosk-dock"') < raw.indexOf('class="wrap');
    info.rawDockOffset = raw.indexOf('id="kiosk-dock"');
    info.rawLength = raw.length;
    await page.screenshot({ path: `${OUT}/qr-${name}-top.png` });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(300);
    info.endVisible = await page.evaluate(() => {
      const bar = document.querySelector("#kiosk-dock .kd-bar").getBoundingClientRect();
      // Last visible content element before the spacer.
      const all = [...document.body.querySelectorAll("*")].filter((e) => !e.closest("#kiosk-dock") && !e.classList.contains("kd-space") && e.tagName !== "STYLE" && e.tagName !== "SCRIPT" && e.getBoundingClientRect().height > 0);
      const last = all.reduce((a, e) => (e.getBoundingClientRect().bottom > a.getBoundingClientRect().bottom ? e : a), all[0]);
      const lr = last.getBoundingClientRect();
      return { lastTag: last.tagName.toLowerCase() + "." + (last.className || ""), lastBottom: Math.round(lr.bottom), barTop: Math.round(bar.top), clear: lr.bottom <= bar.top };
    });
    await page.screenshot({ path: `${OUT}/qr-${name}-bottom.png` });
    result[name] = info;
    await ctx.close();
  }
  console.log(JSON.stringify(result, null, 1));
  await browser.close();
})();
