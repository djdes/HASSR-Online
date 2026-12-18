import assert from "node:assert/strict";
import test from "node:test";

import {
  evaluateObserverRequest,
  OBSERVER_DEFAULT_SECTIONS,
  OBSERVER_READ_ONLY_CODE,
  OBSERVER_READ_ONLY_ERROR,
  observerHomeHref,
  observerSectionAllowsPath,
  parseObserverSections,
  resolveObserverSections,
  sessionObserverSections,
  observerPresetEffects,
  observerSectionsInput,
} from "@/lib/observer-access";

/**
 * «Наблюдатель» (владелец, 2026-12-16): без возможности изменений, видит
 * выбранные разделы сайта — заданные роли целиком или конкретному человеку.
 */

const journalsOnly = ["journals"] as const;

test("разделы по умолчанию — журналы, производственный контроль, мониторинг", () => {
  assert.deepEqual(OBSERVER_DEFAULT_SECTIONS, ["journals", "productionControl", "monitoring"]);
});

test("список разделов: только известные ключи, пустой — не список", () => {
  assert.deepEqual(parseObserverSections(["staff", "bogus", "staff", 7]), ["staff"]);
  assert.equal(parseObserverSections([]), null);
  assert.equal(parseObserverSections(["bogus"]), null);
  assert.equal(parseObserverSections(null), null);
  assert.equal(parseObserverSections("journals"), null);
});

test("свои разделы человека важнее роли, роль важнее умолчания", () => {
  assert.deepEqual(resolveObserverSections(["staff", "bogus"], ["journals"]), ["staff"]);
  assert.deepEqual(resolveObserverSections(null, ["journals"]), ["journals"]);
  assert.deepEqual(resolveObserverSections([], ["journals"]), ["journals"]);
  assert.deepEqual(resolveObserverSections(null, null), [...OBSERVER_DEFAULT_SECTIONS]);
});

test("изменения запрещены: API и отправка страниц", () => {
  for (const [method, pathname] of [
    ["POST", "/api/journal-documents/doc1/entries"],
    ["PUT", "/api/users/u1"],
    ["PATCH", "/api/positions/p1"],
    ["DELETE", "/api/staff/u1"],
    ["POST", "/journals/hygiene"],
  ] as const) {
    const verdict = evaluateObserverRequest({ method, pathname, sections: journalsOnly });
    assert.equal(verdict.action, "deny", `${method} ${pathname}`);
    if (verdict.action === "deny") {
      assert.equal(verdict.status, 403);
      assert.equal(verdict.error, OBSERVER_READ_ONLY_ERROR);
      assert.equal(verdict.code, OBSERVER_READ_ONLY_CODE);
    }
  }
  assert.equal(OBSERVER_READ_ONLY_ERROR, "Наблюдатель только смотрит — изменения недоступны");
  assert.equal(OBSERVER_READ_ONLY_CODE, "observer_read_only");
});

test("своё — можно: пароль, язык, вход и выход, уведомления, привязка Telegram", () => {
  for (const pathname of [
    "/api/auth/signout",
    "/api/me/theme",
    "/api/profile/locale",
    "/api/security/password",
    "/api/webauthn/register",
    "/api/notifications/telegram",
    "/api/support",
    "/api/feedback",
    "/api/nps",
    "/api/mini/session",
    "/api/mini/login",
    "/api/mini/link-telegram",
    "/api/mini/link-telegram-phone",
    "/api/mini/unlink-tg",
  ]) {
    assert.deepEqual(evaluateObserverRequest({ method: "POST", pathname, sections: journalsOnly }), { action: "allow" }, pathname);
  }
  // Похожий, но чужой адрес не проходит.
  assert.equal(evaluateObserverRequest({ method: "POST", pathname: "/api/profile/complete", sections: journalsOnly }).action, "deny");
});

test("своё устройство: пуш-уведомления приложения и отметка офлайн-режима — можно (ревью 2026-12-16)", () => {
  for (const [method, pathname] of [["POST", "/api/mobile/devices"], ["DELETE", "/api/mobile/devices"], ["POST", "/api/offline/heartbeat"]]) {
    assert.deepEqual(evaluateObserverRequest({ method, pathname, sections: journalsOnly }), { action: "allow" }, pathname);
  }
  // Свой аккаунт удалить можно (требование магазинов приложений, 2026-12-17):
  // владельца маршрут отправляет к удалению компании, а оно закрыто.
  assert.equal(evaluateObserverRequest({ method: "POST", pathname: "/api/account/delete", sections: journalsOnly }).action, "allow");
  // Анкета заведения переписывает организацию — нельзя.
  assert.equal(evaluateObserverRequest({ method: "POST", pathname: "/api/profile/complete", sections: journalsOnly }).action, "deny");
});

test("чтение API разрешено", () => {
  assert.deepEqual(evaluateObserverRequest({ method: "GET", pathname: "/api/team", sections: journalsOnly }), { action: "allow" });
  assert.deepEqual(evaluateObserverRequest({ method: "HEAD", pathname: "/api/journal-documents/x", sections: journalsOnly }), { action: "allow" });
});

test("страницы: свой раздел открыт, чужой — уводит на первый свой", () => {
  assert.deepEqual(evaluateObserverRequest({ method: "GET", pathname: "/journals/hygiene", sections: journalsOnly }), { action: "allow" });
  assert.deepEqual(evaluateObserverRequest({ method: "GET", pathname: "/settings/users", sections: journalsOnly }), {
    action: "redirect",
    location: "/journals",
  });
  assert.deepEqual(evaluateObserverRequest({ method: "GET", pathname: "/home", sections: journalsOnly }), {
    action: "redirect",
    location: "/journals",
  });
  assert.deepEqual(evaluateObserverRequest({ method: "GET", pathname: "/monitoring", sections: ["staff", "monitoring"] }), { action: "allow" });
});

