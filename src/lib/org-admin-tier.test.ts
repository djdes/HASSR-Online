import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { canAdministerOrganization, canAdministerOrganizationDirectly } from "@/lib/role-access";

/*
 * Этап 3 (AC16, AC17): настройки всей организации — уровень «Администратора»
 * (`canAdministerOrganization`), деньги, тариф, удаление и партнёрский
 * кабинет — «Администратор» без партнёра (`canAdministerOrganizationDirectly`).
 * Шеф (пресет head_chef, в том числе сотрудник сети с ролью owner) ведёт
 * кухню, но настроек организации не меняет; наблюдатель только смотрит.
 */

function read(file: string): string {
  return readFileSync(path.join(process.cwd(), file), "utf8");
}

/** Тело обработчика `export async function METHOD` до следующего обработчика. */
function handler(source: string, method: string): string {
  const start = source.indexOf(`export async function ${method}`);
  assert.ok(start >= 0, `нет обработчика ${method}`);
  const next = source.indexOf("export async function", start + 1);
  return source.slice(start, next < 0 ? undefined : next);
}

const OLD_ADMISSION = [
  /hasFullWorkspaceAccess\(/,
  /hasCapability\([^)]*"admin\.full"\)/,
  /isManagerRole\(/,
  /isManagementRole\(/,
  /canGrantManagerRole\(/,
];

const ACTORS = {
  admin: { role: "owner", isRoot: false },
  adminByPreset: { role: "cook", permissionPreset: "admin", isRoot: false },
  headChef: { role: "head_chef", isRoot: false },
  networkHeadChef: { role: "owner", permissionPreset: "head_chef", isRoot: false },
  observer: { role: "owner", permissionPreset: "observer", isRoot: false },
  controlGroup: { role: "owner", permissionPreset: "control_group", isRoot: false },
  partnerEdit: { role: "owner", isRoot: false, partnerAccess: { level: "edit" } },
  partnerView: { role: "owner", isRoot: false, partnerAccess: { level: "view" } },
  root: { role: "owner", isRoot: true },
} as const;

test("удаление организации: только «Администратор» без партнёра, ROOT запросом не удаляет", () => {
  const expected: Record<keyof typeof ACTORS, { admin: boolean; direct: boolean }> = {
    admin: { admin: true, direct: true },
    adminByPreset: { admin: true, direct: true },
    headChef: { admin: false, direct: false },
    networkHeadChef: { admin: false, direct: false },
    observer: { admin: false, direct: false },
    controlGroup: { admin: false, direct: false },
    partnerEdit: { admin: true, direct: false },
    partnerView: { admin: false, direct: false },
    root: { admin: true, direct: true },
  };
  for (const [label, actor] of Object.entries(ACTORS) as [keyof typeof ACTORS, (typeof ACTORS)[keyof typeof ACTORS]][]) {
    assert.equal(canAdministerOrganization(actor as never), expected[label].admin, `${label}: Администратор`);
    assert.equal(canAdministerOrganizationDirectly(actor as never), expected[label].direct, `${label}: без партнёра`);
  }

  const route = read("src/app/api/settings/organization/deletion/route.ts");
  assert.match(
    handler(route, "POST"),
    /if \(!canAdministerOrganizationDirectly\(session\.user\) \|\| session\.user\.isRoot\) \{/,
  );
  assert.match(handler(route, "DELETE"), /if \(!canAdministerOrganizationDirectly\(session\.user\)\) \{/);
  // Текст ошибки разбирает адаптер ошибок страницы — прежний.
  assert.equal((route.match(/"Доступно руководителям"/g) ?? []).length, 2);
  for (const pattern of OLD_ADMISSION) assert.doesNotMatch(route, pattern);
});

const ADMIN_TIER = [
  "src/app/api/audit/route.ts",
  "src/app/api/integrations/mercury/route.ts",
  "src/app/api/integrations/tasksflow/route.ts",
  "src/app/api/integrations/tasksflow/health/route.ts",
  "src/app/api/integrations/tasksflow/audit/route.ts",
  "src/app/api/profile/complete/route.ts",
  "src/app/api/settings/accountant-email/route.ts",
  "src/app/api/settings/audit/export/route.ts",
  "src/app/api/settings/badge/route.ts",
  "src/app/api/settings/buildings/[id]/brand/route.ts",
  "src/app/api/settings/buildings/[id]/brand/[kind]/route.ts",
  "src/app/api/settings/calendar-token/route.ts",
  "src/app/api/settings/experimental/route.ts",
  "src/app/api/settings/export-journals/route.ts",
  "src/app/api/settings/external-token/route.ts",
  "src/app/api/settings/master-cabinet/route.ts",
  "src/app/api/settings/master-cabinet/objects/route.ts",
  "src/app/api/settings/master-cabinets/route.ts",
  "src/app/api/settings/master-cabinets/access/route.ts",
  "src/app/api/settings/onboarding-template/route.ts",
  "src/app/api/settings/onboarding/checklists/route.ts",
  "src/app/api/settings/organization/route.ts",
  "src/app/api/settings/organization/brand-objects/route.ts",
  "src/app/api/settings/organization/legal-profile/route.ts",
  "src/app/api/settings/organization/logo/route.ts",
  "src/app/api/settings/organization/qr-icon/route.ts",
  "src/app/api/settings/role-presets/route.ts",
  "src/app/api/settings/role-presets/observer-sections/route.ts",
  "src/app/api/settings/webhooks/route.ts",
  "src/app/api/settings/webhooks/subscriptions/route.ts",
  "src/app/api/settings/webhooks/subscriptions/[id]/route.ts",
  "src/app/api/settings/webhooks/test/route.ts",
  "src/app/api/settings/yandex-backup/route.ts",
  "src/app/api/settings/yandex-backup/run/route.ts",
  "src/lib/journal-versions-guard.server.ts",
  "src/lib/mercury/settings-guard.ts",
  "src/lib/balance/overview.ts",
];

test("настройки всей организации пускают «Администратора», а не всё руководство", () => {
  for (const file of ADMIN_TIER) {
    const source = read(file);
    assert.match(source, /canAdministerOrganization\(/, file);
    for (const pattern of OLD_ADMISSION) assert.doesNotMatch(source, pattern, `${file}: ${pattern}`);
  }
});

const DIRECT_TIER = [
  "src/app/api/balance/topup/route.ts",
  "src/lib/balance/account-transfer-access.server.ts",
  "src/app/api/client-orders/[id]/cancel/route.ts",
  "src/app/api/closing-documents/[orderId]/pdf/route.ts",
  "src/app/api/closing-documents/[orderId]/refresh-buyer/route.ts",
  "src/app/api/equipment/vip-order/route.ts",
  "src/app/api/payments/create/route.ts",
  "src/app/api/payments/invoice/route.ts",
  "src/app/api/payments/invoice/[id]/pdf/route.ts",
  "src/app/api/payments/invoice/[id]/send/route.ts",
  "src/app/api/payments/robokassa/create/route.ts",
  "src/app/api/promo/check/route.ts",
  "src/app/api/services/request/route.ts",
  "src/app/api/settings/auto-renew/route.ts",
  "src/app/api/settings/organization/deletion/route.ts",
  "src/app/api/settings/partner/route.ts",
  "src/app/api/settings/recurring/route.ts",
  "src/app/api/settings/subscription/account-pay/route.ts",
  "src/app/api/settings/subscription/cancel/route.ts",
  "src/app/api/settings/subscription/gift/route.ts",
  "src/app/api/settings/subscription/resume/route.ts",
  "src/app/api/settings/subscription/schedule/route.ts",
  "src/app/api/settings/subscription/transition/route.ts",
  "src/app/api/settings/subscription/upgrade/route.ts",
  "src/lib/partners/api.ts",
];

test("деньги, тариф и партнёрский кабинет — «Администратор» без партнёра", () => {
  for (const file of DIRECT_TIER) {
    const source = read(file);
    assert.match(source, /canAdministerOrganizationDirectly\(/, file);
    for (const pattern of OLD_ADMISSION) assert.doesNotMatch(source, pattern, `${file}: ${pattern}`);
  }
  const cancel = read("src/app/api/client-orders/[id]/cancel/route.ts");
  assert.match(cancel, /if \(!canAdministerOrganizationDirectly\(session\.user\) \|\| isImpersonating\(session\)\) \{/);
});

test("смешанные ручки: читает руководство, меняет «Администратор»", () => {
  const buildings = read("src/app/api/settings/buildings/route.ts");
  assert.match(handler(buildings, "GET"), /hasFullWorkspaceAccess\(auth\.session\.user\)/);
  assert.match(handler(buildings, "POST"), /if \(!canAdministerOrganization\(auth\.session\.user\)\)/);
  assert.match(handler(buildings, "POST"), /isPointScoped\(/);
  assert.match(handler(buildings, "PATCH"), /if \(!canAdministerOrganization\(auth\.session\.user\)\)/);

  const building = read("src/app/api/settings/buildings/[id]/route.ts");
  assert.match(handler(building, "PATCH"), /hasFullWorkspaceAccess\(auth\.session\.user\)/);
  assert.match(handler(building, "DELETE"), /if \(!canAdministerOrganization\(auth\.session\.user\)\)/);

  const scope = read("src/app/api/manager-scope/route.ts");
  assert.match(handler(scope, "GET"), /hasFullWorkspaceAccess\(/);
  assert.doesNotMatch(handler(scope, "GET"), /canAdministerOrganization/);
  for (const method of ["POST", "DELETE"]) {
    assert.match(handler(scope, method), /if \(!canAdministerOrganization\(session\.user\)\)/, method);
  }
});

test("ключи API: свой ключ — руководство, чужие ключи и общий токен — «Администратор»", () => {
  const list = read("src/app/api/settings/api-keys/route.ts");
  assert.match(handler(list, "GET"), /listOrgApiKeys\(guard\.orgId, guard\.user\.id, \{ manager: guard\.admin \}\)/);
  assert.match(handler(list, "POST"), /manager: guard\.manager/);
  const revoke = read("src/app/api/settings/api-keys/[id]/route.ts");
  assert.match(revoke, /revokeApiKey\(\{[^}]*manager: guard\.admin \}\)/);
  const staffAccess = read("src/app/api/settings/api-keys/staff-access/route.ts");
  assert.match(staffAccess, /if \(!guard\.admin\) return NextResponse\.json\(/);

  const page = read("src/app/(dashboard)/settings/api/page.tsx");
  assert.match(page, /const admin = guard\.ok \? guard\.admin : canAdministerOrganization\(session\.user\);/);
  assert.match(page, /externalApiToken: admin/);
  assert.match(page, /listOrgApiKeys\(orgId, session\.user\.id, \{ manager: admin \}\)/);
  assert.match(page, /\{guard\.ok && guard\.admin \? <StaffAiKeysToggle/);
  assert.match(page, /ownKeysOnly=\{!admin\}/);
  // Подсказки сотрудника — линейному сотруднику; «Отозвать» — тому, чей отзыв
  // примет сервер (наблюдателю и контроль-группе — нет, AC17).
  assert.match(page, /staffHints=\{!manager\}/);
  assert.match(page, /canRevoke=\{guard\.ok && !guard\.readOnly\}/);
});

test("учётные системы: подключает «Администратор», ЭДО и импорт ведёт руководство", () => {
  const guard = read("src/lib/supply/guard.server.ts");
  const settings = guard.slice(guard.indexOf("export async function guardSupplySettings"));
  assert.match(settings, /if \(!canAdministerOrganization\(session\.user\)\)/);
  for (const file of [
    "src/app/api/settings/supply/[provider]/route.ts",
    "src/app/api/settings/supply/[provider]/stores/route.ts",
    "src/app/api/settings/supply/[provider]/staff/route.ts",
    "src/app/api/settings/hr1c/route.ts",
    "src/app/api/settings/hr1c/departments/route.ts",
    "src/app/api/settings/hr1c/run/route.ts",
  ]) {
    const source = read(file);
    assert.match(source, /await guardSupplySettings\(\)/, file);
    assert.doesNotMatch(source, /await guardSupply\(\)/, file);
    assert.doesNotMatch(source, /canManageWorkspace\(/, file);
  }
  for (const file of [
    "src/app/api/edo/sync/route.ts",
    "src/app/api/edo/upload/route.ts",
    "src/app/api/imports/route.ts",
    "src/app/api/imports/match/route.ts",
  ]) {
    assert.match(read(file), /await guardSupply\(\)/, file);
  }
});

test("TasksFlow: сотрудники и связи — уровень «Администратора», задачи и иерархия — руководство", () => {
  const auth = read("src/lib/tasksflow-auth.ts");
  assert.match(auth, /tier: "workspace" \| "admin" = "workspace"/);
  assert.match(auth, /tier === "admin"\s*\? canAdministerOrganization\(session\.user\)/);
  for (const file of ["sync-users", "links"]) {
    assert.match(
      read(`src/app/api/integrations/tasksflow/${file}/route.ts`),
      /resolveOrgFromTasksflowBearerOrSession\(request, "admin"\)/,
      file,
    );
  }
  for (const file of ["sync-tasks", "sync-hierarchy"]) {
    const source = read(`src/app/api/integrations/tasksflow/${file}/route.ts`);
    assert.match(source, /resolveOrgFromTasksflowBearerOrSession\(request\)/, file);
  }
});

test("объекты: добавляет и удаляет «Администратор» не точки, шеф видит и правит без лишних кнопок", () => {
  const page = read("src/app/(dashboard)/settings/buildings/page.tsx");
  assert.match(page, /const readOnly = !canManageWorkspace\(session\.user\);/);
  assert.match(page, /const canCreate = canAdministerOrganization\(session\.user\) && !pointManager;/);
  assert.match(page, /\{readOnly \|\| !canCreate \? null : \(/);
  assert.match(page, /canCreate=\{canCreate\}/);

  const client = read("src/app/(dashboard)/settings/buildings/buildings-client.tsx");
  assert.match(client, /onDelete=\{canCreate \? \(\) => deleteBuilding\(b\.id, b\.name\) : null\}/);
  assert.match(client, /\{readOnly \|\| !canCreate \? null : \(/);
  assert.doesNotMatch(client, /pointManager/);

  const create = read("src/app/(dashboard)/settings/buildings/new/page.tsx");
  assert.match(
    create,
    /if \(!canAdministerOrganization\(session\.user\) \|\| isPointScoped\(session\.user\)\) redirect\("\/settings\/buildings"\);/,
  );

  const card = read("src/app/(dashboard)/settings/buildings/[id]/page.tsx");
  assert.match(card, /const canBrand = canAdministerOrganization\(session\.user\) && !isPointScoped\(session\.user\);/);
  assert.match(card, /const readOnly = !canManageWorkspace\(session\.user\);/);
  assert.match(card, /\{readOnly \|\| !canAdministerOrganization\(session\.user\) \|\| isPointScoped\(session\.user\) \? null : \(/);
  assert.match(card, /staffTargetPermissions\(session\.user, /);
});
