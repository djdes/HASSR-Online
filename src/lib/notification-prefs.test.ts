import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { db } from "@/lib/db";
import { prefsForSave, updateNotificationPrefs } from "@/lib/notification-prefs";

/**
 * Настройки уведомлений и «Отложить» в боте (2026-11-26). Бот кладёт
 * `snoozedUntil` в те же `notificationPrefs`, а сохранение настроек на сайте
 * писало разобранную копию без этого ключа — и отменяло отсрочку.
 */

const prefs = { temperature: true, deviations: false, compliance: true, weeklyDigest: true };

describe("prefsForSave", () => {
  it("сохраняет отсрочку бота", () => {
    const stored = { ...prefs, snoozedUntil: "2026-11-26T12:00:00.000Z" };
    assert.deepEqual(prefsForSave(stored, { ...prefs, deviations: true }), {
      ...prefs,
      deviations: true,
      snoozedUntil: "2026-11-26T12:00:00.000Z",
    });
  });

  it("без отсрочки — ровно то, что прислали", () => {
    assert.deepEqual(prefsForSave(null, prefs), prefs);
    assert.deepEqual(prefsForSave({ temperature: false, quietHours: { enabled: true, from: "22:00", to: "07:00" } }, prefs), prefs);
  });
});

const original = db.$transaction;
afterEach(() => {
  db.$transaction = original;
});

describe("updateNotificationPrefs", () => {
  it("читает и пишет под блокировкой строки пользователя", async () => {
    const log: string[] = [];
    let stored: unknown = { ...prefs, snoozedUntil: "2026-11-26T12:00:00.000Z" };
    const tx = {
      async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
        assert.match(strings.join("?"), /FROM "User" WHERE id = \? FOR NO KEY UPDATE/);
        log.push(`lock:${String(values[0])}`);
        return [];
      },
      user: {
        async findUnique() {
          log.push("read");
          return { notificationPrefs: stored };
        },
        async update(args: { data: { notificationPrefs: unknown } }) {
          log.push("write");
          stored = args.data.notificationPrefs;
          return {};
        },
      },
    };
    db.$transaction = (async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)) as unknown as typeof db.$transaction;
    await updateNotificationPrefs("u-1", (current) => prefsForSave(current, { ...prefs, compliance: false }));
    assert.deepEqual(log, ["lock:u-1", "read", "write"]);
    assert.deepEqual(stored, { ...prefs, compliance: false, snoozedUntil: "2026-11-26T12:00:00.000Z" });
  });
});

describe("кто пишет notificationPrefs", () => {
  it("сайт и бот пишут через один помощник", () => {
    const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
    const route = read("src/app/api/notifications/preferences/route.ts");
    assert.match(route, /updateNotificationPrefs\(session\.user\.id, \(stored\) => prefsForSave\(stored, parsed\.data\)\)/);
    assert.doesNotMatch(route, /data: \{ notificationPrefs: parsed\.data \}/);
    const bot = read("src/lib/bot/handlers/staff-tools.ts");
    assert.match(bot, /updateNotificationPrefs\(user\.id,/);
  });
});

describe("настройки уведомлений открыты с любым каналом (AC18)", () => {
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

  it("API отдаёт каналы и canConfigure — не только привязку Telegram", () => {
    const route = read("src/app/api/notifications/preferences/route.ts");
    assert.match(route, /connectedNotificationChannels\(/);
    assert.match(route, /maxIdentity: \{ select: \{ privateChatId: true \} \}/);
    assert.match(route, /canConfigure: channels\.any/);
    // Сохранение — по-прежнему только своих настроек, без проверки канала.
    assert.doesNotMatch(route.slice(route.indexOf("export async function PATCH")), /canConfigure|channels/);
  });

  it("тумблеры типов закрыты только без каналов, текст — про любой канал", () => {
    const component = read("src/components/settings/notification-settings.tsx");
    assert.match(component, /disabled=\{!canConfigure\}/);
    assert.doesNotMatch(component, /disabled=\{!isLinked\}/);
    assert.match(component, /t\("typesNoChannel"\)/);
    assert.doesNotMatch(component, /typesUnlinked/);
  });

  it("после «Отвязать» тумблеры пересчитываются сразу, без перезагрузки (проверка этапа 2, раунд 2)", () => {
    const component = read("src/components/settings/notification-settings.tsx");
    const unlink = component.slice(component.indexOf("async function handleUnlink"));
    const body = unlink.slice(0, unlink.indexOf("\n  }\n"));
    assert.match(body, /setIsLinked\(false\)/);
    assert.match(body, /fetch\("\/api\/notifications\/preferences"\)/);
    assert.match(body, /setCanConfigure\(/);
  });
});
