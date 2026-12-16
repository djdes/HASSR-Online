import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

// «Наблюдатель» ничего не меняет и через бота (2026-12-16): кнопки бота пишут
// в базу сами, мимо proxy, поэтому проверка стоит в каждом обработчике.
function source(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

test("the linked bot user carries the role (permission preset)", () => {
  const src = source("src/lib/bot/handlers/staff-tools.ts");
  assert.match(src, /isRoot: true,\s*permissionPreset: true,\s*locale: true,/);
  assert.match(src, /permissionPreset\?: string \| null;/);
});

test("ППК «Выполнено» is refused to an observer", () => {
  assert.match(source("src/lib/bot/handlers/ppk.ts"), /hasFullWorkspaceAccess\(user\) && !isObserverMember\(user\)/);
});

test("shift start/end buttons are refused to an observer", () => {
  const src = source("src/lib/bot/handlers/staff-tools.ts");
  assert.match(
    src,
    /if \(isObserverMember\(user\)\) \{\s*await ctx\.answerCallbackQuery\(\{\s*text: commonT\("observerReadOnly"\),\s*show_alert: true,\s*\}\);\s*return;\s*\}\s*const result = await applyShiftAction\(user, action\);/,
  );
});

test("the old «Начать смену» button is refused to an observer", () => {
  const src = source("src/lib/bot/handlers/shift-gate.ts");
  assert.match(src, /select: \{ id: true, organizationId: true, name: true, isRoot: true, permissionPreset: true \}/);
  assert.match(src, /if \(isObserverMember\(user\)\) \{\s*await ctx\.answerCallbackQuery\(\{ text: OBSERVER_READ_ONLY_ERROR, show_alert: true \}\);\s*return;\s*\}/);
});

test("telegramWorkday.common.observerReadOnly exists in every language", () => {
  for (const locale of ["ru", "en", "uz"]) {
    const messages = JSON.parse(source(`src/i18n/messages/${locale}.json`));
    const text = messages.telegramWorkday?.common?.observerReadOnly;
    assert.equal(typeof text, "string", locale);
    assert.ok(text.length > 0, locale);
  }
});
