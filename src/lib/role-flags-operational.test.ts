import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { decidePresetChange } from "@/lib/staff-preset-change";

/**
 * Кнопки рабочих разделов (этап 3, AC16/AC17): правило кнопки = guard API.
 *   • должности, цеха, продукты, приказы, наборы журналов и шаблоны колонок —
 *     `canManageWorkspace` (руководство, которое меняет кабинет; наблюдатель,
 *     контроль-группа и партнёр «на просмотр» видят без кнопок);
 *   • чек-листы, мониторинг, база знаний, ППК, расписание своих журналов,
 *     скрытие посещений и «Роль» — `canAdministerOrganization`
 *     (заведующему ничего не меняется, партнёр «на просмотр» кнопок не видит).
 */

const read = (path: string) => readFileSync(path, "utf8");
const OLD_ROLE_ONLY = /isManagementRole\(session\.user\.role\)/;
const OLD_ADMIN_FULL = /hasCapability\([^)]*"admin\.full"\)/;

const WORKSPACE_FLAGS: [string, RegExp][] = [
  ["src/app/(dashboard)/settings/positions/page.tsx", /const canManage = canManageWorkspace\(session\.user\);/],
  ["src/app/(dashboard)/settings/areas/page.tsx", /const canManage = canManageWorkspace\(session\.user\);\n\s*const canDelete = canManage;/],
  // Пункты меню продуктов и приказов — `hasFullWorkspaceAccess` (страница открыта всем), правка —
  // то же `canManageWorkspace`, записанное раскрыто, чтобы guard страницы совпал с меню.
  [
    "src/app/(dashboard)/settings/products/page.tsx",
    /const canManage = hasFullWorkspaceAccess\(session\.user\) && !isReadOnlyViewer\(session\.user\);/,
  ],
  [
    "src/app/(dashboard)/orders/page.tsx",
    /const canManage = hasFullWorkspaceAccess\(session\.user\) && !isReadOnlyViewer\(session\.user\);/,
  ],
  ["src/app/(dashboard)/orders/[code]/page.tsx", /const canManage = canManageWorkspace\(session\.user\);/],
  ["src/components/journals/journal-set-page.tsx", /const canManage = canManageWorkspace\(session\.user\);/],
];

const WORKSPACE_ROUTES: [string, number][] = [
  ["src/app/api/positions/route.ts", 1],
  ["src/app/api/positions/[id]/route.ts", 2],
  ["src/app/api/positions/order/route.ts", 1],
  ["src/app/api/products/route.ts", 3],
  ["src/app/api/products/import/route.ts", 1],
  ["src/app/api/directory/trash/route.ts", 1],
  ["src/app/api/orders/route.ts", 1],
  ["src/app/api/settings/journals/sets/route.ts", 1],
  ["src/app/api/settings/journal-column-templates/route.ts", 1],
  ["src/app/api/settings/journal-column-templates/[id]/route.ts", 1],
  ["src/app/api/settings/journal-column-templates/import/route.ts", 1],
  ["src/app/api/settings/journal-columns/[code]/route.ts", 1],
];

test("рабочие разделы: флаг страницы — `canManageWorkspace`", () => {
  for (const [file, pattern] of WORKSPACE_FLAGS) {
    const source = read(file);
    assert.match(source, pattern, file);
    assert.doesNotMatch(source, OLD_ROLE_ONLY, file);
  }
});

test("их запросы — та же проверка `canManageWorkspace`", () => {
  for (const [file, count] of WORKSPACE_ROUTES) {
    const source = read(file);
    assert.equal(source.match(/canManageWorkspace\((auth\.)?session\.user\)/g)?.length, count, file);
    assert.doesNotMatch(source, OLD_ROLE_ONLY, file);
  }
  // Приказы компании руководителю точки по-прежнему закрыты.
  assert.match(read("src/app/api/orders/route.ts"), /if \(isPointScoped\(auth\.session\.user\)\)/);
});

