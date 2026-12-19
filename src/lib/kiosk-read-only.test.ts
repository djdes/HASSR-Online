import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Общий планшет и «Роль» «только смотрит» (AC14, 2026-12-18): наблюдателя и
 * контроль-группу планшет не показывает в списке и не открывает от их имени.
 */

const read = (path: string) => readFileSync(path, "utf8");

test("список планшета: «только смотрит» отсеян внутри одного AND", () => {
  const source = read("src/app/api/kiosk/roster/route.ts");
  assert.match(
    source,
    /where:\s*\{\s*AND:\s*\[\s*\{\s*organizationId:\s*ctx\.device\.organizationId\s*\},\s*ORG_ROSTER_WHERE,\s*buildingFilter,\s*NOT_READ_ONLY_USER_WHERE\s*\]\s*\}/
  );
  // Разворот рядом с фильтром объектов затёр бы один из OR.
  assert.doesNotMatch(source, /\.\.\.ORG_ROSTER_WHERE/);
  assert.doesNotMatch(source, /\.\.\.buildingFilter/);
});

test("открыть планшет, проверку и отвязку «только смотрит» не может: allowReadOnly не передают", () => {
  for (const route of ["unlock", "inspection", "unlink"]) {
    const source = read(`src/app/api/kiosk/${route}/route.ts`);
    assert.match(source, /resolveQrFillActor\(/, route);
    assert.doesNotMatch(source, /allowReadOnly/, route);
  }
});

test("проверка и отвязка читают «Роль» до ПИН", () => {
  for (const route of ["inspection", "unlink"]) {
    const source = read(`src/app/api/kiosk/${route}/route.ts`);
    assert.match(source, /select:\s*\{[^}]*permissionPreset:\s*true[^}]*\}/, route);
  }
});
