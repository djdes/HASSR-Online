import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Одно правило членства (AC10, 2026-12-18): сессия сайта, вход и
 * переключатель организаций зовут `decideOrgMembership`, а не свою копию.
 */
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("сессия сайта решает членство одним правилом и держит домашнюю «Роль»", () => {
  const auth = read("src/lib/auth.ts");
  assert.match(auth, /decideOrgMembership\(\{/);
  assert.match(auth, /memberPresetFor\(\{/);
  assert.doesNotMatch(auth, /isManagementRole: isHomeManagement/);
  // Вход: последняя организация — только если членство в силе.
  assert.match(auth, /assertOrgMembership\(userId, last\)/);
});

test("список организаций и проверка переключения — через одно правило", () => {
  const access = read("src/lib/organization-access.ts");
  assert.match(access, /if \(!decision\.ok\) continue;/);
  assert.match(access, /export async function resolveOrgMembership/);
  assert.match(access, /return decision\?\.ok === true;/);
});
