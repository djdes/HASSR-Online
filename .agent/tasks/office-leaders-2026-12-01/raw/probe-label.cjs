const { chromium } = require("playwright");
const OUT = "/tmp/claude-0/-home-user-HASSR-Online/911f4918-f780-52bd-94fe-c5bd582594d3/scratchpad/shots";
(async () => {
  const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "ru-RU" });
  const page = await context.newPage();
  await page.goto("http://localhost:3000/login", { waitUntil: "networkidle", timeout: 180000 });
  await page.fill("#email", "owner@stand.local");
  await page.fill("#password", "Stand-12345");
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 180000 }), page.click("button[type=submit]")]);
  await page.goto("http://localhost:3000/settings/organization/office", { waitUntil: "networkidle", timeout: 240000 });
  await page.locator("[data-office-staff-edit]").filter({ hasText: "Олег Владелец" }).click();
  const dialog = page.locator("[role=dialog]");
  await dialog.locator("#edit-emp-pos").waitFor({ timeout: 60000 });
  await page.waitForTimeout(1200);
  await dialog.locator("#edit-emp-pos").locator("xpath=..").screenshot({ path: `${OUT}/label-edit-desk.png` });
  const info = await dialog.locator("label[for=edit-emp-pos]").evaluate((el) => {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    return { text: el.textContent, top: r.top, left: r.left, w: r.width, h: r.height, color: cs.color, z: cs.zIndex, vis: cs.visibility, op: cs.opacity };
  });
  console.log("edit label:", JSON.stringify(info));
  await page.keyboard.press("Escape");
  await page.goto("http://localhost:3000/settings/organization/office", { waitUntil: "networkidle", timeout: 240000 });
  await page.locator("[data-office-staff-add]").click();
  await dialog.locator("#add-emp-pos").waitFor({ timeout: 60000 });
  await page.waitForTimeout(1200);
  await dialog.locator("#add-emp-pos").locator("xpath=..").screenshot({ path: `${OUT}/label-add-desk.png` });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
