import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { OrganizationRecipient } from "@/lib/management-recipients";
import {
  deliverOrganizationAlert,
  type OrganizationAlert,
  type OrganizationAlertDeps,
} from "@/lib/org-alert-delivery";
import { MAX_DEFERRED_CHAT_PREFIX, type DeferredDeliveryRow } from "@/lib/telegram-delivery-policy";
import { personalizeMessage } from "@/lib/telegram";

/**
 * AC18: тревога руководству — каждому получателю по всем его каналам
 * (Telegram, push в приложение, MAX), одно правило «Отложить» / тихие часы /
 * срочное. Человек только с MAX получает тревогу; ночью не срочное
 * откладывается на утро на каждом канале, а не теряется.
 */

const night = new Date("2026-12-18T20:00:00.000Z");
const morning = new Date("2026-12-19T05:00:00.000Z");

function recipient(overrides: Partial<OrganizationRecipient> = {}): OrganizationRecipient {
  return {
    id: "u-1",
    name: "Иван Петров",
    telegramChatId: null,
    maxChatId: null,
    hasPushDevice: false,
    notificationPrefs: null,
    via: "home",
    ...overrides,
  };
}

function alert(overrides: Partial<OrganizationAlert> = {}): OrganizationAlert {
  return {
    organizationId: "org-1",
    organizationName: "Кафе «Ромашка»",
    message: "⚠️ <b>Холодильник</b>\n{name}, температура 9°C",
    type: "temperature",
    kind: "temperature",
    footer: "\n\n🤝 Ваш консультант: <b>Бренд</b>",
    url: "https://wesetup.ru/mini",
    appPush: true,
    push: true,
    max: true,
    now: night,
    ...overrides,
  };
}

function stand(quiet: Date | null = null) {
  const calls = {
    telegram: [] as Array<{ chatId: string; text: string; opts: unknown }>,
    push: [] as Array<{ userId: string; msg: { title: string; body: string; url: string | null } }>,
    max: [] as Array<{ chatId: string; text: string }>,
    deferred: [] as DeferredDeliveryRow[],
  };
  const deps: OrganizationAlertDeps = {
    quietUntil: async () => quiet,
    personalize: (text, name) => personalizeMessage(text, { name, now: night }),
    sendTelegram: async (chatId, text, opts) => {
      calls.telegram.push({ chatId, text, opts });
    },
    sendPush: (userId, msg) => {
      calls.push.push({ userId, msg });
      return true;
    },
    sendMax: async (chatId, text) => {
      calls.max.push({ chatId, text });
    },
    defer: async (row) => {
      calls.deferred.push(row);
    },
  };
  return { calls, deps };
}

describe("deliverOrganizationAlert — каналы", () => {
  it("человек только с MAX получает тревогу — ровно одно сообщение MAX", async () => {
    const { calls, deps } = stand();
    const out = await deliverOrganizationAlert(recipient({ maxChatId: "m-1" }), alert(), deps);
    assert.equal(out.max, "sent");
    assert.equal(calls.max.length, 1);
    assert.equal(calls.telegram.length, 0);
    assert.equal(calls.push.length, 0);
    // Обычный текст: имя вместо {name}, подпись консультанта, без разметки.
    const text = calls.max[0].text;
    assert.match(text, /Иван, температура 9°C/);
    assert.match(text, /Ваш консультант: Бренд/);
    assert.doesNotMatch(text, /<|\{name\}/);
  });

  it("MAX выключен в организации — MAX не шлём", async () => {
    const { calls, deps } = stand();
    const out = await deliverOrganizationAlert(recipient({ maxChatId: "m-1" }), alert({ max: false }), deps);
    assert.equal(out.max, "none");
    assert.equal(calls.max.length, 0);
  });

  it("Telegram: персональный текст с подписью, кнопка и вид доставки", async () => {
    const { calls, deps } = stand();
    await deliverOrganizationAlert(recipient({ telegramChatId: "100" }), alert({ replyMarkup: { k: 1 } }), deps);
    assert.equal(calls.telegram.length, 1);
    assert.match(calls.telegram[0].text, /^⚠️ <b>Холодильник<\/b>\nИван, температура/);
    assert.match(calls.telegram[0].text, /Ваш консультант/);
    assert.deepEqual(calls.telegram[0].opts, {
      userId: "u-1",
      replyMarkup: { k: 1 },
      delivery: { organizationId: "org-1", kind: "temperature" },
    });
  });

  it("сводка — без push; Telegram и MAX уходят", async () => {
    const { calls, deps } = stand();
    const out = await deliverOrganizationAlert(
      recipient({ telegramChatId: "100", maxChatId: "m-1", hasPushDevice: true }),
      alert({ message: "📊 <b>Сводка за неделю</b>\nвсё хорошо", type: "compliance", kind: "compliance" }),
      deps,
    );
    assert.equal(out.push, "none");
    assert.equal(calls.push.length, 0);
    assert.equal(calls.telegram.length, 1);
    assert.equal(calls.max.length, 1);
  });

  it("appPush: false — домашнему push не шлём (его шлёт колокольчик), участнику сети шлём", async () => {
    const home = stand();
    await deliverOrganizationAlert(recipient({ hasPushDevice: true }), alert({ appPush: false }), home.deps);
    assert.equal(home.calls.push.length, 0);
    const net = stand();
    await deliverOrganizationAlert(recipient({ hasPushDevice: true, via: "member" }), alert({ appPush: false }), net.deps);
    assert.equal(net.calls.push.length, 1);
  });

  it("участнику сети текст подписан названием организации", async () => {
    const { calls, deps } = stand();
    await deliverOrganizationAlert(
      recipient({ telegramChatId: "100", maxChatId: "m-1", hasPushDevice: true, via: "member" }),
      alert(),
      deps,
    );
    assert.match(calls.telegram[0].text, /^<b>Кафе «Ромашка»<\/b>\n⚠️/);
    assert.match(calls.max[0].text, /^Кафе «Ромашка»\n/);
    assert.match(calls.push[0].msg.title, /^Кафе «Ромашка»: /);
  });

  it("домашнему — без подписи организации", async () => {
    const { calls, deps } = stand();
    await deliverOrganizationAlert(recipient({ telegramChatId: "100" }), alert(), deps);
    assert.doesNotMatch(calls.telegram[0].text, /Ромашка/);
  });

  it("сбой Telegram не отменяет MAX", async () => {
    const { calls, deps } = stand();
    deps.sendTelegram = async () => {
      throw new Error("network");
    };
    const out = await deliverOrganizationAlert(recipient({ telegramChatId: "100", maxChatId: "m-1" }), alert(), deps);
    assert.equal(out.telegram, "none");
    assert.equal(out.max, "sent");
    assert.equal(calls.max.length, 1);
  });
});

