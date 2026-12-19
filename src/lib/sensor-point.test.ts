import assert from "node:assert/strict";
import test from "node:test";

import { readFileSync } from "node:fs";

import { pickPointSigner, pickSensorDocuments, pickSensorSigner, sensorRowKeys } from "./sensor-point";

// Аудит 2026-11-01: показание холодильника точки А уходило в первый
// попавшийся документ организации (журнал точки Б), подписывал любой
// руководитель.

const coldConfig = (equipmentIds: string[]) => ({
  equipment: equipmentIds.map((sourceEquipmentId, index) => ({ id: `row-${index}`, sourceEquipmentId })),
});

test("sensorRowKeys: строки холодильника по sourceEquipmentId или id", () => {
  assert.deepEqual(sensorRowKeys(coldConfig(["fridge-a", "fridge-b"]), "fridge-b", "equipment"), ["row-1"]);
  assert.deepEqual(sensorRowKeys({ equipment: [{ id: "fridge-a" }] }, "fridge-a", "equipment"), ["fridge-a"]);
  assert.deepEqual(sensorRowKeys({ rooms: [{ id: "r1", sourceEquipmentId: "fridge-a" }] }, "fridge-a", "rooms"), ["r1"]);
  assert.deepEqual(sensorRowKeys({ rooms: [{ id: "r1", sourceEquipmentId: "fridge-a" }] }, "fridge-a", "equipment"), []);
  assert.deepEqual(sensorRowKeys(null, "fridge-a", "equipment"), []);
});

test("pickSensorDocuments: документ чужой точки не выбирается, свой — да", () => {
  const docs = [
    { id: "doc-b", buildingId: "B", config: coldConfig(["fridge-b"]) },
    { id: "doc-a", buildingId: "A", config: coldConfig(["fridge-a"]) },
  ];
  const picked = pickSensorDocuments(docs, {
    pointId: "A",
    rowKeys: (doc) => sensorRowKeys(doc.config, "fridge-a", "equipment"),
  });
  assert.deepEqual(
    picked.map((item) => [item.doc.id, item.keys]),
    [["doc-a", ["row-0"]]],
  );
});

test("pickSensorDocuments: без строки оборудования — свой документ, затем общий", () => {
  const docs = [
    { id: "doc-b", buildingId: "B", config: {} },
    { id: "shared", buildingId: null, config: {} },
    { id: "doc-a", buildingId: "A", config: {} },
  ];
  const rowKeys = () => [] as string[];
  assert.deepEqual(pickSensorDocuments(docs, { pointId: "A", rowKeys }).map((item) => item.doc.id), ["doc-a"]);
  assert.deepEqual(
    pickSensorDocuments(docs.filter((doc) => doc.id !== "doc-a"), { pointId: "A", rowKeys }).map((item) => item.doc.id),
    ["shared"],
  );
  // Только документ чужой точки — показание никуда не пишем.
  assert.deepEqual(pickSensorDocuments([docs[0]], { pointId: "A", rowKeys }), []);
});

test("pickSensorDocuments: оборудование без точки — где оно в строках, иначе общий или единственный", () => {
  const docs = [
    { id: "doc-a", buildingId: "A", config: coldConfig(["shared-fridge"]) },
    { id: "doc-b", buildingId: "B", config: coldConfig(["shared-fridge"]) },
    { id: "doc-c", buildingId: "C", config: coldConfig(["other"]) },
  ];
  const rowKeys = (doc: (typeof docs)[number]) => sensorRowKeys(doc.config, "shared-fridge", "equipment");
  assert.deepEqual(pickSensorDocuments(docs, { pointId: null, rowKeys }).map((item) => item.doc.id), ["doc-a", "doc-b"]);
  // Точки выключены: один общий документ — как раньше.
  assert.deepEqual(
    pickSensorDocuments([{ id: "only", buildingId: null, config: {} }], { pointId: null, rowKeys: () => [] }).map((item) => item.doc.id),
    ["only"],
  );
  // Несколько документов точек без строки оборудования — не угадываем.
  assert.deepEqual(pickSensorDocuments(docs, { pointId: null, rowKeys: () => [] }), []);
});

