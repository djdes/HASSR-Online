import assert from "node:assert/strict";
import test from "node:test";

import { bypassesMaintenance, maintenanceCopy, renderMaintenanceHtml } from "./maintenance-mode";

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