const ADMIN_FLAGS: [string, RegExp][] = [
  ["src/app/(dashboard)/checklists/templates/page.tsx", /canAssign=\{canAdministerOrganization\(session\.user\)\}/],
  ["src/app/(dashboard)/checklists/results/page.tsx", /const isAdmin = canAdministerOrganization\(session\.user\);/],
  ["src/app/(dashboard)/checklists/inspections/[id]/page.tsx", /isAdmin: canAdministerOrganization\(session\.user\),/],
  ["src/app/api/checklists/inspections/[id]/review/route.ts", /isAdmin: canAdministerOrganization\(auth\.session\.user\),/],
  ["src/lib/checklist-assignments.server.ts", /if \(!isRecipient && !canAdministerOrganization\(input\.user\)\) \{/],
  ["src/app/(dashboard)/monitoring/page.tsx", /const canAssign = canAdministerOrganization\(session\.user\);/],
  ["src/app/(dashboard)/knowledge/page.tsx", /canManage=\{canAdministerOrganization\(session\.user\)\}/],
  ["src/lib/production-control-docs.server.ts", /\? canAdministerOrganization\(user\)\n/],
  ["src/app/api/production-control/revisions/route.ts", /if \(doc\?\.knowledgeBase && !canAdministerOrganization\(auth\.session\.user\)\) \{/],
  ["src/app/(dashboard)/production-control/page.tsx", /const canManage = canAdministerOrganization\(session\.user\);/],
  ["src/app/(dashboard)/production-control/documents/package/page.tsx", /const canManage = canAdministerOrganization\(session\.user\);/],
  ["src/components/production-control/structure/panels/org-info-panel.tsx", /canManage=\{canAdministerOrganization\(session\.user\)\}/],
  ["src/components/production-control/structure/panels/source-panels.tsx", /canManage=\{canAdministerOrganization\(session\.user\)\}/],
  ["src/app/(dashboard)/journals/own/[id]/page.tsx", /canSchedule: canAdministerOrganization\(session\.user\),/],
  ["src/lib/own-journal-schedule.server.ts", /\{ manager: canAdministerOrganization\(input\.session\.user\) \}/],
  ["src/app/(dashboard)/inspection/visits/page.tsx", /canHide=\{canAdministerOrganization\(session\.user\)\}/],
  ["src/lib/inspection-visits.ts", /export function canHideInspectionVisits\(user: CabinetUser\): boolean \{\n\s*return canAdministerOrganization\(user\);/],
  // «Роль»: снять явную «Роль» через роль, окно «Роль» и контроль-группа.
  ["src/app/api/users/[id]/route.ts", /if \(clearsExplicitPreset && !canAdministerOrganization\(session\.user\)\) \{/],
  ["src/app/api/staff/[id]/preset/route.ts", /if \(!canAdministerOrganization\(session\.user\)\) \{\n\s*return NextResponse\.json\(\{ error: "Роль меняет администратор" \}/],
  ["src/lib/staff-preset-change.ts", /if \(!canAdministerOrganization\(actor\)\) \{\n\s*return \{ ok: false, status: 403, code: "NOT_ADMIN"/],
  ["src/app/api/staff/control-group/route.ts", /canManage: canAdministerOrganization\(session\.user\),/],
];

test("записи вне настроек: флаг и проверка сервера — `canAdministerOrganization`", () => {
  for (const [file, pattern] of ADMIN_FLAGS) {
    const source = read(file);
    assert.match(source, pattern, file);
  }
  // Прежней проверки admin.full у кнопок не осталось (своя «Роль» себе — по набору, это не кнопка).
  for (const [file] of ADMIN_FLAGS.filter(([file]) => file !== "src/lib/staff-preset-change.ts")) {
    assert.doesNotMatch(read(file), OLD_ADMIN_FULL, file);
  }
});

test("«Роль»: партнёр «на просмотр» и наблюдатель с набором «Администратор» — отказ", () => {
  const target = { id: "c1", role: "cook", permissionPreset: null, positionCategoryKey: "staff" };
  for (const actor of [
    { id: "p1", role: "owner", permissionPreset: "admin", partnerAccess: { level: "view" } },
    { id: "ob1", role: "owner", permissionPreset: "observer" },
  ]) {
    const decision = decidePresetChange({ actor, target, preset: "head_chef" });
    assert.equal(!decision.ok && decision.code, "NOT_ADMIN");
  }
  const partnerEdit = { id: "p2", role: "owner", permissionPreset: null, partnerAccess: { level: "edit" } };
  assert.equal(decidePresetChange({ actor: partnerEdit, target, preset: "head_chef" }).ok, true);
});
