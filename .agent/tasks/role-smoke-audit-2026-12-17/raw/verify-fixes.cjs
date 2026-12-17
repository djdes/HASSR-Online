/* Live HTTP verification of the role fixes against the seeded smoke DB.
 * Usage: PORT=3006 SEED=seed.json node verify-fixes.cjs out.json
 * Needs DATABASE_URL (setup rows are written with Prisma). */
const fs = require("fs");
const path = require("path");
const { PrismaClient } = require(path.join(process.env.APP_DIR || process.cwd(), "node_modules/@prisma/client"));
const { PrismaPg } = require(path.join(process.env.APP_DIR || process.cwd(), "node_modules/@prisma/adapter-pg"));

const PORT = Number(process.env.PORT || 3006);
const BASE = `http://localhost:${PORT}`;
const seed = JSON.parse(fs.readFileSync(process.env.SEED, "utf8").trim().split("\n").pop());
const OUT = process.argv[2] || "verify.json";
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

class Jar {
  constructor() { this.c = new Map(); }
  add(res) {
    const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    for (const raw of list) {
      const [pair] = raw.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1);
      if (/max-age=0/i.test(raw) || value === "") this.c.delete(name); else this.c.set(name, value);
    }
  }
  header() { return [...this.c].map(([k, v]) => `${k}=${v}`).join("; "); }
}

async function login(key) {
  const acc = seed.accounts[key];
  const jar = new Jar();
  const csrfRes = await fetch(`${BASE}/api/auth/csrf`);
  jar.add(csrfRes);
  const { csrfToken } = await csrfRes.json();
  const body = new URLSearchParams({ csrfToken, email: acc.email, password: seed.password, json: "true", callbackUrl: `${BASE}/journals` });
  const res = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: jar.header() },
    body,
    redirect: "manual",
  });
  jar.add(res);
  const session = await sessionOf(jar);
  return { jar, session, status: res.status, location: res.headers.get("location") };
}

async function sessionOf(jar) {
  const sres = await fetch(`${BASE}/api/auth/session`, { headers: { cookie: jar.header() } });
  jar.add(sres);
  return sres.json().catch(() => null);
}

async function call(jar, method, url, body, extraHeaders = {}) {
  const headers = { cookie: jar.header(), ...extraHeaders };
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers["content-type"] = "application/json"; payload = JSON.stringify(body); }
  const res = await fetch(`${BASE}${url}`, { method, headers, body: payload, redirect: "manual" });
  jar.add(res);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, json, text, location: res.headers.get("location") };
}