describe("deliverOrganizationAlert — «Отложить», тихие часы, срочное", () => {
  const everyone = recipient({ telegramChatId: "100", maxChatId: "m-1", hasPushDevice: true });
  const snoozed = { snoozedUntil: "2026-12-19T06:00:00.000Z" };

  it("срочное в тихие часы и при «Отложить» — Telegram, push и MAX сразу, ничего не откладывается", async () => {
    const { calls, deps } = stand(morning);
    const out = await deliverOrganizationAlert({ ...everyone, notificationPrefs: snoozed }, alert(), deps);
    assert.deepEqual(out, { decision: "send", telegram: "sent", push: "sent", max: "sent" });
    assert.equal(calls.deferred.length, 0);
  });

  it("IoT-тревога (temperature.iot-violation) — тоже сразу", async () => {
    const { calls, deps } = stand(morning);
    await deliverOrganizationAlert(everyone, alert({ type: null, kind: "temperature.iot-violation" }), deps);
    assert.equal(calls.deferred.length, 0);
    assert.equal(calls.max.length, 1);
  });

  it("не срочное в тихие часы — на утро на каждом канале, не теряется", async () => {
    const { calls, deps } = stand(morning);
    const out = await deliverOrganizationAlert(
      everyone,
      alert({ message: "⏰ <b>Не заполнены журналы</b>\nгигиена", type: "compliance", kind: "compliance" }),
      deps,
    );
    assert.deepEqual(out, { decision: "defer", telegram: "deferred", push: "deferred", max: "deferred" });
    assert.equal(calls.telegram.length + calls.push.length + calls.max.length, 0);
    const chats = calls.deferred.map((row) => row.chatId).sort();
    assert.deepEqual(chats, ["", "100", `${MAX_DEFERRED_CHAT_PREFIX}m-1`]);
    for (const row of calls.deferred) {
      assert.equal(row.status, "deferred");
      assert.equal(row.deliverAfter, morning);
      assert.equal(row.userId, "u-1");
      assert.equal(row.organizationId, "org-1");
      assert.equal(row.kind, "compliance");
    }
    // В MAX утром уходит обычный текст.
    const maxRow = calls.deferred.find((row) => row.chatId.startsWith(MAX_DEFERRED_CHAT_PREFIX));
    assert.doesNotMatch(maxRow?.body ?? "<", /</);
  });

  it("сводка ночью — push не откладывается (сводки push'ем не шлём вовсе)", async () => {
    const { calls, deps } = stand(morning);
    await deliverOrganizationAlert(
      everyone,
      alert({ message: "📊 <b>Сводка за неделю</b>\nвсё хорошо", type: "compliance", kind: "compliance" }),
      deps,
    );
    assert.deepEqual(calls.deferred.map((row) => row.chatId).sort(), ["100", `${MAX_DEFERRED_CHAT_PREFIX}m-1`]);
  });

  it("не срочное при «Отложить» — ничего ни в один канал", async () => {
    const { calls, deps } = stand(null);
    const out = await deliverOrganizationAlert(
      { ...everyone, notificationPrefs: snoozed },
      alert({ type: "compliance", kind: "compliance" }),
      deps,
    );
    assert.equal(out.decision, "skip");
    assert.equal(calls.telegram.length + calls.push.length + calls.max.length + calls.deferred.length, 0);
  });

  it("срочное не спрашивает тихие часы вовсе", async () => {
    const { deps } = stand(morning);
    let asked = false;
    deps.quietUntil = async () => {
      asked = true;
      return morning;
    };
    await deliverOrganizationAlert(everyone, alert(), deps);
    assert.equal(asked, false);
  });
});
