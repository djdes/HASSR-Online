import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { connectedNotificationChannels } from "@/lib/notification-channels";

/** AC18: настройки уведомлений открыты с любым каналом — Telegram, MAX или приложение. */
describe("connectedNotificationChannels", () => {
  const base = { telegramChatId: null, maxChatId: null, hasPushDevice: false, pushConfigured: true, maxConfigured: true };

  it("только Telegram — настройки открыты", () => {
    assert.deepEqual(connectedNotificationChannels({ ...base, telegramChatId: "100" }), {
      telegram: true,
      max: false,
      push: false,
      any: true,
    });
  });

  it("только MAX — открыты, пока бот MAX настроен", () => {
    assert.deepEqual(connectedNotificationChannels({ ...base, maxChatId: "m-1" }), {
      telegram: false,
      max: true,
      push: false,
      any: true,
    });
    assert.equal(connectedNotificationChannels({ ...base, maxChatId: "m-1", maxConfigured: false }).any, false);
  });

  it("только приложение — открыты, пока push настроен", () => {
    assert.equal(connectedNotificationChannels({ ...base, hasPushDevice: true }).push, true);
    assert.equal(connectedNotificationChannels({ ...base, hasPushDevice: true }).any, true);
    assert.equal(connectedNotificationChannels({ ...base, hasPushDevice: true, pushConfigured: false }).any, false);
  });

  it("ничего не подключено — закрыты", () => {
    assert.equal(connectedNotificationChannels(base).any, false);
  });
});
