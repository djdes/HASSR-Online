import assert from "node:assert/strict";
import test from "node:test";

import { staffApiErrorKey } from "@/components/staff/staff-api-error";

test("known staff API errors map to stable localized keys", () => {
  assert.equal(staffApiErrorKey("Это действие доступно руководителю"), "managerOnly");
  assert.equal(staffApiErrorKey("Должность не найдена в этой организации"), "positionNotFound");
  assert.equal(staffApiErrorKey("Дата окончания раньше даты начала"), "endBeforeStart");
  assert.equal(staffApiErrorKey("ROOT-учётную запись нельзя архивировать"), "rootCannotArchive");
});

test("unknown and absent staff API errors use the caller's safe localized fallback", () => {
  assert.equal(staffApiErrorKey("Database connection failed"), null);
  assert.equal(staffApiErrorKey(undefined), null);
});

test("отказы смены должности (2026-12-01) показываются на языке пользователя, а не «Не удалось сохранить»", async () => {
  const { readFileSync } = await import("node:fs");
  const { MANAGEMENT_LOSS_ERRORS } = await import("@/lib/staff-position-change");
  const locales = ["ru", "en", "uz"].map(
    (locale) => [locale, JSON.parse(readFileSync(`src/i18n/messages/${locale}.json`, "utf8")).staffManagement.dialogs.api] as const,
  );
  for (const message of Object.values(MANAGEMENT_LOSS_ERRORS)) {
    const key = staffApiErrorKey(message);
    assert.ok(key, message);
    for (const [locale, api] of locales) assert.equal(typeof api[key], "string", `${locale}: ${key}`);
  }
  // Должность чужой организации — тот же ключ, что у добавления сотрудника.
  assert.equal(staffApiErrorKey("Должность не найдена"), "positionNotFound");
});

test("отказы «кто кого меняет» (ревью ролей 2026-12-17) показываются на языке пользователя", async () => {
  const { readFileSync } = await import("node:fs");
  const { STAFF_TARGET_ERRORS } = await import("@/lib/staff-target-guard");
  const locales = ["ru", "en", "uz"].map(
    (locale) => [locale, JSON.parse(readFileSync(`src/i18n/messages/${locale}.json`, "utf8")).staffManagement.dialogs.api] as const,
  );
  for (const message of Object.values(STAFF_TARGET_ERRORS)) {
    const key = staffApiErrorKey(message);
    assert.ok(key, message);
    for (const [locale, api] of locales) assert.equal(typeof api[key], "string", `${locale}: ${key}`);
  }
});
