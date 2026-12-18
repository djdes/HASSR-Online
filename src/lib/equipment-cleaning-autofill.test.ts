import assert from "node:assert/strict";
import test from "node:test";

import {
  applyEquipmentCleaningAutoFill,
  buildEquipmentCleaningDayRows,
  equipmentCleaningFillFromKey,
  isEquipmentCleaningDayOff,
  pickEquipmentCleaningSample,
} from "@/lib/equipment-cleaning-autofill";
import { emptyEquipmentCleaningRow } from "@/lib/equipment-cleaning-document";

function row(washDate: string, washTime: string, equipmentName: string, extra: Record<string, unknown> = {}) {
  return emptyEquipmentCleaningRow({
    washDate,
    washTime,
    equipmentName,
    detergentName: "КС115",
    detergentConcentration: "1",
    rinseTemperature: "65",
    washerUserId: "u-washer",
    washerName: "Мойщица",
    controllerUserId: "u-boss",
    controllerName: "Мастер",
    ...extra,
  });
}

test("образец — последний день с мойками не позже сегодня", () => {
  const sample = pickEquipmentCleaningSample(
    [
      { employeeId: "a", date: new Date(), data: row("2026-12-10", "09:00", "котел 1") },
      { employeeId: "a", date: new Date(), data: row("2026-12-14", "15:55", "котел 2") },
      { employeeId: "a", date: new Date(), data: row("2026-12-14", "15:54", "котел 1") },
      { employeeId: "a", date: new Date(), data: row("2026-12-20", "10:00", "будущее") },
      { employeeId: "a", date: new Date(), data: row("2026-12-14", "16:00", "") },
    ],
    "2026-12-14"
  );
  assert.equal(sample?.dateKey, "2026-12-14");
  assert.deepEqual(sample?.rows.map((r) => r.data.equipmentName), ["котел 1", "котел 2"]);
});

test("строки дня копируют образец, время сдвинуто одним сдвигом, порядок сохранён", () => {
  const sample = {
    dateKey: "2026-12-14",
    rows: [
      { employeeId: "u", data: row("2026-12-14", "15:54", "котел 1", { rinseTemperature: "75" }) },
      { employeeId: "u", data: row("2026-12-14", "15:55", "котел 2") },
    ],
  };
  const day = buildEquipmentCleaningDayRows(sample, "2026-12-02", "doc1");
  assert.equal(day.length, 2);
  assert.ok(day.every((r) => r.data.washDate === "2026-12-02"));
  assert.deepEqual(day.map((r) => r.data.equipmentName), ["котел 1", "котел 2"]);
  assert.ok(day[0].data.washTime < day[1].data.washTime);
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  assert.ok(Math.abs(toMin(day[0].data.washTime) - toMin("15:54")) <= 15);
  // Температура не ниже образца и не больше чем на 2 °C выше.
  assert.ok(Number(day[0].data.rinseTemperature) >= 75 && Number(day[0].data.rinseTemperature) <= 77);
  assert.equal(day[0].data.detergentName, "КС115");
  // Детерминированно.
  assert.deepEqual(buildEquipmentCleaningDayRows(sample, "2026-12-02", "doc1"), day);
});

test("одна минута у одного сотрудника разводится, чтобы не нарушить уникальность", () => {
  const sample = {
    dateKey: "2026-12-14",
    rows: [
      { employeeId: "u", data: row("2026-12-14", "10:00", "котел 1") },
      { employeeId: "u", data: row("2026-12-14", "10:00", "котел 2") },
    ],
  };
  const day = buildEquipmentCleaningDayRows(sample, "2026-12-03", "doc");
  assert.notEqual(day[0].data.washTime, day[1].data.washTime);
});

test("выходные и закрытые дни пропускаются, выходной по табелю — нет", () => {
  assert.equal(isEquipmentCleaningDayOff("2026-12-12", undefined), true); // сб
  assert.equal(isEquipmentCleaningDayOff("2026-12-13", undefined), true); // вс
  assert.equal(isEquipmentCleaningDayOff("2026-12-14", undefined), false); // пн
  assert.equal(isEquipmentCleaningDayOff("2026-12-14", { userIds: [], source: "closed" }), true);
  assert.equal(isEquipmentCleaningDayOff("2026-12-12", { userIds: ["u"], source: "timesheet" }), false);
});

test("начало заполнения — начало периода, но не раньше первого числа месяца", () => {
  assert.equal(equipmentCleaningFillFromKey("2026-12-01", "2026-12-14"), "2026-12-01");
  assert.equal(equipmentCleaningFillFromKey("2026-01-01", "2026-12-14"), "2026-12-01");
  assert.equal(equipmentCleaningFillFromKey("2026-12-11", "2026-12-14"), "2026-12-11");
});

