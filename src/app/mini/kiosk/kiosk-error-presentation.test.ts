import assert from "node:assert/strict";
import test from "node:test";
import { kioskError, kioskPasskeyError } from "./kiosk-error-presentation";

test("kiosk failures become semantic keys and safe bounded parameters", () => {
  assert.deepEqual(kioskError("Планшет не привязан"), { key: "device.notLinked" });
  assert.deepEqual(kioskError("Слишком много попыток. Подождите минуту."), { key: "errors.rateLimit" });
  assert.deepEqual(kioskError("Неверный PIN. Осталось попыток: 4."), { key: "errors.pinWrong", attempts: 4 });
  assert.deepEqual(kioskError("PIN заблокирован после ошибок. Попробуйте через 15 мин."), { key: "errors.pinLocked", minutes: 15 });
  assert.deepEqual(kioskError("Подпись не подтверждена: diagnostic"), { key: "errors.passkeyFailed" });
  assert.deepEqual(kioskError("internal database details"), { key: "errors.generic" });
  assert.deepEqual(kioskPasskeyError(new Error("NotAllowedError: cancelled")), { key: "errors.passkeyCancelled" });
  assert.deepEqual(kioskPasskeyError(new Error("socket failure")), { key: "errors.passkeyFailed" });
});

test("«Пришла проверка»: отказ по правам и чужая точка — свои понятные тексты", async () => {
  const { INSPECTION_NOT_ALLOWED } = await import("@/lib/kiosk-inspection");
  const { QR_POINT_DENIED } = await import("@/lib/qr-point-roster");
  assert.deepEqual(kioskError(INSPECTION_NOT_ALLOWED), { key: "errors.inspectionNotAllowed" });
  assert.deepEqual(kioskError(QR_POINT_DENIED), { key: "errors.pointDenied" });
});