test("pickPointSigner: руководитель точки документа, без точки — вся организация", () => {
  const users = [
    { id: "mgr-b", role: "manager", buildingIds: ["B"] },
    { id: "cook-a", role: "cook", buildingIds: ["A"] },
    { id: "chef-a", role: "head_chef", buildingIds: ["A"] },
  ];
  assert.equal(pickPointSigner(users, "A")?.id, "chef-a");
  assert.equal(pickPointSigner(users, "B")?.id, "mgr-b");
  assert.equal(pickPointSigner(users, null)?.id, "mgr-b");
  // На точке никого — запасной вариант по организации.
  assert.equal(pickPointSigner(users, "C")?.id, "mgr-b");
});

test("pickPointSigner: наблюдатель и контроль-группа запись датчика не подписывают", () => {
  const users = [
    { id: "obs-a", role: "manager", buildingIds: ["A"], permissionPreset: "observer" },
    { id: "ctl-a", role: "head_chef", buildingIds: ["A"], permissionPreset: "control_group" },
    { id: "cook-a", role: "cook", buildingIds: ["A"], permissionPreset: null },
    { id: "mgr-b", role: "manager", buildingIds: ["B"], permissionPreset: null },
  ];
  assert.equal(pickPointSigner(users, "A")?.id, "cook-a");
  // На точке остались только «смотрящие» — берём пишущего по организации.
  assert.equal(pickPointSigner(users.slice(0, 2).concat(users[3]), "A")?.id, "mgr-b");
  assert.equal(pickPointSigner(users.slice(0, 2), "A"), null);
});

test("pickSensorSigner: ответственный документа подписывает, если может писать (AC14)", () => {
  const users = [
    { id: "chef", role: "manager", buildingIds: ["A"] },
    { id: "resp", role: "cook", buildingIds: ["A"] },
  ];
  assert.equal(pickSensorSigner(users, { responsibleUserId: "resp", buildingId: "A" })?.id, "resp");
  assert.equal(pickSensorSigner(users, { responsibleUserId: null, buildingId: "A" })?.id, "chef");
});

test("pickSensorSigner: ответственный «только смотрит», в архиве или не в списке — человек точки", () => {
  const base = [{ id: "chef", role: "manager", buildingIds: ["A"] }];
  for (const responsible of [
    { id: "resp", role: "manager", buildingIds: ["A"], permissionPreset: "observer" },
    { id: "resp", role: "manager", buildingIds: ["A"], permissionPreset: "control_group" },
    { id: "resp", role: "cook", buildingIds: ["A"], archivedAt: new Date("2026-12-01") },
    { id: "resp", role: "cook", buildingIds: ["A"], isActive: false },
    { id: "resp", role: "cook", buildingIds: ["A"], isRoot: true },
  ]) {
    assert.equal(pickSensorSigner([...base, responsible], { responsibleUserId: "resp", buildingId: "A" })?.id, "chef", JSON.stringify(responsible));
  }
  // Ответственного нет среди живых сотрудников (выборка без архива) — тоже точка.
  assert.equal(pickSensorSigner(base, { responsibleUserId: "archived-resp", buildingId: "A" })?.id, "chef");
});

test("внешний API датчиков: подписант из живых сотрудников через pickSensorSigner", () => {
  const source = readFileSync("src/app/api/external/sensors/route.ts", "utf8");
  assert.match(source, /where:\s*\{\s*organizationId:\s*orgId,\s*\.\.\.ORG_SIGNER_WHERE\s*\}/);
  assert.match(source, /pickSensorSigner\(orgUsers,\s*\{\s*responsibleUserId:\s*doc\.responsibleUserId/);
});
