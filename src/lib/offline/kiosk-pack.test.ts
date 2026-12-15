import assert from "node:assert/strict";
import test from "node:test";

import { kioskOfflinePack, restrictOfflinePackToPoints } from "./kiosk-pack";
import type { OfflinePack, OfflinePackDocument, OfflinePackObject } from "./types";

function doc(id: string, buildingId: string | null, employeeIds: string[]): OfflinePackDocument {
  return {
    id,
    title: id,
    building: buildingId,
    buildingId,
    dateFrom: "2026-12-01",
    dateTo: "2026-12-31",
    perEmployee: false,
    rows: [],
    forms: {},
    employeeIds,
    history: {},
    todayCount: 0,
  };
}

function object(id: string, buildingId: string | null, employeeIds: string[]): OfflinePackObject {
  return {
    kind: "equipment",
    id,
    name: id,
    place: null,
    buildingId,
    token: `t-${id}`,
    fill: "temperature",
    temperature: { min: 2, max: 6 },
    humidity: null,
    photo: "off",
    employeeIds,
  };
}

const employee = (id: string) => ({ id, name: id, positionTitle: null, hasPin: true, pin: null, pinFp: null, isManagement: false });

const pack: OfflinePack = {
  version: 2,
  generatedAt: "2026-12-15T10:00:00.000Z",
  user: { id: "boss", name: "Планшет" },
  organization: { id: "org", name: "Кафе", timeZone: "Europe/Moscow", qrFillMode: "pin" },
  todayKey: "2026-12-15",
  employees: [employee("boss"), employee("cook-a"), employee("cook-b"), employee("all")],
  journals: [
    { code: "hygiene", name: "Гигиена", append: false, token: "j1", documents: [doc("h-a", "a", ["cook-a"]), doc("h-b", "b", ["cook-b"])] },
    { code: "fridge", name: "Холодильники", append: false, token: "j2", documents: [doc("f-common", null, ["all"])] },
    { code: "bar", name: "Бар", append: true, token: "j3", documents: [doc("bar-b", "b", ["cook-b"])] },
  ],
  objects: [object("fridge-a", "a", ["cook-a"]), object("fridge-b", "b", ["cook-b"]), object("common", null, ["all"])],
  point: { id: "b", name: "Бар" },
  points: [
    { id: "a", name: "Кухня", employeeIds: ["cook-a", "all"], disabledCodes: [] },
    { id: "b", name: "Бар", employeeIds: ["cook-b", "all"], disabledCodes: [] },
  ],
};

test("планшет объекта: только его точка, его документы и оборудование плюс общие", () => {
  const only = restrictOfflinePackToPoints(pack, ["a"]);
  assert.deepEqual(only.points.map((point) => point.id), ["a"]);
  assert.deepEqual(
    only.journals.map((journal) => [journal.code, journal.documents.map((document) => document.id)]),
    [
      ["hygiene", ["h-a"]],
      ["fridge", ["f-common"]],
    ],
  );
  assert.deepEqual(only.objects.map((item) => item.id), ["fridge-a", "common"]);
  // Объект из кабинета другой — на экране без связи показывается объект планшета.
  assert.deepEqual(only.point, { id: "a", name: "Кухня" });
  // Люди только этого объекта (и поручитель планшета).
  assert.deepEqual(only.employees.map((item) => item.id).sort(), ["all", "boss", "cook-a"]);
});

test("вся организация — пакет без изменений", () => {
  assert.equal(restrictOfflinePackToPoints(pack, []), pack);
  assert.equal(restrictOfflinePackToPoints(pack, [""]), pack);
});

test("несколько объектов — все их документы", () => {
  const both = restrictOfflinePackToPoints(pack, ["a", "b"]);
  assert.equal(both.journals.length, 3);
  assert.deepEqual(both.point, { id: "b", name: "Бар" });
});

test("пакет планшета помечен `kiosk`: экран без связи узнаёт планшет и его объекты", () => {
  const object = kioskOfflinePack(pack, { label: "Кухня у входа", pointIds: ["a", ""] });
  assert.deepEqual(object.kiosk, { label: "Кухня у входа", pointIds: ["a"] });
  assert.deepEqual(object.points.map((point) => point.id), ["a"]);
  const organization = kioskOfflinePack(pack, { label: "Планшет", pointIds: [] });
  assert.deepEqual(organization.kiosk, { label: "Планшет", pointIds: [] });
  assert.equal(organization.points.length, 2);
  assert.equal(organization.journals, pack.journals);
});

test("названия объектов планшета — для шапки экрана без связи, как на экране со связью", () => {
  const named = kioskOfflinePack(pack, { label: "Планшет", pointIds: ["a"], pointNames: ["Кафе на Ленина"] });
  assert.deepEqual(named.kiosk, { label: "Планшет", pointIds: ["a"], pointNames: ["Кафе на Ленина"] });
  // Журналы не разделены по объектам: точек в пакете нет, а название объекта есть.
  const shared = kioskOfflinePack({ ...pack, points: [] }, { label: "Планшет", pointIds: ["a"], pointNames: ["Кафе на Ленина"] });
  assert.deepEqual(shared.points, []);
  assert.deepEqual(shared.kiosk?.pointNames, ["Кафе на Ленина"]);
  // У планшета всей организации своих объектов нет — и названий тоже.
  const organization = kioskOfflinePack(pack, { label: "Планшет", pointIds: [], pointNames: ["лишнее"] });
  assert.deepEqual(organization.kiosk, { label: "Планшет", pointIds: [] });
});
