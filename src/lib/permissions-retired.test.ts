import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, relative, sep } from "node:path";
import test from "node:test";

import { GET, PUT } from "@/app/api/organizations/permissions/route";
import { getRouteTitle, getSiblingRoutes } from "@/lib/route-titles";
import { CORE_FULL_SUITE_FILES } from "../../scripts/test-changed.mjs";

/**
 * «Права доступа» сняты (AC15, 2026-12-18): права задаёт «Роль». Тест держит
 * снятие на месте — модулей матрицы прав нет, их никто не импортирует, старая
 * страница уводит на «Права и доступ», API отвечает 410.
 */

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const SELF = join("src", "lib", "permissions-retired.test.ts");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx|mts|mjs)$/.test(name)) out.push(full);
  }
  return out;
}

const FILES = sourceFiles(SRC)
  .map((full) => relative(ROOT, full))
  .filter((path) => path !== SELF);

const RETIRED_FILES = [
  "src/lib/permissions.ts",
  "src/lib/permissions-server.ts",
  "src/lib/permissions-manager.test.ts",
  "src/components/settings/permissions-editor.tsx",
];

test("модулей матрицы прав больше нет", () => {
  for (const path of RETIRED_FILES) assert.equal(existsSync(join(ROOT, path)), false, path);
});

/** Снятый модуль, на который ведёт спецификатор импорта из файла `from` (или null). */
function retiredTarget(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? join("src", spec.slice(2)) : spec.startsWith(".") ? join(dirname(from), spec) : null;
  if (!base) return null;
  const target = normalize(base).split(sep).join("/");
  return RETIRED_FILES.find((file) => file.replace(/\.tsx?$/, "") === target) ?? null;
}

test("под src/ никто не импортирует матрицу прав и не зовёт её проверки", () => {
  const specs = /(?:from\s+|import\(\s*|require\(\s*)["']([^"']+)["']/g;
  const calls = /\b(?:sessionHasPermission|userHasPermission|getUserPermissions|actorHasPermission|isManagerLikePermissions)\(/;
  const offenders: string[] = [];
  for (const path of FILES) {
    const source = readFileSync(join(ROOT, path), "utf8");
    for (const match of source.matchAll(specs)) {
      const target = retiredTarget(path, match[1]);
      if (target) offenders.push(`${path}: импорт ${target}`);
    }
    if (calls.test(source)) offenders.push(`${path}: вызов`);
    if (source.includes(`fetch("/api/organizations/permissions`)) offenders.push(`${path}: запрос к снятому API`);
  }
  assert.deepEqual(offenders, []);
});

test("быстрый прогон тестов не считает снятый permissions.ts ядровым файлом", () => {
  assert.equal(CORE_FULL_SUITE_FILES.has("src/lib/permissions.ts"), false);
  assert.ok(!read("scripts/test-changed.mjs").includes('"src/lib/permissions.ts"'));
});

test("/settings/permissions уводит на «Права и доступ» и не стоит в соседях у крошек", () => {
  const page = read(`src${sep}app${sep}(dashboard)${sep}settings${sep}permissions${sep}page.tsx`);
  assert.match(page, /redirect\("\/settings\/access"\)/);
  assert.doesNotMatch(page, /PermissionsEditor|requireAuth|db\./);
  // Название остаётся (видно, пока идёт переход), но соседом не предлагается.
  assert.ok(getRouteTitle("/settings/permissions"));
  for (const path of ["/settings/access", "/settings/users", "/settings/role-presets"]) {
    assert.ok(!getSiblingRoutes(path).some((item) => item.path === "/settings/permissions"), path);
  }
  assert.ok(getSiblingRoutes("/settings/access").some((item) => item.path === "/settings/role-presets"));
});

test("GET и PUT /api/organizations/permissions отвечают 410 и называют «Роль»", async () => {
  for (const handler of [GET, PUT]) {
    const response = await handler();
    assert.equal(response.status, 410);
    const body = (await response.json()) as { error?: string };
    assert.match(body.error ?? "", /«Роль»/);
  }
});

test("«Права и доступ»: без блока «Права на настройки», с блоком «Мастер-кабинеты» для Администратора", () => {
  const page = read(`src${sep}app${sep}(dashboard)${sep}settings${sep}access${sep}page.tsx`);
  assert.match(page, /<MasterCabinetAccessCard initial=\{cabinetsAccess\} \/>/);
  assert.match(page, /listAccountCabinetsAccess\(session\.user\.id\)/);
  // Блок — владельцу аккаунта и только «Администратору»: запрос в БД — после проверки.
  assert.match(page, /const ownedAccount = canChangePresets\s*\?/);
  assert.doesNotMatch(page, /sessionHasPermission|showPermissions|permissionsJson|permissionActor/);
  const client = read(join("src", "components", "staff", "access-page-client.tsx"));
  assert.doesNotMatch(client, /\/settings\/permissions|showPermissions/);
});

test("«Иерархию» и «сузить» в контроль-группе открывает «Администратор»", () => {
  const hierarchy = read(`src${sep}app${sep}(dashboard)${sep}settings${sep}staff-hierarchy${sep}page.tsx`);
  assert.match(hierarchy, /if \(!canAdministerOrganization\(session\.user\)\) \{\s*forbidden\(\);/);
  const nav = read(join("src", "lib", "app-nav.ts"));
  assert.match(nav, /href: "\/settings\/staff-hierarchy", access: ORG_ADMIN \}/);
  assert.doesNotMatch(nav, /settingsPermissions/);
  assert.doesNotMatch(read(join("src", "lib", "app-nav.server.ts")), /settingsPermissions|settings\.permissions/);
});