test("заполняет пустые рабочие дни по образцу, заполненные и выходные не трогает", async () => {
  const entries = [
    { employeeId: "u-washer", date: new Date(), data: row("2026-12-14", "15:54", "котел 1") },
    { employeeId: "u-washer", date: new Date(), data: row("2026-12-14", "15:55", "котел 2") },
    { employeeId: "u-washer", date: new Date(), data: row("2026-12-09", "09:00", "котел 1") },
  ];
  const createdRows: Array<{ date: Date; data: { washDate: string } }> = [];
  const db = {
    journalDocumentEntry: {
      findMany: async () => entries,
      createMany: async ({ data }: { data: typeof createdRows }) => {
        createdRows.push(...data);
        return { count: data.length };
      },
    },
    journalDocument: { findFirst: async () => null },
    user: { findMany: async () => [{ id: "u-washer" }] },
  };
  const result = await applyEquipmentCleaningAutoFill(db as never, {
    document: { id: "doc", organizationId: "org", buildingId: null, dateFrom: new Date("2026-12-01") },
    fromKey: "2026-12-01",
    toKey: "2026-12-14",
    todayKey: "2026-12-14",
  });
  assert.equal(result.sampleDateKey, "2026-12-14");
  // 1–14 декабря: 10 будних дней, из них 9-е и 14-е уже заполнены.
  assert.equal(result.filledDays, 8);
  assert.equal(result.skippedFilled, 2);
  assert.equal(result.skippedOff, 4);
  assert.equal(result.created, 16);
  const days = new Set(createdRows.map((r) => r.data.washDate));
  assert.ok(!days.has("2026-12-05") && !days.has("2026-12-09") && !days.has("2026-12-14"));
  assert.ok(days.has("2026-12-01") && days.has("2026-12-11"));
});

test("без записей образца нет — ничего не создаётся", async () => {
  const db = {
    journalDocumentEntry: { findMany: async () => [], createMany: async () => ({ count: 0 }) },
    journalDocument: { findFirst: async () => null },
    user: { findMany: async () => [] },
  };
  const result = await applyEquipmentCleaningAutoFill(db as never, {
    document: { id: "doc", organizationId: "org", buildingId: null, dateFrom: new Date("2026-12-01") },
    fromKey: "2026-12-01",
    toKey: "2026-12-14",
    todayKey: "2026-12-14",
  });
  assert.equal(result.sampleDateKey, null);
  assert.equal(result.created, 0);
});

test("контролёр образца: наблюдатель и ушедший в новые дни не переходят, контроль-группа остаётся (2026-12-18)", async () => {
  const entries = [
    { employeeId: "u-washer", date: new Date(), data: row("2026-12-14", "15:55", "котел 2") },
    {
      employeeId: "u-washer",
      date: new Date(),
      data: row("2026-12-14", "16:10", "котел 3", { controllerUserId: "u-ctl", controllerName: "Контроль" }),
    },
    {
      employeeId: "u-washer",
      date: new Date(),
      // Ушёл из организации: запрос живых людей его не вернёт.
      data: row("2026-12-14", "16:30", "котел 4", { controllerUserId: "u-gone", controllerName: "Ушедший" }),
    },
  ];
  const createdRows: Array<{
    data: { controllerUserId: string | null; controllerName: string; washerUserId: string | null; equipmentName?: string };
  }> = [];
  const db = {
    journalDocumentEntry: {
      findMany: async () => entries,
      createMany: async ({ data }: { data: typeof createdRows }) => {
        createdRows.push(...data);
        return { count: data.length };
      },
    },
    journalDocument: { findFirst: async () => null },
    user: {
      findMany: async () => [
        { id: "u-washer", permissionPreset: null, isRoot: false },
        { id: "u-boss", permissionPreset: "observer", isRoot: false },
        { id: "u-ctl", permissionPreset: "control_group", isRoot: false },
      ],
    },
  };
  await applyEquipmentCleaningAutoFill(db as never, {
    document: { id: "doc", organizationId: "org", buildingId: null, dateFrom: new Date("2026-12-01") },
    fromKey: "2026-12-01",
    toKey: "2026-12-12",
    todayKey: "2026-12-14",
  });
  assert.ok(createdRows.length > 0);
  const controllers = new Set(createdRows.map((created) => created.data.controllerUserId));
  assert.deepEqual([...controllers].sort(), [null, "u-ctl"].sort());
  for (const created of createdRows) {
    if (created.data.controllerUserId === null) assert.equal(created.data.controllerName, "");
    else assert.equal(created.data.controllerName, "Контроль");
    assert.equal(created.data.washerUserId, "u-washer");
  }
});
