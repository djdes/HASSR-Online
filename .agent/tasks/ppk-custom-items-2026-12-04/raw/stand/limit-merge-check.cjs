/*
 * Limit check after the round-1 verifier finding P1 (problems.md): the fresh verifier's probe
 * `limit-merge-probe.cjs`, kept here below this header so the fix is reproducible. One change: the
 * login waits for hydration (a click before it submits the form natively and stays on /login).
 * Before the fix: the stale PUT got 200 and stored c-r00000000049 (with text and file) dropped
 * out (exit 2). After the fix: 400 «Своих пунктов — не больше 50», nothing lost (exit 0).
 *
 *   source stand-env.sh && node .agent/tasks/ppk-custom-items-2026-12-04/raw/stand/limit-merge-check.cjs <data.json>
 *
 * Local stand only (the script refuses a non-local database); cleans up after itself.
 */
/*
 * Verifier probe (spec ppk-custom-items-2026-12-04, AC1 «51-й свой пункт — 400» / data loss):
 * the area has 50 custom items (one of them with text and a file); a PUT from a tab opened
 * earlier (standard layout + 1 new custom item) adds a 51st item. Local stand only; cleans up.
 *
 *   source stand-env.sh && NODE_PATH=<repo>/node_modules node limit-merge-probe.cjs <dataA.json>
 */
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { chromium } = require("playwright");

const BASE = "http://localhost:3005";
const DB_URL = (process.env.DATABASE_URL || "").split("?")[0];
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(DB_URL)) throw new Error("local database only");
const A = JSON.parse(readFileSync(process.argv[2], "utf8"));
const STRUCTURE = "/api/production-control/structure";
const FILES = "/api/production-control/files";
const sql = (query) => execFileSync("psql", [DB_URL, "-tAc", query], { stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
const q = (value) => `'${String(value).replace(/'/g, "''")}'`;
const id12 = (n) => `c-r${String(n).padStart(11, "0")}`;
const LAST = id12(49);
const NEW = "c-stale0000001";
const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const cleanup = () => {
  sql(`delete from "PpkRecord" where "organizationId"=${q(A.orgId)} and "buildingId" is null and block in ('structure-layout','custom-item-text')`);
  sql(`delete from "KnowledgeDocument" where "organizationId"=${q(A.orgId)} and "buildingId" is null and folder like 'item:%'`);
};

(async () => {
  if (sql(`select count(*) from "PpkRecord" where "organizationId"=${q(A.orgId)} and "buildingId" is null and block in ('structure-layout','custom-item-text')`) !== "0") {
    throw new Error("stand org is not in the standard structure; refusing");
  }
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || "/opt/pw-browsers/chromium" });
  const page = await (await browser.newContext({ locale: "ru-RU" })).newPage();
  await page.goto(`${BASE}/login`, { waitUntil: "load", timeout: 180_000 });
  // Wait for hydration: a click before it submits the login form natively.
  await page.waitForFunction(() => {
    const button = document.querySelector('button[type="submit"]');
    return Boolean(button) && Object.keys(button).some((key) => key.startsWith("__reactProps"));
  }, null, { timeout: 60_000 });
  await page.fill("#email", A.manager);
  await page.fill("#password", A.password);
  await Promise.all([page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 120_000 }), page.locator('button[type="submit"]').first().click()]);
  const layoutOf = async () => (await (await page.request.get(`${BASE}${STRUCTURE}`)).json()).layout;

  // Tab 1 is opened now, with the standard structure.
  const staleTab = await layoutOf();
  // Tab 2 adds 50 custom items; the last one gets a text and a file.
  const fifty = Array.from({ length: 50 }, (_, n) => ({ id: id12(n), section: "plan", title: `Свой ${n}`, hidden: false }));
  const put50 = await page.request.put(`${BASE}${STRUCTURE}`, { data: { layout: { ...staleTab, items: [...staleTab.items, ...fifty] } } });
  const text = await page.request.put(`${BASE}${STRUCTURE}/items/${LAST}`, { data: { text: "Важный текст пункта" } });
  const file = await page.request.post(`${BASE}${FILES}`, { multipart: { folder: `item:${LAST}`, file: { name: "akt.png", mimeType: "image/png", buffer: png } } });
  console.log(`setup: PUT 50 custom = ${put50.status()}, text = ${text.status()}, file = ${file.status()}`);

  // Contrast: a payload with all 50 stored + 1 new is refused (AC1 normal path).
  const full = await layoutOf();
  const put51 = await page.request.put(`${BASE}${STRUCTURE}`, {
    data: { layout: { ...full, items: [...full.items, { id: "c-fullpayload1", section: "plan", title: "51-й в полной структуре", hidden: false }] } },
  });
  console.log(`payload with 51 custom items: ${put51.status()} ${JSON.stringify(await put51.json().catch(() => null))}`);

  // Tab 1 (stale, without the 50) adds one custom item: the area would have 51.
  const stale = await page.request.put(`${BASE}${STRUCTURE}`, {
    data: { layout: { ...staleTab, items: [...staleTab.items, { id: NEW, section: "plan", title: "Пункт из старой вкладки", hidden: false }] } },
  });
  const after = await layoutOf();
  const custom = after.items.filter((item) => item.custom);
  const lost = fifty.map((item) => item.id).filter((id) => !custom.some((item) => item.id === id));
  console.log(`stale PUT adding a 51st custom item: ${stale.status()} (AC1 expects 400)`);
  console.log(`after: custom=${custom.length}, new kept=${custom.some((item) => item.id === NEW)}, lost=${JSON.stringify(lost)}`);
  const orphanText = sql(`select data->>'text' from "PpkRecord" where "organizationId"=${q(A.orgId)} and singleton=${q(`custom-item-text:${LAST}`)}`);
  const orphanFiles = sql(`select count(*) from "KnowledgeDocument" where "organizationId"=${q(A.orgId)} and folder=${q(`item:${LAST}`)}`);
  console.log(`DB after: text of ${LAST} = ${JSON.stringify(orphanText)}, files = ${orphanFiles}`);
  const reachText = await page.request.put(`${BASE}${STRUCTURE}/items/${LAST}`, { data: { text: "x" } });
  const reachDelete = await page.request.delete(`${BASE}${STRUCTURE}/items/${LAST}`);
  const reachFiles = await page.request.get(`${BASE}${FILES}?folder=${encodeURIComponent(`item:${LAST}`)}`);
  console.log(`reachability of ${LAST}: PUT text ${reachText.status()}, DELETE forever ${reachDelete.status()}, list files ${reachFiles.status()}`);
  const verdict = stale.status() === 400 && lost.length === 0;
  console.log(verdict ? "OK: 51st refused, nothing lost" : "DEFECT REPRODUCED: 51st accepted with 200 and a stored custom item (with text and file) dropped");

  cleanup();
  const left = [
    sql(`select count(*) from "PpkRecord" where "organizationId"=${q(A.orgId)} and "buildingId" is null and block in ('structure-layout','custom-item-text')`),
    sql(`select count(*) from "KnowledgeDocument" where "organizationId"=${q(A.orgId)} and folder like 'item:%'`),
  ];
  console.log(`cleanup: records/files left = ${left.join("/")}`);
  await browser.close();
  process.exitCode = verdict ? 0 : 2;
})().catch((error) => {
  console.error(error);
  try {
    cleanup();
  } catch {}
  process.exit(1);
});
