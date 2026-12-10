const { chromium } = require("playwright");
const { execSync } = require("child_process");
const OUT = process.argv[2];
const DB = process.argv[3];
const POINT = "cmxg4s8xa000yw17dp1z44fzb";
const OFFICE = "cmxg4s8yo000zw17d92z724gg";
const CLIMATE = "cmxg49qzz0012ud7dgpaw1flp";
const results = [];
const log = (...a) => { const line = a.join(" "); results.push(line); console.log("[api]", line); };
const sql = (q) => execSync(`psql "${DB}" -At -F'|' -c "${q.replace(/"/g, '\\"')}"`).toString().trim();
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  page.setDefaultTimeout(90000);
  await page.goto("http://localhost:3000/login");
  await page.fill("#email", process.env.E2E_EMAIL);
  await page.fill("#password", process.env.E2E_PASSWORD);
  await page.locator("form button[type=submit]").first().click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  const base = "http://localhost:3000"; const raw = page.request; const req = { post: (u, o) => raw.post(base + u, o), put: (u, o) => raw.put(base + u, o), patch: (u, o) => raw.patch(base + u, o), delete: (u, o) => raw.delete(base + u, o) };
  const json = async (r) => ({ status: r.status(), body: await r.json().catch(() => null) });

  // AC4.1 — climate legacy row → linked room card
  await page.goto(`http://localhost:3000/journals/climate_control/documents/${CLIMATE}`);
  await page.waitForTimeout(3000);
  const legacy = page.getByRole("button", { name: /Изменить нормы помещения/ }).first();
  log("AC4 legacy rows on page:", await page.getByRole("button", { name: /Изменить нормы помещения/ }).count());
  await page.screenshot({ path: `${OUT}/c12a-climate-before.png` });
  await legacy.scrollIntoViewIfNeeded();
  await legacy.dispatchEvent("click");
  await page.getByRole("dialog").waitFor({ timeout: 60000 });
  await page.waitForTimeout(2500);
  log("AC4.1 dialog:", (await page.getByRole("dialog").first().innerText()).replace(/\s+/g, " ").slice(0, 220));
  await page.screenshot({ path: `${OUT}/c12-climate-legacy-linked.png` });
  const linked = sql(`select count(*) from jsonb_array_elements(config->'rooms') r where r ? 'roomId'`);
  log("AC4.1 rows linked in document config:", linked);
  require("fs").writeFileSync(`${OUT}/climate-checks.txt`, results.join("\n") + "\n");
  await browser.close();
})().catch((e) => { console.error("[api] FAILED", String(e).slice(0, 600)); require("fs").writeFileSync(`${OUT}/climate-checks.txt`, results.join("\n") + "\nFAILED " + String(e).slice(0, 600) + "\n"); process.exit(1); });
