import assert from "node:assert/strict";
import test from "node:test";

import {
  MAINTENANCE_DEFAULT_LEAD,
  bypassesMaintenance,
  extendedTrialEnd,
  maintenanceCopy,
  maintenancePausedDays,
  normalizeCallbackPhone,
  renderMaintenanceHtml,
  staleReminderKey,
  telHref,
} from "./maintenance-mode";

test("обращение по имени и отчеству из полного ФИО", () => {
  assert.equal(maintenanceCopy("Муханов Антон Игоревич").greeting, "Уважаемый Антон Игоревич!");
  assert.equal(maintenanceCopy("Климова Олеся Петровна").greeting, "Уважаемая Олеся Петровна!");
});

test("без имени и с почтой вместо имени — нейтральное приветствие", () => {
  assert.equal(maintenanceCopy(null).greeting, "Добрый день!");
  assert.equal(maintenanceCopy("  ").greeting, "Добрый день!");
  assert.equal(maintenanceCopy("staff@x.local").greeting, "Добрый день!");
});

test("текст говорит о настройке аккаунта", () => {
  assert.match(maintenanceCopy("Муханов Антон Игоревич").lead, /ведётся настройка/);
});

test("ROOT, «Войти как» и партнёр экран не видят; сотрудник — видит", () => {
  assert.equal(bypassesMaintenance({ isRoot: true }), true);
  assert.equal(bypassesMaintenance({ actingAsOrganizationId: "org1" }), true);
  assert.equal(bypassesMaintenance({ partnerAccess: { partnerId: "p" } }), true);
  assert.equal(bypassesMaintenance({ isRoot: false, actingAsOrganizationId: null, partnerAccess: null }), false);
});

test("HTML для QR-журнала: телефоны ссылками и экранированное имя", () => {
  const html = renderMaintenanceHtml("Иванов <b>Иван</b> Иванович");
  assert.match(html, /href="tel:\+74951096543"/);
  assert.match(html, /data-testid="maintenance-screen"/);
  assert.doesNotMatch(html, /<b>Иван<\/b>/);
});

test("свой текст из карточки заменяет стандартный; пустой — стандартный", () => {
  assert.equal(maintenanceCopy("Муханов Антон Игоревич", "Переносим данные из 1С, к понедельнику всё будет").lead, "Переносим данные из 1С, к понедельнику всё будет");
  assert.equal(maintenanceCopy(null, "   ").lead, MAINTENANCE_DEFAULT_LEAD);
});

test("HTML QR-журнала: менеджер с телефоном и форма «Перезвоните мне»", () => {
  const html = renderMaintenanceHtml(null, {
    organizationId: "org_1",
    message: "Свой <текст>",
    manager: { name: "Алексей Петров", phone: "8 (916) 123-45-67" },
  });
  assert.match(html, /Свой &lt;текст&gt;/);
  assert.match(html, /Алексей Петров/);
  assert.match(html, /href="tel:\+79161234567"/);
  assert.match(html, /action="\/api\/maintenance\/callback"/);
  assert.match(html, /name="organizationId" value="org_1"/);
  // Без данных организации — без формы (старый вызов).
  assert.doesNotMatch(renderMaintenanceHtml(null), /<form/);
});

test("телефон для «Перезвоните мне»", () => {
  assert.equal(normalizeCallbackPhone("8 (916) 123-45-67"), "+79161234567");
  assert.equal(normalizeCallbackPhone("9161234567"), "+79161234567");
  assert.equal(normalizeCallbackPhone("+7 916 123 45 67"), "+79161234567");
  assert.equal(normalizeCallbackPhone("12345"), null);
  assert.equal(normalizeCallbackPhone(undefined), null);
  assert.equal(telHref("+7 (495) 109-65-43"), "+74951096543");
});

test("пауза пробного: дни настройки возвращаются, только если пробный шёл", () => {
  const started = new Date("2026-12-01T10:00:00Z");
  assert.equal(maintenancePausedDays(started, new Date("2026-12-01T10:00:00Z")), 0);
  assert.equal(maintenancePausedDays(started, new Date("2026-12-01T12:00:00Z")), 1);
  assert.equal(maintenancePausedDays(started, new Date("2026-12-04T09:00:00Z")), 3);
  const trialEnd = new Date("2026-12-10T00:00:00Z");
  assert.equal(extendedTrialEnd(trialEnd, started, 3)?.toISOString(), "2026-12-13T00:00:00.000Z");
  // Пробный кончился до включения режима (или клиент уже платит) — не продлеваем.
  assert.equal(extendedTrialEnd(new Date("2026-11-30T00:00:00Z"), started, 3), null);
  assert.equal(extendedTrialEnd(trialEnd, started, 0), null);
});

test("напоминание менеджеру: с 7-го дня, одна задача на неделю", () => {
  const started = new Date("2026-12-01T10:00:00Z");
  assert.equal(staleReminderKey("o", started, new Date("2026-12-07T10:00:00Z")), null);
  const week1 = staleReminderKey("o", started, new Date("2026-12-08T10:00:00Z"));
  assert.equal(week1, "maintenance-stale:o:2026-12-01:1");
  assert.equal(staleReminderKey("o", started, new Date("2026-12-14T09:00:00Z")), week1);
  assert.equal(staleReminderKey("o", started, new Date("2026-12-15T10:00:00Z")), "maintenance-stale:o:2026-12-01:2");
});
