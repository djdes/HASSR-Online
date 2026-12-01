import assert from "node:assert/strict";
import test from "node:test";

import {
  officeAddLeaderHref,
  resolveStaffAddIntent,
  resolveStaffEditTarget,
  staffEditHref,
} from "@/lib/staff-page-intent";

/*
 * Страница «Офис» открывает окна страницы сотрудников по адресу (2026-12-01):
 * `?add=` — добавить человека (в офис, на объект или руководителя на всю
 * компанию), `?edit=` — правка руководителя, на которого нажали.
 */

const BUILDINGS = [
  { id: "office", kind: "office" },
  { id: "p1", kind: "point" },
];

test("?add= офиса — «Руководство» в офисе; объекта — «Сотрудники» на объекте", () => {
  assert.deepEqual(resolveStaffAddIntent("office", BUILDINGS), { categoryKey: "management", buildingIds: ["office"] });
  assert.deepEqual(resolveStaffAddIntent("p1", BUILDINGS), { categoryKey: "staff", buildingIds: ["p1"] });
});

test("?add=leader — «Руководство» на всю компанию, без места (и в компании без объектов)", () => {
  assert.deepEqual(resolveStaffAddIntent("leader", BUILDINGS), { categoryKey: "management", buildingIds: [] });
  assert.deepEqual(resolveStaffAddIntent("leader", []), { categoryKey: "management", buildingIds: [] });
});

test("чужое, удалённое или пустое ?add= — окно не открывается", () => {
  assert.equal(resolveStaffAddIntent("other-org-point", BUILDINGS), null);
  assert.equal(resolveStaffAddIntent("", BUILDINGS), null);
  assert.equal(resolveStaffAddIntent(null, BUILDINGS), null);
  assert.equal(resolveStaffAddIntent(undefined, BUILDINGS), null);
});

test("«Добавить» на «Офисе»: при офисе — в офис, без офиса — руководитель на всю компанию", () => {
  assert.equal(officeAddLeaderHref("office"), "/settings/users?place=office&add=office");
  assert.equal(officeAddLeaderHref(null), "/settings/users?place=all&add=leader");
  // Ссылка и страница сотрудников понимают друг друга: обе открывают «Руководство».
  const withOffice = new URL(officeAddLeaderHref("office"), "https://wesetup.test");
  assert.deepEqual(resolveStaffAddIntent(withOffice.searchParams.get("add"), BUILDINGS), {
    categoryKey: "management",
    buildingIds: ["office"],
  });
  const withoutOffice = new URL(officeAddLeaderHref(null), "https://wesetup.test");
  assert.deepEqual(resolveStaffAddIntent(withoutOffice.searchParams.get("add"), []), {
    categoryKey: "management",
    buildingIds: [],
  });
});

test("карточка руководителя ведёт в его окно правки; id экранируется", () => {
  assert.equal(staffEditHref("u 1&x"), "/settings/users?place=all&edit=u%201%26x");
  const url = new URL(staffEditHref("u 1&x"), "https://wesetup.test");
  // `place=all` — шапка не уходит на объект и не прячет человека офиса из списка.
  assert.equal(url.searchParams.get("place"), "all");
  assert.equal(resolveStaffEditTarget(url.searchParams.get("edit"), [{ id: "u 1&x" }])?.id, "u 1&x");
});

test("?edit= открывает только человека из списка, видимого руководителю", () => {
  const visible = [
    { id: "u1", name: "Анна" },
    { id: "u2", name: "Борис" },
  ];
  assert.equal(resolveStaffEditTarget("u2", visible), visible[1]);
  assert.equal(resolveStaffEditTarget("other-point-person", visible), null);
  assert.equal(resolveStaffEditTarget(null, visible), null);
  assert.equal(resolveStaffEditTarget("", visible), null);
});