const results = [];
function check(ac, name, ok, detail) {
  results.push({ ac, name, pass: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${ac} ${name} :: ${JSON.stringify(detail).slice(0, 300)}`);
}

const isForbiddenPage = (r) => r.status === 403 || /data-access-denied="forbidden"|NEXT_HTTP_ERROR_FALLBACK;403/.test(r.text);
const today = new Date().toISOString().slice(0, 10);

(async () => {
  const acc = seed.accounts;
  const s = {};
  for (const key of ["owner", "manager", "head_chef", "cook_list", "cook_auto", "observer", "control_group", "control_manager", "net_point_manager"]) {
    s[key] = await login(key);
  }

  // ---------- setup rows ----------
  const ccp = await db.journalTemplate.findUnique({ where: { code: "ccp_monitoring" }, select: { id: true } });
  let entry = await db.journalEntry.findFirst({ where: { organizationId: seed.orgId, batchKey: "SMOKE-BATCH-1" }, select: { id: true } });
  if (!entry) {
    entry = await db.journalEntry.create({
      data: { organizationId: seed.orgId, templateId: ccp.id, filledById: acc.owner.id, batchKey: "SMOKE-BATCH-1", data: { note: "smoke" } },
      select: { id: true },
    });
  }

  // ---------- AC1: archived person cannot sign in ----------
  const archived = await login("archived");
  check("AC1", "archived account (archivedAt set, isActive true) gets no session", !archived.session || !archived.session.user, { status: archived.status, session: archived.session });

  // ---------- AC1+AC2: archiving ends the live session at once ----------
  const before = await call(s.cook_auto.jar, "GET", "/api/auth/session");
  const arch = await call(s.owner.jar, "POST", `/api/staff/${acc.cook_auto.id}/archive`, {});
  const after = await call(s.cook_auto.jar, "GET", "/api/auth/session");
  const page = await call(s.cook_auto.jar, "GET", "/journals");
  check("AC2", "archive by owner succeeds", arch.status === 200, { status: arch.status, body: arch.json });
  check("AC1", "archived person's session is gone right after archiving", Boolean(before.json?.user) && !after.json?.user, { before: Boolean(before.json?.user), after: after.json });
  check("AC1", "archived person's /journals goes to login", page.status >= 300 && page.status < 400 && /login/.test(page.location || ""), { status: page.status, location: page.location });
  const unarch = await call(s.owner.jar, "DELETE", `/api/staff/${acc.cook_auto.id}/archive`);
  check("AC2", "unarchive restores the person (setup cleanup)", unarch.status === 200, { status: unarch.status, body: unarch.json });
  // Recheck F9: the restored person signs in at once (no cached «blocked» for a minute).
  const backAgain = await login("cook_auto");
  check("AC1", "restored person signs in right after unarchiving", Boolean(backAgain.session?.user), { session: Boolean(backAgain.session?.user) });
  s.cook_auto = backAgain.session?.user ? backAgain : await login("cook_auto");

  // ---------- AC4: membership follows home role ----------
  await db.organizationMember.upsert({
    where: { userId_organizationId: { userId: acc.cook_list.id, organizationId: seed.netOrgId } },
    create: { userId: acc.cook_list.id, organizationId: seed.netOrgId, role: "manager" },
    update: {},
  });
  await db.user.update({ where: { id: acc.cook_list.id }, data: { lastActiveOrganizationId: seed.netOrgId } });
  const cookAgain = await login("cook_list");
  const switched = await call(cookAgain.jar, "POST", "/api/me/active-organization", { organizationId: seed.netOrgId });
  const cookSession = await sessionOf(cookAgain.jar);
  check("AC4", "cook with a stale membership is not management in the other org", cookSession?.user?.role !== "owner" && cookSession?.user?.activeOrganizationId !== seed.netOrgId, { switch: switched.status, role: cookSession?.user?.role, active: cookSession?.user?.activeOrganizationId });
  await db.organizationMember.deleteMany({ where: { userId: acc.cook_list.id, organizationId: seed.netOrgId } });
  await db.user.update({ where: { id: acc.cook_list.id }, data: { lastActiveOrganizationId: null } });
  s.cook_list = await login("cook_list");

  // ---------- AC5: rank and account owner ----------
  const r1 = await call(s.head_chef.jar, "POST", `/api/staff/${acc.manager.id}/credentials`, { password: "smoke-pass-1" });
  check("AC5", "head chef cannot set a manager's password", r1.status === 403 && r1.json?.code === "staff_target_manager", { status: r1.status, body: r1.json });
  const r2 = await call(s.manager.jar, "POST", `/api/staff/${acc.owner.id}/credentials`, { password: "smoke-pass-1" });
  check("AC5", "manager cannot set the account owner's password", r2.status === 403 && r2.json?.code === "staff_target_account_owner", { status: r2.status, body: r2.json });
  const r3 = await call(s.manager.jar, "PUT", `/api/users/${acc.owner.id}`, { isActive: false });
  check("AC5", "manager cannot deactivate the account owner", r3.status === 403, { status: r3.status, body: r3.json });
  const r4 = await call(s.head_chef.jar, "POST", `/api/staff/${acc.manager.id}/archive`, {});
  check("AC5", "head chef cannot archive a manager", r4.status === 403, { status: r4.status, body: r4.json });
  const r5 = await call(s.observer.jar, "GET", `/api/staff/${acc.cook_list.id}/qr-pin`);
  check("AC5", "observer cannot read an employee's QR PIN", r5.status === 403, { status: r5.status, body: r5.json });
  const r6 = await call(s.manager.jar, "GET", `/api/staff/${acc.cook_list.id}/qr-pin`);
  check("AC5", "manager still reads a cook's PIN state", r6.status === 200, { status: r6.status });
  const r7 = await call(s.head_chef.jar, "GET", `/api/staff/${acc.cook_list.id}/personal-qr`);
  check("AC5", "head chef still manages a cook's personal QR", r7.status === 200, { status: r7.status });

  // ---------- AC6: join QR ----------
  const tok = await call(s.owner.jar, "POST", "/api/staff/join-token", {});
  const joinGet = await call(s.owner.jar, "GET", `/api/join/${tok.json?.token}`);
  const cats = (joinGet.json?.positions || []).map((p) => p.categoryKey);
  check("AC6", "join form lists no management positions without a suggestion", tok.status === 200 && cats.length > 0 && !cats.includes("management"), { status: joinGet.status, positions: joinGet.json?.positions });
  const mgrPos = await db.jobPosition.findFirst({ where: { organizationId: seed.orgId, categoryKey: "management" }, select: { id: true } });
  const claim = await fetch(`${BASE}/api/join/${tok.json?.token}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ fullName: "Самозванец", phone: `+7999${String(Date.now()).slice(-7)}`, jobPositionId: mgrPos.id, password: "smoke-pass-12" }),
  });
  check("AC6", "join with an unsuggested management position is refused", claim.status === 400, { status: claim.status, body: await claim.json().catch(() => null) });
  const tok2 = await call(s.head_chef.jar, "POST", "/api/staff/join-token", { suggestedJobPositionId: mgrPos.id });
  const claim2 = await fetch(`${BASE}/api/join/${tok2.json?.token}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ fullName: "Новый шеф", phone: `+7998${String(Date.now()).slice(-7)}`, jobPositionId: mgrPos.id, password: "smoke-pass-12" }),
  });
  const claim2Body = await claim2.json().catch(() => null);
  const joined = claim2Body?.userId ? await db.user.findUnique({ where: { id: claim2Body.userId }, select: { role: true } }) : null;
  check("AC6", "head chef's link to a management position gives head_chef, not manager", claim2.status === 200 && joined?.role === "head_chef", { status: claim2.status, role: joined?.role });

  // ---------- AC7: control group read-only ----------
  const hygieneDoc = seed.docs.hygiene;
  for (const key of ["control_manager", "control_group"]) {
    const c1 = await call(s[key].jar, "POST", "/api/journal-documents", { templateCode: "hygiene", title: "smoke" });
    check("AC7", `${key}: cannot create a journal document`, c1.status === 403 && c1.json?.code === "control_group_read_only", { status: c1.status, body: c1.json });
    const c2 = await call(s[key].jar, "PATCH", `/api/journal-documents/${hygieneDoc}/entries`, { entries: [] });
    check("AC7", `${key}: cannot write journal entries`, c2.status === 403 && c2.json?.code === "control_group_read_only", { status: c2.status, body: c2.json });
    const c3 = await call(s[key].jar, "GET", `/api/journal-documents/${hygieneDoc}`);
    check("AC7", `${key}: still reads a journal document`, c3.status !== 403 && c3.status !== 401, { status: c3.status });
    const c4 = await call(s[key].jar, "POST", "/api/journal-task-claims/assign", { journalCode: "hygiene", scopeKey: "x", scopeLabel: "x", dateKey: today, userId: acc.cook_auto.id });
    check("AC7", `${key}: task assignment is not blocked by the guard`, c4.json?.code !== "control_group_read_only", { status: c4.status, body: c4.json });
  }
  const t1 = await call(s.control_manager.jar, "GET", "/api/settings/external-token");
  check("AC10", "control group (manager role) cannot read the external API token", t1.status === 403, { status: t1.status, body: t1.json });

  // ---------- AC8: tasks only to active, non-read-only people ----------
  const a1 = await call(s.owner.jar, "POST", "/api/journal-task-claims/assign", { journalCode: "hygiene", scopeKey: "smoke", scopeLabel: "smoke", dateKey: today, userId: acc.observer.id });
  check("AC8", "a task cannot be assigned to an observer", a1.status === 409 && a1.json?.code === "TARGET_OBSERVER", { status: a1.status, body: a1.json });
  const a2 = await call(s.owner.jar, "POST", "/api/journal-task-claims/assign", { journalCode: "hygiene", scopeKey: "smoke", scopeLabel: "smoke", dateKey: today, userId: acc.inactive.id });
  check("AC8", "a task cannot be assigned to a deactivated person", a2.status === 409 && a2.json?.code === "TARGET_INACTIVE", { status: a2.status, body: a2.json });

  // ---------- AC9: journal ACL ----------
  const n1 = await call(s.cook_list.jar, "GET", "/journals/ccp_monitoring/new");
  check("AC9", "cook without the journal cannot open its new-entry form", isForbiddenPage(n1), { status: n1.status });
  const n2 = await call(s.owner.jar, "GET", "/journals/ccp_monitoring/new");
  check("AC9", "owner still opens the new-entry form", n2.status === 200 && !isForbiddenPage(n2), { status: n2.status });
  const n3 = await call(s.observer.jar, "GET", "/journals/ccp_monitoring/new");
  check("AC9", "observer (read-only) cannot open the new-entry form", isForbiddenPage(n3), { status: n3.status });
  const tr1 = await call(s.cook_list.jar, "GET", "/api/journals/traceability?batchKey=SMOKE-BATCH-1");
  const tr2 = await call(s.owner.jar, "GET", "/api/journals/traceability?batchKey=SMOKE-BATCH-1");
  check("AC9", "batch history hides entries of journals the cook cannot read", tr1.json?.count === 0 && tr2.json?.count === 1, { cook: tr1.json?.count, owner: tr2.json?.count });
  const sr = await call(s.cook_list.jar, "GET", `/api/search?q=${encodeURIComponent("журнал")}`);
  const cookCodes = new Set(["hygiene", "med_books", "fryer_oil", "checklist"]);
  const leaked = (sr.json?.hits || []).filter((h) => h.kind === "template" || h.kind === "document").filter((h) => ![...cookCodes].some((c) => h.href.includes(`/journals/${c}`)));
  check("AC9", "search lists only journals and documents the cook may read", sr.status === 200 && leaked.length === 0, { status: sr.status, leaked: leaked.map((h) => h.href) });
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const fd = new FormData();
  fd.append("file", new Blob([png], { type: "image/png" }), "a.png");
  fd.append("entryId", entry.id);
  const up = await call(s.cook_list.jar, "POST", "/api/mini/attachments", fd);
  check("AC9", "cook cannot attach a photo to an entry of a journal without write access", up.status === 403, { status: up.status, body: up.json });

  // ---------- AC10: settings ----------
  const del = await call(s.head_chef.jar, "POST", "/api/settings/organization/deletion", { confirmName: "Кафе «Роли»" });
  check("AC10", "head chef cannot schedule the organization's deletion", del.status === 403, { status: del.status, body: del.json });
  const guide = await call(s.net_point_manager.jar, "POST", "/api/settings/journal-guides/hygiene/nodes", { title: "smoke" });
  check("AC10", "point manager cannot edit the company-wide journal guides", guide.status === 403, { status: guide.status, body: guide.json });

  // ---------- Recheck (problems.md): routes the first pass missed ----------
  const d1 = await call(s.head_chef.jar, "DELETE", `/api/staff/${acc.manager.id}`);
  check("AC5", "recheck: head chef cannot hard-delete a manager", d1.status === 403 && d1.json?.code === "staff_target_manager", { status: d1.status, body: d1.json });
  const d2 = await call(s.manager.jar, "DELETE", `/api/staff/${acc.owner.id}`);
  check("AC5", "recheck: manager cannot hard-delete the account owner", d2.status === 403 && d2.json?.code === "staff_target_account_owner", { status: d2.status, body: d2.json });
  const p1 = await call(s.head_chef.jar, "PATCH", `/api/staff/${acc.manager.id}`, { qrPin: "4821" });
  check("AC5", "recheck: head chef cannot set a manager's QR PIN through the card", p1.status === 403 && p1.json?.code === "staff_target_manager", { status: p1.status, body: p1.json });
  const p2 = await call(s.head_chef.jar, "PATCH", `/api/staff/${acc.cook_auto.id}`, { weeklyDaysOff: [6] });
  check("AC5", "recheck: head chef still sets a cook's days off", p2.status === 200, { status: p2.status, body: p2.json });
  const ownerRow = await db.user.findUnique({ where: { id: acc.owner.id }, select: { name: true } });
  const o1 = await call(s.manager.jar, "PUT", `/api/users/${acc.owner.id}`, { role: "head_chef" });
  check("AC5", "recheck: manager cannot demote the account owner to head chef", o1.status === 403 && o1.json?.code === "staff_target_account_owner", { status: o1.status, body: o1.json });
  const o2 = await call(s.manager.jar, "PUT", `/api/users/${acc.owner.id}`, { phone: "+79001112233" });
  check("AC5", "recheck: manager cannot change the account owner's phone (Telegram sign-in)", o2.status === 403, { status: o2.status, body: o2.json });
  const o3 = await call(s.manager.jar, "PUT", `/api/users/${acc.owner.id}`, { name: ownerRow.name });
  check("AC5", "recheck: manager still edits the account owner's card", o3.status === 200, { status: o3.status, body: o3.json });
  await db.staffDismissal.deleteMany({ where: { userId: acc.manager.id } });
  const dismissal = await db.staffDismissal.create({ data: { userId: acc.manager.id, date: new Date() }, select: { id: true } });
  const u1 = await call(s.head_chef.jar, "DELETE", `/api/staff/schedules/dismissals/${dismissal.id}`);
  check("AC5", "recheck: head chef cannot undo a manager's dismissal", u1.status === 403 && u1.json?.code === "staff_target_manager", { status: u1.status, body: u1.json });
  await db.staffDismissal.deleteMany({ where: { userId: acc.manager.id } });
  const building = await db.building.findFirst({ where: { organizationId: seed.orgId }, select: { id: true } });
  if (building) {
    const b1 = await call(s.head_chef.jar, "POST", `/api/staff/${acc.manager.id}/point-assignments`, { buildingId: building.id, mode: "extra", days: 1 });
    check("AC5", "recheck: head chef cannot move a manager to a point", b1.status === 403 && b1.json?.code === "staff_target_manager", { status: b1.status, body: b1.json });
  }
  // Control group keeps its own personal actions.
  const g1 = await call(s.control_manager.jar, "POST", "/api/legal/accept", { consent: true });
  check("AC7", "recheck: control group accepts the new terms (modal can close)", g1.json?.code !== "control_group_read_only" && g1.status < 400, { status: g1.status, body: g1.json });
  const g2 = await call(s.control_manager.jar, "DELETE", "/api/users/me/phone");
  check("AC7", "recheck: control group manages its own phone", g2.json?.code !== "control_group_read_only", { status: g2.status, body: g2.json });
  const g3 = await call(s.control_group.jar, "POST", "/api/acknowledgements", {});
  check("AC7", "recheck: control group can acknowledge documents", g3.json?.code !== "control_group_read_only", { status: g3.status, body: g3.json });
  const g4 = await call(s.control_group.jar, "POST", "/api/kiosk/heartbeat", {});
  check("AC7", "recheck: shared-tablet heartbeat is not blocked for the control group", g4.json?.code !== "control_group_read_only", { status: g4.status, body: g4.json });
  const g5 = await call(s.control_group.jar, "POST", "/api/journal-documents", { templateCode: "hygiene", title: "smoke" });
  check("AC7", "recheck: control group still cannot create documents", g5.status === 403 && g5.json?.code === "control_group_read_only", { status: g5.status });
  // Master cabinet: a cook given cabinet access keeps working there (no redirect loop).
  const dirId = "org-roles-dir-smoke";
  const cafe = await db.organization.findUnique({ where: { id: seed.orgId }, select: { accountId: true, type: true } });
  await db.organization.upsert({
    where: { id: dirId },
    create: { id: dirId, name: "Мастер-кабинет «Роли»", type: cafe.type, kind: "directory", accountId: cafe.accountId },
    update: {},
  });
  await db.organizationMember.upsert({
    where: { userId_organizationId: { userId: acc.cook_list.id, organizationId: dirId } },
    create: { userId: acc.cook_list.id, organizationId: dirId, role: "manager" },
    update: {},
  });
  const cab = await login("cook_list");
  const sw = await call(cab.jar, "POST", "/api/me/active-organization", { organizationId: dirId });
  const cabSession = await sessionOf(cab.jar);
  const master = await call(cab.jar, "GET", "/master");
  check("AC4", "recheck: cook with master-cabinet access works in the cabinet (no redirect loop)", cabSession?.user?.activeOrganizationId === dirId && master.status === 200, { switch: sw.status, active: cabSession?.user?.activeOrganizationId, master: master.status, location: master.location });
  await db.organizationMember.deleteMany({ where: { organizationId: dirId } });
  await db.user.update({ where: { id: acc.cook_list.id }, data: { lastActiveOrganizationId: null } });
  await db.organization.delete({ where: { id: dirId } }).catch(() => {});

  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), base: BASE, results }, null, 1));
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await db.$disconnect();
  process.exit(failed ? 1 : 0);
})().catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(2); });
