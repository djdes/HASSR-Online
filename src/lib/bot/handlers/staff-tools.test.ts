/**
 * Unit-тесты для pure helpers staff-tools (label formatting + button
 * decision logic). Защищают от regression при будущих изменениях в
 * shift-status mapping или action-button policy.
 *
 * Сама команда `/shift` через grammy не testable без mock'а Telegram
 * Bot API; здесь — только pure decision functions.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  SHIFT_STATUS_LABEL,
  buildShiftKeyboard,
  formatShiftStatusLabel,
  readOnlyNoticeKey,
  shiftStatusActions,
} from "@/lib/bot/handlers/staff-tools";
import { loadMessages } from "@/i18n/messages";

test("formatShiftStatusLabel: все 8 documented статусов", () => {
  assert.equal(
    formatShiftStatusLabel("none"),
    "🆕 Смена ещё не открыта"
  );
  assert.equal(
    formatShiftStatusLabel("scheduled"),
    "🕒 По графику, но ещё не на смене"
  );
  assert.equal(formatShiftStatusLabel("working"), "🟢 На смене сейчас");
  assert.equal(formatShiftStatusLabel("ended"), "✅ Смена сегодня закрыта");
  assert.equal(formatShiftStatusLabel("absent"), "🔴 Помечена как пропуск");
  assert.equal(formatShiftStatusLabel("off"), "🌴 Выходной");
  assert.equal(formatShiftStatusLabel("vacation"), "✈️ Отпуск");
  assert.equal(formatShiftStatusLabel("sick"), "🤒 Больничный");
});

test("formatShiftStatusLabel: unknown status возвращается как-есть (forward-compat)", () => {
  assert.equal(formatShiftStatusLabel("vacation_paid"), "vacation_paid");
  assert.equal(formatShiftStatusLabel(""), "");
  assert.equal(formatShiftStatusLabel("UNEXPECTED"), "UNEXPECTED");
});

test("SHIFT_STATUS_LABEL: ровно 8 ключей — синхронизация с WorkShift.status",
  () => {
    const keys = Object.keys(SHIFT_STATUS_LABEL).sort();
    assert.deepEqual(keys, [
      "absent",
      "ended",
      "none",
      "off",
      "scheduled",
      "sick",
      "vacation",
      "working",
    ]);
  });

test("shiftStatusActions: working → только «end» (закрыть смену)", () => {
  assert.deepEqual(shiftStatusActions("working"), ["end"]);
});

test("shiftStatusActions: none/scheduled → «start» (открыть смену)", () => {
  assert.deepEqual(shiftStatusActions("none"), ["start"]);
  assert.deepEqual(shiftStatusActions("scheduled"), ["start"]);
});

test("shiftStatusActions: ended/absent/off/vacation/sick → нет действий (защита HR-учёта)", () => {
  for (const status of ["ended", "absent", "off", "vacation", "sick"]) {
    assert.deepEqual(
      shiftStatusActions(status),
      [],
      `expected no actions for ${status}`
    );
  }
});

test("shiftStatusActions: unknown status → fallback «start»", () => {
  // Forward-compat: если в БД появился новый status, лучше дать
  // сотруднику возможность начать смену чем заблокировать UI.
  assert.deepEqual(shiftStatusActions("custom_status"), ["start"]);
  assert.deepEqual(shiftStatusActions(""), ["start"]);
});

test("buildShiftKeyboard: тот, кто только смотрит, не получает кнопок начала и конца смены (2026-12-18)", async () => {
  const messages = await loadMessages("ru");
  for (const shiftStatus of ["none", "scheduled", "working"]) {
    const writable = buildShiftKeyboard({ shiftStatus, miniAppBaseUrl: "https://example.test/mini", messages, locale: "ru", readOnly: false });
    const callbacks = (writable?.inline_keyboard ?? []).flat().map((b) => ("callback_data" in b ? b.callback_data : null));
    assert.ok(callbacks.some((data) => data === "shift-tg:start" || data === "shift-tg:end"), shiftStatus);

    const readOnly = buildShiftKeyboard({ shiftStatus, miniAppBaseUrl: "https://example.test/mini", messages, locale: "ru", readOnly: true });
    const buttons = (readOnly?.inline_keyboard ?? []).flat();
    assert.equal(buttons.some((b) => "callback_data" in b && String(b.callback_data).startsWith("shift-tg:")), false, shiftStatus);
    // Вход в кабинет остаётся.
    assert.equal(buttons.some((b) => "web_app" in b), true, shiftStatus);
  }
});

test("readOnlyNoticeKey: наблюдатель и контроль-группа — свои надписи, остальные — без надписи", () => {
  assert.equal(readOnlyNoticeKey({ readOnly: true, observer: true }), "observerReadOnly");
  assert.equal(readOnlyNoticeKey({ readOnly: true, observer: false }), "controlGroupReadOnly");
  assert.equal(readOnlyNoticeKey({ readOnly: false, observer: false }), null);
});