test("свои страницы и страницы без раздела не закрываются", () => {
  assert.deepEqual(evaluateObserverRequest({ method: "GET", pathname: "/settings/security", sections: journalsOnly }), { action: "allow" });
  assert.deepEqual(evaluateObserverRequest({ method: "GET", pathname: "/settings/notifications", sections: journalsOnly }), { action: "allow" });
  assert.deepEqual(evaluateObserverRequest({ method: "GET", pathname: "/mini", sections: journalsOnly }), { action: "allow" });
  assert.deepEqual(evaluateObserverRequest({ method: "GET", pathname: "/some-unknown-page", sections: journalsOnly }), { action: "allow" });
});

test("домашняя страница наблюдателя — первый его раздел и никогда не /home", () => {
  assert.equal(observerHomeHref(["journals"]), "/journals");
  assert.equal(observerHomeHref(["staff"]), "/team");
  assert.equal(observerHomeHref(["monitoring", "journals"]), "/monitoring");
  for (const section of ["company", "office", "points", "productionControl", "checklists", "billing", "settings", "more", "news", "inspection"] as const) {
    const href = observerHomeHref([section]);
    assert.ok(href.startsWith("/") && href !== "/home", `${section}: ${href}`);
    assert.ok(observerSectionAllowsPath([section], href), `${section}: ${href} belongs to the section`);
  }
  assert.equal(observerHomeHref([]), "/journals");
});

test("принадлежность пути разделу", () => {
  assert.equal(observerSectionAllowsPath(["journals"], "/journals/hygiene/documents/d1"), true);
  assert.equal(observerSectionAllowsPath(["journals"], "/team"), false);
  assert.equal(observerSectionAllowsPath(["staff"], "/team"), true);
  assert.equal(observerSectionAllowsPath(["journals"], "/home"), false);
});

test("сессия: разделы есть только у наблюдателя без входа «как руководство»", () => {
  const base = { userSections: ["staff"], orgSections: ["journals"] };
  assert.deepEqual(sessionObserverSections({ ...base, permissionPreset: "observer" }), ["staff"]);
  assert.deepEqual(
    sessionObserverSections({ userSections: null, orgSections: null, permissionPreset: "observer" }),
    ["journals", "productionControl", "monitoring"],
  );
  assert.equal(sessionObserverSections({ ...base, permissionPreset: "cook" }), null);
  assert.equal(sessionObserverSections({ ...base, permissionPreset: null }), null);
  assert.equal(sessionObserverSections({ ...base, permissionPreset: "observer", isRoot: true }), null);
  // Партнёр в кабинете клиента и администратор платформы «Войти» — пресет у них admin.
  assert.equal(sessionObserverSections({ ...base, permissionPreset: "observer", elevated: true }), null);
});

test("форма разделов: только известные ключи и хотя бы один, иначе отказ", () => {
  assert.deepEqual(observerSectionsInput(["staff", "journals", "staff"]), ["staff", "journals"]);
  assert.equal(observerSectionsInput([]), null);
  assert.equal(observerSectionsInput(["journals", "nope"]), null);
  assert.equal(observerSectionsInput("journals"), null);
});

test("смена роли: наблюдатель — свои разделы и QR выключен, уход из наблюдателя — QR обратно", () => {
  assert.deepEqual(observerPresetEffects({ from: null, to: "observer", sections: ["staff"] }), {
    observerSections: ["staff"],
    qrAccess: false,
  });
  // «Как у роли» — свои разделы стираются.
  assert.deepEqual(observerPresetEffects({ from: "observer", to: "observer", sections: null }), {
    observerSections: null,
    qrAccess: false,
  });
  // Разделы не прислали — не трогаем.
  assert.deepEqual(observerPresetEffects({ from: "cook", to: "observer" }), { qrAccess: false });
  assert.deepEqual(observerPresetEffects({ from: "observer", to: "cook", sections: ["staff"] }), {
    observerSections: null,
    qrAccess: true,
  });
  assert.deepEqual(observerPresetEffects({ from: "cook", to: null }), {});
});

test("смена роли: контроль-группа сама не заполняет — QR выключен, уход — QR обратно", () => {
  assert.deepEqual(observerPresetEffects({ from: null, to: "control_group" }), { qrAccess: false });
  assert.deepEqual(observerPresetEffects({ from: "observer", to: "control_group" }), {
    observerSections: null,
    qrAccess: false,
  });
  assert.deepEqual(observerPresetEffects({ from: "control_group", to: null }), { qrAccess: true });
  assert.deepEqual(observerPresetEffects({ from: "control_group", to: "observer" }), { qrAccess: false });
});

test("маршрут смены роли применяет правила наблюдателя, разделы роли — только администратору", async () => {
  const { readFileSync } = await import("node:fs");
  const preset = readFileSync("src/app/api/staff/[id]/preset/route.ts", "utf8");
  assert.match(preset, /observerSectionsInput\(body\.sections\)/);
  assert.match(preset, /observerPresetEffects\(/);
  assert.match(preset, /observer_sections_required/);
  const role = readFileSync("src/app/api/settings/role-presets/observer-sections/route.ts", "utf8");
  assert.match(role, /hasCapability\(session\.user, "admin\.full"\)/);
  assert.match(role, /observerSectionsInput\(/);
});
