import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { CONTROL_GROUP_READ_ONLY_CODE } from "@/lib/control-group-guard";
import {
  evaluateObserverRequest,
  OBSERVER_READ_ONLY_CODE,
  OBSERVER_WRITE_ALLOWLIST,
  readOnlyRefusalFrom,
} from "@/lib/observer-access";
import { withObserverRefusalNotice } from "@/lib/observer-write-notice";

// Этап 3 «Шеф в настройках и лишние кнопки» (AC17, кабинет): кнопка видна
// ровно тогда, когда сервер её примет. Правило меню = guard страницы =
// guard API = условие кнопки.

function read(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

const PARTNER_ACCESS_DENIED_CODE = "partner_access_denied";

test("readOnlyRefusalFrom: only a 403 with one of the given codes", () => {
  const codes = [CONTROL_GROUP_READ_ONLY_CODE, PARTNER_ACCESS_DENIED_CODE];
  assert.equal(readOnlyRefusalFrom(403, { code: CONTROL_GROUP_READ_ONLY_CODE }, codes), true);
  assert.equal(readOnlyRefusalFrom(403, { code: PARTNER_ACCESS_DENIED_CODE }, codes), true);
  assert.equal(readOnlyRefusalFrom(403, { code: OBSERVER_READ_ONLY_CODE }, codes), false, "another code stays silent");
  assert.equal(readOnlyRefusalFrom(403, { error: "Нет прав" }, codes), false);
  assert.equal(readOnlyRefusalFrom(400, { code: CONTROL_GROUP_READ_ONLY_CODE }, codes), false);
  assert.equal(readOnlyRefusalFrom(403, null, codes), false);
  assert.equal(readOnlyRefusalFrom(403, { code: CONTROL_GROUP_READ_ONLY_CODE }, []), false);
});

async function burst(code: string, codes?: readonly string[]): Promise<number> {
  let clock = 1_000;
  let shown = 0;
  const reply = (body: unknown, status: number) => async () => Response.json(body, { status });
  const replies = [
    reply({ error: "x", code }, 403),
    reply({ error: "x", code }, 403),
    reply({ error: "Нет прав" }, 403),
    reply({ ok: true }, 200),
  ];
  const base = (async () => replies.shift()!()) as typeof fetch;
  const wrapped = withObserverRefusalNotice(base, () => { shown += 1; }, () => clock, codes);
  for (let i = 0; i < 4; i += 1) {
    await wrapped("/api/x", { method: "POST" });
    clock += 500;
  }
  await new Promise((resolve) => setImmediate(resolve));
  return shown;
}

test("refusal notice: control group and view partner get one toast per burst; other 403s stay silent", async () => {
  assert.equal(await burst(CONTROL_GROUP_READ_ONLY_CODE, [CONTROL_GROUP_READ_ONLY_CODE]), 1);
  assert.equal(await burst(PARTNER_ACCESS_DENIED_CODE, [PARTNER_ACCESS_DENIED_CODE]), 1);
  // Без `codes` — как раньше: только код наблюдателя.
  assert.equal(await burst(OBSERVER_READ_ONLY_CODE), 1);
  assert.equal(await burst(CONTROL_GROUP_READ_ONLY_CODE), 0);
  assert.equal(await burst(OBSERVER_READ_ONLY_CODE, [CONTROL_GROUP_READ_ONLY_CODE]), 0);
});

test("observer phone (P3-R23): «Телефон» opens and POST /api/users/me/phone passes, other user routes stay closed", () => {
  assert.ok((OBSERVER_WRITE_ALLOWLIST as readonly string[]).includes("/api/users/me"));
  const sections = ["journals"] as const;
  assert.deepEqual(evaluateObserverRequest({ method: "GET", pathname: "/settings/phone", sections }), { action: "allow" });
  assert.deepEqual(evaluateObserverRequest({ method: "POST", pathname: "/api/users/me/phone", sections }), { action: "allow" });
  assert.equal(evaluateObserverRequest({ method: "POST", pathname: "/api/users/u2", sections }).action, "deny");
  assert.equal(evaluateObserverRequest({ method: "POST", pathname: "/api/users/meta", sections }).action, "deny");
});

test("one read-only banner for observer and control group: web shell, mobile shell and /mini", () => {
  const layout = read("src/app/(dashboard)/layout.tsx");
  assert.match(layout, /\{isReadOnlyMember\(session\.user\) \? \(\s*<ObserverBanner kind=\{isObserverMember\(session\.user\) \? "observer" : "control_group"\} \/>/);
  assert.match(layout, /<ObserverBanner kind=\{isObserverMember\(session\.user\) \? "observer" : "control_group"\} variant="mini" \/>/);
  const mini = read("src/app/mini/layout.tsx");
  assert.match(mini, /session\?\.user && isReadOnlyMember\(session\.user\) \? \(\s*<ObserverBanner kind=\{isObserverMember\(session\.user\) \? "observer" : "control_group"\} variant="mini" \/>/);

  const banner = read("src/components/layout/observer-banner.tsx");
  assert.match(banner, /t\("controlGroupText"\)/);
  assert.match(banner, /<ObserverWriteNotice message=\{t\("controlGroupToast"\)\} codes=\{\[CONTROL_GROUP_READ_ONLY_CODE\]\} \/>/);
  assert.match(banner, /<ObserverWriteNotice message=\{t\("readOnlyToast"\)\} \/>/);

  // Партнёр «на просмотр» — свой баннер и тот же тост на отказ proxy (P3-R24).
  const partner = read("src/components/dashboard/partner-access-banner.tsx");
  assert.match(partner, /<ObserverWriteNotice message=\{t\("viewTitle"\)\} codes=\{\[PARTNER_ACCESS_DENIED_CODE\]\} \/>/);
  assert.match(partner, /const PARTNER_ACCESS_DENIED_CODE = "partner_access_denied";/);
  assert.match(read("src/proxy.ts"), /code: "partner_access_denied"/);
});

test("header: settings gear, plan and points follow the organization rules, not the role", () => {
  const header = read("src/components/layout/header.tsx");
  assert.doesNotMatch(header, /hasFullWorkspaceAccess/);
  assert.equal(header.match(/showSettings=\{orgAdmin\}/g)?.length, 2);
  assert.match(header, /orgAdmin=\{orgAdmin\}/);
  assert.match(read("src/components/layout/profile-sheet.tsx"), /showSettings=\{orgAdmin\}/);

  const layout = read("src/app/(dashboard)/layout.tsx");
  assert.match(layout, /const canCreatePoint = canAdministerOrganization\(session\.user\) && !isPointScoped\(session\.user\);/);
  // Тариф — «Администратор» без партнёра, как и API оплаты (P3-R18).
  assert.match(layout, /const canManagePlan = canAdministerOrganizationDirectly\(session\.user\) && !isPointScoped\(session\.user\);/);
  assert.match(layout, /createHref: canCreatePoint \? "\/settings\/buildings\/new" : null/);
  assert.match(layout, /manageHref: canManageWorkspace\(session\.user\) \? "\/settings\/buildings" : null/);
  assert.match(layout, /canOpenPoints: hasFullWorkspaceAccess\(session\.user\)/);

  // «+ Добавить точку» — только по createHref, «Управление» — по manageHref (P3-R12).
  const switcher = read("src/components/layout/current-point-switcher.tsx");
  assert.doesNotMatch(switcher, /NEW_POINT_HREF/);
  assert.equal(switcher.match(/\{createHref \? \(/g)?.length, 2);
  assert.match(switcher, /listBuildings\.length > 0 && manageHref \? \(/);
  assert.match(switcher, /options\.length > 0 && manageHref \? \(/);

  const mini = read("src/app/mini/me/page.tsx");
  assert.match(mini, /const orgAdmin = session\?\.user \? canAdministerOrganization\(session\.user\) : false;/);
  assert.match(mini, /canAdministerOrganizationDirectly\(session\.user\) && !isPointScoped\(session\.user\)/);
  const miniClient = read("src/app/mini/me/me-client.tsx");
  assert.match(miniClient, /const canEditBranding = orgAdmin;/);
  assert.match(miniClient, /appPlatform \|\| !canManagePlan \? null : \(/);
});

test("deletion cancel: web banner, Mini App and API — the organization's own administrator (P3-R17)", () => {
  assert.match(read("src/app/(dashboard)/layout.tsx"), /<DeletionBanner dueAt=\{deletionDue\} canCancel=\{canAdministerOrganizationDirectly\(session\.user\)\} \/>/);
  assert.match(read("src/app/mini/_components/mini-shell-data.ts"), /canCancelDeletion: session\?\.user\s*\? canAdministerOrganizationDirectly\(session\.user\)\s*: false/);
});

test("«Добавить запись» and cell editing need journal write access", () => {
  const doc = read("src/app/(dashboard)/journals/[code]/documents/[docId]/page.tsx");
  assert.match(doc, /const canWriteEntries =\s*!readOnlyViewer && \(await canWriteJournal\(aclActorFromSession\(session\), document\.template\.code\)\);/);
  assert.match(doc, /\n\s*canWriteEntries,\n/);
  assert.equal(doc.match(/canManagePastSignatures=\{canManageWorkspace\(session\.user\)\}/g)?.length, 2);

  const ctx = read("src/components/journals/journal-header-edit.tsx");
  assert.match(ctx, /export function useCanWriteJournalDocument\(\): boolean \{\s*const ctx = useContext\(JournalHeaderEditContext\);\s*if \(!ctx\) return true;\s*return ctx\.canWriteEntries !== false;/);
  assert.match(read("src/components/journals/journal-add-row.tsx"), /const canWrite = useCanWriteJournalDocument\(\);\s*if \(!canWrite\) return null;/);

  // Каждый клиент документа (кроме скан-журнала, у него своей записи нет) читает право записи.
  const dir = "src/components/journals";
  const clients = readdirSync(path.join(process.cwd(), dir)).filter(
    (name) => name.endsWith("-document-client.tsx") && name !== "scan-journal-document-client.tsx",
  );
  assert.ok(clients.length >= 36, `document clients: ${clients.length}`);
  for (const name of clients) {
    const src = read(`${dir}/${name}`);
    assert.match(src, /import \{[^}]*\buseCanWriteJournalDocument\b[^}]*\} from "@\/components\/journals\/journal-header-edit";/, name);
    assert.match(src, /const canWrite = useCanWriteJournalDocument\(\);/, name);
  }

  // Старые журналы-записи: «Новая запись» — только с правом записи.
  const journal = read("src/app/(dashboard)/journals/[code]/page.tsx");
  assert.match(journal, /createHref:\s*canAdministerOrganization\(session\.user\) && !isPointScoped\(session\.user\) \? "\/settings\/buildings\/new" : null/);
  assert.match(journal, /canManagePoints=\{canManageWorkspace\(session\.user\)\}/);

  // Подписи прошлых дней (сервер) — то же правило, что у кнопки.
  assert.match(read("src/app/api/journal-documents/[id]/route.ts"), /canManageWorkspace\(session\.user\)/);
});

test("Mercury «Принять» and «Погасить»: button and server on canManageWorkspace", () => {
  const page = read("src/app/(dashboard)/mercury/page.tsx");
  assert.match(page, /const canProcess = canManageWorkspace\(session\.user\);/);
  assert.match(page, /integration\?\.autoProcessMode !== "off" && canProcess;/);
  assert.match(page, /canProcess=\{canProcess\}/);
  assert.match(read("src/app/(dashboard)/mercury/incoming-vsd-client.tsx"), /canProcess && \["new", "acknowledged", "process_failed"\]\.includes\(doc\.localStatus\)/);
  for (const route of ["process", "withdraw"]) {
    const src = read(`src/app/api/mercury/documents/[id]/${route}/route.ts`);
    assert.match(src, /if \(!canManageWorkspace\(session\.user\)\) \{/, route);
    assert.doesNotMatch(src, /isControlGroupMember/, route);
  }
});

test("ideas: proposing and voting need canManageWorkspace; others see the count only (P3-R25)", () => {
  const route = read("src/app/api/ideas/route.ts");
  assert.match(route, /canPost: canManageWorkspace\(session\.user\)/);
  assert.match(route, /if \(!canManageWorkspace\(session\.user\)\) \{\s*return NextResponse\.json\(\{ error: "[^"]+" \}, \{ status: 403 \}\);/);
  const client = read("src/app/(dashboard)/ideas/ideas-client.tsx");
  assert.match(client, /\{canPost \? \(\s*<button\s+type="button"\s+onClick=\{\(\) => void vote\(idea\)\}/);
});

test("vote route refuses a person who does not manage the workspace before touching the idea", async () => {
  const ts = await import("typescript");
  const vm = await import("node:vm");
  const roleAccess = await import("@/lib/role-access");
  const source = ts.transpileModule(read("src/app/api/ideas/[id]/vote/route.ts"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  let user: Record<string, unknown> = {};
  let lookups = 0;
  const mocks: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/auth-helpers": { requireAuth: async () => ({ user }) },
    "@/lib/db": { db: { idea: { findUnique: async () => { lookups += 1; return null; } } } },
    "@/lib/role-access": roleAccess,
  };
  const mod = { exports: {} };
  vm.runInNewContext(source, {
    exports: mod.exports,
    module: mod,
    require: (id: string) => {
      if (!(id in mocks)) throw Error("Unmocked import: " + id);
      return mocks[id];
    },
  });
  const POST = (mod.exports as { POST: (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response> }).POST;
  const vote = () => POST(new Request("https://fixture.invalid/api/ideas/i1/vote", { method: "POST" }), { params: Promise.resolve({ id: "i1" }) });

  user = { id: "u1", role: "cook", isRoot: false };
  assert.equal((await vote()).status, 403);
  user = { id: "u2", role: "manager", isRoot: false, permissionPreset: "control_group" };
  assert.equal((await vote()).status, 403);
  user = { id: "u3", role: "owner", isRoot: false, permissionPreset: "observer" };
  assert.equal((await vote()).status, 403);
  assert.equal(lookups, 0, "refused before the idea is read");
  user = { id: "u4", role: "manager", isRoot: false };
  assert.equal((await vote()).status, 404, "a manager reaches the idea lookup");
  assert.equal(lookups, 1);
});

test("tablet setup, AI period report, dashboard actions and the organization export follow the server rule", () => {
  assert.match(read("src/app/mini/tablet-setup/page.tsx"), /const canMakeTablet = canManageWorkspace\(session\.user\);/);
  assert.match(read("src/app/api/kiosk/enroll/route.ts"), /if \(!canManageWorkspace\(auth\.session\.user\)\) \{/);

  // ИИ-отчёт: наблюдатель и партнёр «на просмотр» — нет, контроль-группа — да (P3-R25).
  assert.match(
    read("src/app/(dashboard)/reports/page.tsx"),
    /\{!isObserverMember\(session\.user\) && session\.user\.partnerAccess\?\.level !== "view" \? \(\s*<AiPeriodReportCard \/>/,
  );
  assert.match(read("src/app/api/ai/period-report/route.ts"), /if \(!hasFullWorkspaceAccess\(session\.user\) \|\| isObserverMember\(session\.user\)\) \{/);

  assert.match(read("src/app/api/dashboard/close-day/route.ts"), /if \(!canManageWorkspace\(session\.user\)\) \{/);
  assert.equal(read("src/app/api/dashboard/catch-up/route.ts").match(/if \(!canManageWorkspace\(session\.user\)\) \{/g)?.length, 2);
  assert.match(read("src/app/(dashboard)/dashboard/catch-up/page.tsx"), /if \(!canManageWorkspace\(session\.user\)\) forbidden\(\);/);
  assert.match(read("src/app/api/settings/journals/route.ts"), /export async function PATCH[\s\S]{0,400}if \(!canManageWorkspace\(session\.user\)\) \{/);
  assert.match(read("src/app/api/settings/organization/export/route.ts"), /if \(!canAdministerOrganization\(auth\.session\.user\)\) \{/);
});

test("bell: a link to a page the person cannot open is not shown, the notification text stays", () => {
  const bell = read("src/components/layout/notifications-bell.tsx");
  assert.match(bell, /const \{ deniedHrefs \} = useAppNav\(\);/);
  assert.match(bell, /href && !isNavHrefDenied\(href, deniedHrefs\) \? href : undefined/);
  assert.match(bell, /const rowHref = openableHref\(row\.linkHref\);/);
  assert.match(bell, /\{rowHref && row\.linkLabel && \(/);
  assert.match(bell, /const href = openableHref\(item\.href \?\? row\.linkHref\);/);
});
