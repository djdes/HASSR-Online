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

  // AC3.4 — case-insensitive duplicate
  let r = await json(await req.post("/api/settings/rooms", { data: { buildingId: POINT, name: "E2E Кладовая", kind: "storage" } }));
  log("AC3 create room:", r.status);
  const roomId = r.body?.room?.id;
  r = await json(await req.post("/api/settings/rooms", { data: { buildingId: POINT, name: "e2e кладовая", kind: "storage" } }));
  log("AC3.4 duplicate other case:", r.status, r.body?.error ?? "");
  const area = sql(`select id from "Area" where "organizationId"='demo-screenshots' and "buildingId"='${POINT}' and lower(name)='e2e кладовая'`);
  log("AC3 mirror area exists:", Boolean(area));

  // AC3.1 — area rename → room rename
  r = await json(await req.put(`/api/areas/${area}`, { data: { name: "E2E Кладовая сухая", buildingId: POINT } }));
  log("AC3.1 PUT area:", r.status, "room now:", sql(`select name from "Room" where id='${roomId}'`));

  // AC5.1 — move room to the office
  r = await json(await req.patch(`/api/settings/rooms/${roomId}`, { data: { buildingId: OFFICE } }));
  log("AC5.1 PATCH move:", r.status, "room building:", sql(`select "buildingId" from "Room" where id='${roomId}'`) === OFFICE ? "office" : "?",
    "area building:", sql(`select "buildingId" from "Area" where id='${area}'`) === OFFICE ? "office" : "?");
  // move back for the clash check: a same-name room in target → 409
  const clash = await json(await req.post("/api/settings/rooms", { data: { buildingId: POINT, name: "E2E Кладовая сухая", kind: "storage" } }));
  r = await json(await req.patch(`/api/settings/rooms/${roomId}`, { data: { buildingId: POINT } }));
  log("AC5.1 move into same-name room:", r.status, r.body?.error ?? "");
  if (clash.body?.room?.id) await req.delete(`/api/settings/rooms/${clash.body.room.id}`);

  // AC3.2 — area delete → room delete
  r = await json(await req.delete(`/api/areas/${area}`));
  log("AC3.2 DELETE area:", r.status, "room left:", sql(`select count(*) from "Room" where id='${roomId}'`));

  // AC3.3 — copy rooms creates mirror areas
  const before = Number(sql(`select count(*) from "Area" where "buildingId"='${OFFICE}'`));
  r = await json(await req.post(`/api/settings/buildings/${OFFICE}/copy-rooms`, { data: { fromBuildingId: POINT } }));
  const after = Number(sql(`select count(*) from "Area" where "buildingId"='${OFFICE}'`));
  const officeRooms = Number(sql(`select count(*) from "Room" where "buildingId"='${OFFICE}'`));
  log("AC3.3 copy-rooms:", r.status, "office rooms:", officeRooms, "office areas before/after:", before, after);

  // AC4.1 — climate legacy row → linked room card
  await page.goto(`http://localhost:3000/journals/climate_control/documents/${CLIMATE}`);
  await page.waitForTimeout(3000);
  const legacy = page.getByRole("button", { name: /Изменить нормы помещения/ }).first();
  log("AC4 legacy rows on page:", await page.getByRole("button", { name: /Изменить нормы помещения/ }).count());
  await legacy.click();
  await page.getByRole("dialog").waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  log("AC4.1 dialog:", (await page.getByRole("dialog").locator("h2").first().innerText()).trim());
  await page.screenshot({ path: `${OUT}/c12-climate-legacy-linked.png` });
  const linked = sql(`select count(*) from jsonb_array_elements(config->'rooms') r where r ? 'roomId'`);
  log("AC4.1 rows linked in document config:", linked);
  require("fs").writeFileSync(`${OUT}/api-checks.txt`, results.join("\n") + "\n");
  await browser.close();
})().catch((e) => { console.error("[api] FAILED", String(e).slice(0, 600)); require("fs").writeFileSync(`${OUT}/api-checks.txt`, results.join("\n") + "\nFAILED " + String(e).slice(0, 600) + "\n"); process.exit(1); });
