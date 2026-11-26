import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

/**
 * Переключатель «Включён» на странице журнала (2026-11-26). Раньше страница
 * читала набор ОРГАНИЗАЦИИ, а переключатель слал его ± код целиком — и сервер
 * клал этот список в набор точки из шапки: собственные выключенные журналы
 * точки молча включались. Теперь браузер шлёт только дельту одного журнала,
 * а страница показывает набор места из шапки.
 */

function read(file: string): string {
  return readFileSync(path.join(process.cwd(), file), "utf8");
}

test("переключатель шлёт дельту одного журнала, а не полный список", () => {
  const indicator = read("src/components/journals/journal-enabled-indicator.tsx");
  assert.match(indicator, /body: JSON\.stringify\(\{ code, enabled \}\)/);
  assert.doesNotMatch(indicator, /disabledCodes/, "полный список в браузере больше не нужен");
});

test("API принимает дельту и пишет её к свежему набору места", () => {
  const route = read("src/app/api/settings/journals/route.ts");
  assert.match(route, /typeof body\.code === "string" && typeof body\.enabled === "boolean"/);
  assert.match(route, /setJournalCodeEnabled\(organizationId, code, enabled, target\.pointId\)/);
  // Полный список экрана настроек — как раньше.
  assert.match(route, /setDisabledJournalCodes\(organizationId, codes, target\.pointId\)/);
  const enable = read("src/app/api/settings/journals/[code]/enable/route.ts");
  assert.match(enable, /setJournalCodeEnabled\(organizationId, code, true, buildingId\)/);
  assert.doesNotMatch(enable, /setDisabledJournalCodes/);
});

test("страница журнала показывает набор места из шапки, а не организации", () => {
  const page = read("src/app/(dashboard)/journals/[code]/page.tsx");
  assert.match(page, /getDisabledJournalCodes\(\s*getActiveOrgId\(session\),\s*viewedPointId\(await loadBuildingContext\(session\)\)/);
  assert.doesNotMatch(page, /orgSettings\?\.disabledJournalCodes/);
});
