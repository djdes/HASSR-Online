import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { isUrgentKind, quietUntilFromPrefs } from "@/lib/quiet-hours";

/**
 * AC18: тревоги руководству — проводка (исходники, как принято в репозитории
 * для связок): одна выборка получателей, одно правило доставки, срочные виды
 * от температуры, отклонений и IoT. Поведение — в `management-recipients`,
 * `org-alert-delivery` и `telegram-delivery-policy` тестах.
 */
const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

function functionBody(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} не найдена`);
  const next = source.slice(start + 1).search(/\n(export )?(async )?function /);
  return next < 0 ? source.slice(start) : source.slice(start, start + 1 + next);
}

describe("получатели тревог (AC14e, AC18)", () => {
  const telegram = read("src/lib/telegram.ts");

  it("listOrganizationRecipients: одна выборка, члены сети через правило членства, MAX и push", () => {
    const body = functionBody(telegram, "listOrganizationRecipients");
    assert.match(body, /organizationRecipientsWhere\(organizationId, dbRoles, channels\)/);
    assert.match(body, /db\.organizationMember\.findMany\(/);
    assert.match(body, /pickManagementRecipients\(/);
    assert.match(body, /filterByPlace: filterRecipientsByPlace/);
    // Галка «Разрешение менять настройки» в выборке не участвует.
    assert.doesNotMatch(body, /canManageSettings/);
  });

  it("выборка: не в архиве, «только смотрит» внутри AND", () => {
    const source = read("src/lib/management-recipients.ts");
    const body = functionBody(source, "organizationRecipientsWhere");
    assert.match(body, /archivedAt: null/);
    assert.match(body, /AND: \[NOT_READ_ONLY_USER_WHERE, \{ OR: channelWhere\(channels\) \}\]/);
    assert.match(source, /decideOrgMembership\(/);
  });

  it("колокольчик руководству: без наблюдателя и контроль-группы, только свои люди", () => {
    const source = read("src/lib/notifications.ts");
    const body = functionBody(source, "notifyManagement");
    assert.match(body, /AND: \[NOT_READ_ONLY_USER_WHERE\]/);
    assert.match(body, /archivedAt: null/);
    assert.doesNotMatch(body, /organizationMember/);
  });

  it("ППК: только руководство организации (кнопки «✅» работают дома), одно правило доставки", () => {
    const route = read("src/app/api/cron/ppk-reminders/route.ts");
    assert.match(route, /\.filter\(\s*\(u\) => u\.via === "home",?\s*\)/);
    assert.match(route, /deliverAlertToRecipients\(/);
    assert.match(route, /max: false/);
    assert.doesNotMatch(route, /sendTelegramMessage\(|pushToOrganizationRecipients/);
  });
});

describe("доставка тревог: одно правило на каждом канале (AC18)", () => {
  const telegram = read("src/lib/telegram.ts");

  it("notifyOrganization: вид доставки — opts.kind или тип, рассылка — через общий помощник", () => {
    const body = functionBody(telegram, "notifyOrganization");
    assert.match(body, /kind: opts\?\.kind \?\? type \?\? null/);
    assert.match(body, /deliverAlertToRecipients\(/);
    assert.doesNotMatch(body, /sendTelegramMessage\(/);
  });

  it("общий помощник ведёт каждого получателя через deliverOrganizationAlert → decideAlertDelivery", () => {
    assert.match(functionBody(telegram, "deliverAlertToRecipients"), /deliverOrganizationAlert\(r, alert, deps\)/);
    assert.match(read("src/lib/org-alert-delivery.ts"), /decideAlertDelivery\(\{/);
  });

  it("MAX: конфиг динамическим импортом, интеграция организации не выключена", () => {
    const body = functionBody(telegram, "organizationMaxEnabled");
    assert.match(body, /await import\("\.\/max\/config"\)/);
    assert.match(body, /maxOrganizationIntegration\.findUnique/);
    assert.match(body, /enabled !== false/);
    assert.doesNotMatch(telegram, /mailing\/channels\.server/);
  });

  it("утром отложенное в MAX уходит в MAX", () => {
    assert.match(functionBody(telegram, "sendDeferredTelegramLogs"), /async sendMax\(log, maxChatId\)/);
  });

  it("notifyEmployee: вид доставки известен до «Отложить», срочное «Отложить» не держит", () => {
    const body = functionBody(telegram, "notifyEmployee");
    const normalized = body.indexOf("const delivery = normalizeTelegramDeliveryMetadata(opts?.delivery)");
    const snooze = body.indexOf("snoozedUntilRaw");
    assert.ok(normalized > 0 && normalized < snooze, "delivery нормализуется до проверки snooze");
    assert.match(body, /if \(snoozedUntilRaw && !isUrgentKind\(delivery\.kind\)\)/);
  });

  it("push колокольчика — по тому же правилу (срочное сразу, тихие часы — утром)", () => {
    const body = functionBody(read("src/lib/notifications.ts"), "pushNotification");
    assert.match(body, /decideAlertDelivery\(\{/);
    assert.match(body, /status: DEFERRED_STATUS/);
    // Вид доставки срочнее вида колокольчика — решает он (проверка этапа 2).
    assert.match(body, /const deliveryKind = args\.deliveryKind \?\? args\.kind;/);
    assert.match(body, /kind: deliveryKind,/);
    assert.match(body, /isUrgentKind\(deliveryKind\)/);
  });

  it("«Выключено / нет показания»: push колокольчика — как тревога температуры", () => {
    const submit = read("src/lib/journal-fill-submit.ts");
    assert.match(submit, /kind: "qr-fill-off",\s*\/\/[^\n]*\n\s*deliveryKind: "temperature\.qr-fill-off",/);
    assert.equal(isUrgentKind("temperature.qr-fill-off"), true);
    assert.equal(isUrgentKind("qr-fill-off"), false);
    const notify = functionBody(read("src/lib/notifications.ts"), "notifyManagement");
    assert.match(notify, /deliveryKind: args\.deliveryKind \?\? null,/);
  });

  it("IoT CAPA и ответственный за отклонение передают срочный вид", () => {
    assert.match(read("src/lib/iot-violation-capa.ts"), /kind: "temperature\.iot-violation"/);
    assert.match(
      read("src/lib/temperature-deviations.ts"),
      /notifyEmployee\(userId, text, undefined, \{ delivery: \{ kind: "temperature\.deviation" \} \}\)/
    );
  });
});

describe("срочные виды и тихие часы", () => {
  it("температура, отклонения, IoT — срочные; сводки — нет", () => {
    assert.equal(isUrgentKind("temperature"), true);
    assert.equal(isUrgentKind("deviations"), true);
    assert.equal(isUrgentKind("temperature.iot-violation"), true);
    assert.equal(isUrgentKind("temperature.deviation"), true);
    assert.equal(isUrgentKind("compliance"), false);
    assert.equal(isUrgentKind("ppk.reminder"), false);
    assert.equal(isUrgentKind(null), false);
  });

  it("quietUntilFromPrefs: окно из настроек и пояс организации", () => {
    const prefs = { quietHours: { enabled: true, from: "22:00", to: "08:00" } };
    // 23:00 МСК = 20:00 UTC → тихо до 08:00 МСК (05:00 UTC).
    assert.deepEqual(
      quietUntilFromPrefs(prefs, "Europe/Moscow", new Date("2026-12-18T20:00:00.000Z")),
      new Date("2026-12-19T05:00:00.000Z")
    );
    assert.equal(quietUntilFromPrefs(prefs, "Europe/Moscow", new Date("2026-12-18T09:00:00.000Z")), null);
    assert.equal(quietUntilFromPrefs(null, null, new Date("2026-12-18T20:00:00.000Z")), null);
    // Без пояса — Москва.
    assert.deepEqual(
      quietUntilFromPrefs(prefs, null, new Date("2026-12-18T20:00:00.000Z")),
      new Date("2026-12-19T05:00:00.000Z")
    );
  });
});
