import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { ALL_CAPABILITIES, listAllPresets } from "./permission-presets";

/**
 * Два уровня настроек (этап 3, AC16 / AC17): страницы и запросы одного уровня
 * закрыты одной функцией — меню = страница = запрос = кнопка.
 *  - настройки всей организации — `canAdministerOrganization` («Администратор»);
 *  - рабочие настройки журналов и задач — `canManageWorkspace` (и заведующей,
 *    но не наблюдателю, контроль-группе и партнёру на просмотр).
 */

const DASHBOARD = join("src", "app", "(dashboard)");

function read(...parts: string[]): string {
  return readFileSync(join(process.cwd(), ...parts), "utf8");
}

function page(route: string): string {
  return read(DASHBOARD, ...route.split("/").filter(Boolean), "page.tsx");
}

function api(route: string): string {
  return read("src", "app", "api", ...route.split("/").filter(Boolean), "route.ts");
}

/** Тело обработчика `export async function NAME` — до следующего экспорта. */
function handler(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}`);
  assert.ok(start >= 0, `нет обработчика ${name}`);
  const next = source.indexOf("export async function", start + 1);
  return source.slice(start, next < 0 ? undefined : next);
}

/** Страницы настроек всей организации — «Администратору». */
const ORG_ADMIN_PAGES = [
  "/settings/organization",
  "/settings/organization/branding",
  "/settings/organization/contacts",
  "/settings/organization/documents",
  "/settings/organization/office",
  "/settings/appearance",
  "/settings/onboarding",
  "/settings/onboarding/advanced",
  "/settings/onboarding-template",
  "/settings/staff-hierarchy",
  "/dashboard/compliance-audit",
  "/settings/master-cabinet",
  "/settings/subscription",
  "/settings/vip-equipment",
  "/settings/orders",
  "/settings/integrations/tasksflow",
  "/settings/integrations/mercury",
  "/settings/integrations/edo",
  "/settings/integrations/iiko",
  "/settings/integrations/poster",
  "/settings/integrations/1c",
  "/settings/webhooks",
  "/settings/calendar",
  "/settings/backup",
  "/settings/accounting",
  "/settings/audit",
  "/settings/experimental",
  "/settings/partner",
  "/settings/consultant",
  "/settings/role-presets",
  "/checklists/assignments",
];

/** Рабочие страницы журналов и задач — и заведующей. */
const OPERATIONAL_PAGES = [
  "/settings/journal-pipelines",
  "/settings/journal-pipelines/[code]",
  "/settings/journal-pipelines-tree/[code]",
  "/settings/journal-guides-tree/[code]",
  "/settings/journal-checklists",
  "/settings/journal-checklists/[code]",
  "/settings/journal-flow",
  "/settings/task-visibility",
  "/journals/points",
  "/settings/journal-responsibles",
];

/** Запросы, которыми рабочие страницы сохраняют изменения. */
const OPERATIONAL_HANDLERS: [string, string[]][] = [
  ["/settings/journal-responsibles/[code]", ["PUT", "DELETE"]],
  ["/settings/journal-responsibles/apply-presets", ["POST"]],
  ["/settings/journal-responsibles/backfill-verifiers", ["POST"]],
  ["/settings/journal-responsibles/recreate-documents", ["GET", "POST"]],
  ["/settings/journal-responsibles/resync-all", ["POST"]],
  ["/settings/journal-flow", ["GET", "PUT"]],
  ["/settings/task-visibility", ["PUT"]],
  ["/journals/points", ["POST"]],
  ["/settings/journal-checklists/items/[id]", ["PUT", "DELETE"]],
  ["/settings/journal-pipelines/[code]", ["PUT", "DELETE"]],
  ["/settings/journal-checklists/[code]", ["POST"]],
  ["/settings/brakerage-setup", ["GET", "PUT"]],
  ["/settings/journal-controls", ["PATCH"]],
  ["/onboarding/apply", ["POST"]],
];

const ADMIN_FULL_CHECK = /hasCapability\([^)]*"admin\.full"\)/;

test("страницы всей организации закрыты «Администратором», без прежней проверки admin.full", () => {
  for (const route of ORG_ADMIN_PAGES) {
    const source = page(route);
    assert.ok(source.includes("canAdministerOrganization(session.user)"), route);
    assert.doesNotMatch(source, ADMIN_FULL_CHECK, route);
  }
});

test("рабочие страницы журналов и задач открыты заведующей: `canManageWorkspace`", () => {
  for (const route of OPERATIONAL_PAGES) {
    const source = page(route);
    assert.match(source, /if \(!canManageWorkspace\(session\.user\)\)/, route);
    assert.doesNotMatch(source, ADMIN_FULL_CHECK, route);
  }
});

test("их запросы сохранения — та же проверка `canManageWorkspace`", () => {
  for (const [route, methods] of OPERATIONAL_HANDLERS) {
    const source = api(route);
    assert.doesNotMatch(source, ADMIN_FULL_CHECK, route);
    for (const method of methods) {
      assert.match(handler(source, method), /if \(!canManageWorkspace\((auth\.)?session\.user\)\)/, `${method} ${route}`);
    }
  }
  // Чтение: у конвейера и чек-листа — руководство, как раньше (сводку видит и наблюдатель).
  assert.match(handler(api("/settings/journal-pipelines/[code]"), "GET"), /hasFullWorkspaceAccess\(auth\.session\.user\)/);
  assert.match(handler(api("/settings/journal-checklists/[code]"), "GET"), /hasFullWorkspaceAccess\(session\.user\)/);
});

test("действия на всю организацию внутри рабочих страниц — только «Администратору»", () => {
  // «Удалить все документы журналов»: запрос и кнопка.
  const deleteAll = api("/settings/journals/delete-all-documents");
  for (const method of ["GET", "POST"]) {
    assert.match(handler(deleteAll, method), /if \(!canAdministerOrganization\(session\.user\)\)/, method);
  }
  const responsiblesPage = page("/settings/journal-responsibles");
  assert.match(responsiblesPage, /canAdminister=\{canAdministerOrganization\(session\.user\)\}/);
  const responsiblesClient = read("src", "components", "settings", "journal-responsibles-client.tsx");
  assert.match(responsiblesClient, /canAdminister = false,/);
  assert.match(responsiblesClient, /\{canAdminister \? \(/);

  // Автоматизация и камера в «Управлении журналами» — настройки всей организации.
  const controls = handler(api("/settings/journal-controls"), "PATCH");
  assert.match(
    controls,
    /if \(\(body\.data\.automation \|\| body\.data\.camera\) && !canAdministerOrganization\(auth\.session\.user\)\)/,
  );

  // Шаблон онбординга может сменить тип организации — только «Администратор».
  assert.match(
    api("/onboarding/apply"),
    /const updateOrgType = \(body\.data\.updateOrgType \?\? false\) && canAdministerOrganization\(session\.user\);/,
  );

  // Назначения чек-листов: менять — «Администратору», читать — руководству.
  const assignments = read("src", "lib", "checklist-assignments.api.ts");
  assert.match(
    assignments,
    /operation === "write" \? canAdministerOrganization\(user\) : hasFullWorkspaceAccess\(user\) \|\| canAdministerOrganization\(user\)/,
  );
  assert.doesNotMatch(assignments, ADMIN_FULL_CHECK);

  // Отмена заказа — прямому «Администратору», не партнёру и не ROOT под чужим именем.
  assert.match(
    page("/settings/orders"),
    /const canCancel = canAdministerOrganizationDirectly\(session\.user\) && !isImpersonating\(session\);/,
  );
});

test("подсказка «настройте бракеражную комиссию» — тем же, кому открыт её запрос", () => {
  const prompt = read("src", "components", "journals", "brakerage-setup-prompt.tsx");
  assert.match(prompt, /canManageWorkspace\(session\.user\)/);
  assert.doesNotMatch(prompt, /hasFullWorkspaceAccess/);
});

test("`/settings` ведёт по уровню: «Администратор» → реквизиты, руководство → журналы", () => {
  const source = page("/settings");
  const order = [
    'if (canAdministerOrganization(session.user)) redirect("/settings/organization");',
    'if (canManageWorkspace(session.user)) redirect("/settings/sections/journals");',
    'if (hasCapability(session.user, "tasks.verify")) redirect("/control-board");',
    'redirect("/journals");',
  ];
  let at = -1;
  for (const line of order) {
    const next = source.indexOf(line, at + 1);
    assert.ok(next > at, line);
    at = next;
  }
});

test("«Доступ и права»: «Изменить» у человека — когда запрос смены роли его не откажет", () => {
  const source = page("/settings/access");
  assert.match(source, /const canChangePresets = canAdministerOrganization\(session\.user\);/);
  assert.match(source, /const targetFacts = canChangePresets \? await loadStaffTargetFactsMany\(users\) : null;/);
  assert.match(source, /decideStaffTargetAction\(session\.user, facts, "deactivate"\) === null/);
  assert.match(source, /canChange: presetChangeAllowed\(user\.id\),/);
  const client = read("src", "components", "staff", "access-page-client.tsx");
  assert.match(client, /\{canChange && person\.canChange \? \(/);
});

test("«Роли» показывают подписи из словаря, а не русские строки в коде (P3-X1)", () => {
  const source = page("/settings/role-presets");
  assert.ok(source.includes('getTranslations("staffManagement.access")'));
  assert.ok(source.includes("tAccess(`presets."));
  assert.ok(source.includes("tAccess(`capabilities."));
  assert.doesNotMatch(source, /PRESET_LABELS|PRESET_DESCRIPTIONS/);
  // Ключ возможности — с подчёркиванием вместо точки; одной замены хватает.
  for (const capability of ALL_CAPABILITIES) assert.equal(capability.split(".").length, 2, capability);
  for (const locale of ["ru", "en", "uz"]) {
    const access = (JSON.parse(read("src", "i18n", "messages", `${locale}.json`)) as {
      staffManagement: {
        access: {
          capabilities: Record<string, string>;
          presets: Record<string, { label?: string; description?: string }>;
        };
      };
    }).staffManagement.access;
    for (const capability of ALL_CAPABILITIES) {
      const key = capability.replace(".", "_");
      assert.equal(typeof access.capabilities[key], "string", `${locale}: capabilities.${key}`);
    }
    for (const preset of listAllPresets()) {
      assert.equal(typeof access.presets[preset.value]?.label, "string", `${locale}: presets.${preset.value}.label`);
      assert.equal(typeof access.presets[preset.value]?.description, "string", `${locale}: presets.${preset.value}.description`);
    }
  }
});
