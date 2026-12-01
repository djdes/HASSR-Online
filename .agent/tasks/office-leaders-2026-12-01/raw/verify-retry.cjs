const { chromium } = require("playwright");
const BASE = "http://localhost:3000";
(async () => {
  const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: "ru-RU" });
  const page = await context.newPage();
  const posts = [];
  page.on("response", async (r) => {
    if (r.url().endsWith("/api/positions") && r.request().method() === "POST") posts.push(r.status());
  });
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle", timeout: 180000 });
  await page.fill("#email", "owner@stand.local");
  await page.fill("#password", "Stand-12345");
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 180000 }), page.click("button[type=submit]")]);
  await page.goto(`${BASE}/settings/organization/office`, { waitUntil: "networkidle", timeout: 240000 });
  await page.locator("[data-office-staff-edit]").filter({ hasText: "Олег Владелец" }).click();
  const dialog = page.locator("[role=dialog]");
  await dialog.locator("#edit-emp-pos").waitFor({ timeout: 60000 });
  await page.waitForTimeout(1000);
  await dialog.locator("#edit-emp-pos").selectOption({ label: "+ Новая должность…" });
  await dialog.getByRole("button", { name: "Сотрудники", exact: true }).click();
  await dialog.locator("[data-testid=staff-edit-new-position]").fill("Бухгалтер");
  console.log("hint:", (await dialog.locator("[data-testid=staff-edit-position-hint]").innerText()).trim());
  const puts = [];
  page.on("request", (r) => { if (r.url().includes("/api/users/") && r.method() === "PUT") puts.push(r.url()); });
  for (const attempt of [1, 2]) {
    await dialog.getByRole("button", { name: "Сохранить" }).click();
    await page.waitForTimeout(1500);
    console.log(`attempt ${attempt}: PUT requests so far ${puts.length}`);
  }
  console.log("POST /api/positions statuses:", JSON.stringify(posts));
  const toasts = await page.locator("[data-sonner-toast]").allInnerTexts();
  console.log("toasts:", JSON.stringify(toasts.map((s) => s.replace(/\s+/g, " "))));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
