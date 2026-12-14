import assert from "node:assert/strict";
import test from "node:test";

import { parseTabletQrTarget } from "@/lib/tablet-qr";

const origin = "https://wesetup.ru";

test("планшет открывает плакаты журналов, наклейки, личный QR и привязку планшета", () => {
  assert.equal(parseTabletQrTarget("https://wesetup.ru/journal-fill/org1/hygiene?token=a", origin), "/journal-fill/org1/hygiene?token=a");
  assert.equal(parseTabletQrTarget(" https://www.wesetup.ru/equipment-fill/e1?token=b ", origin), "/equipment-fill/e1?token=b");
  assert.equal(parseTabletQrTarget("https://wesetup.ru/room-fill/r1?token=c", origin), "/room-fill/r1?token=c");
  assert.equal(parseTabletQrTarget("https://wesetup.ru/task-fill/t1", origin), "/task-fill/t1");
  assert.equal(parseTabletQrTarget("https://wesetup.ru/q/abc", origin), "/q/abc");
  assert.equal(parseTabletQrTarget("https://wesetup.ru/api/kiosk/claim/tok", origin), "/api/kiosk/claim/tok");
});

test("чужие сайты, не те адреса и не ссылки — не открываются", () => {
  assert.equal(parseTabletQrTarget("https://evil.test/journal-fill/org1/hygiene", origin), null);
  assert.equal(parseTabletQrTarget("http://wesetup.ru/q/abc", origin), null);
  assert.equal(parseTabletQrTarget("https://wesetup.ru.evil.test/q/abc", origin), null);
  assert.equal(parseTabletQrTarget("https://wesetup.ru/settings/users", origin), null);
  assert.equal(parseTabletQrTarget("https://wesetup.ru/api/auth/logout", origin), null);
  assert.equal(parseTabletQrTarget("javascript:alert(1)", origin), null);
  assert.equal(parseTabletQrTarget("просто текст", origin), null);
});
