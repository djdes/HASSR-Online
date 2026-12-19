import test from "node:test";
import assert from "node:assert/strict";

import {
  attendanceCell,
  attendanceEntryData,
  attendancePositionLabel,
  buildAttendancePlan,
  mergeAttendanceShift,
  withAttendancePositions,
  type AttendanceShiftRow,
} from "@/lib/attendance-journal";
import { hygieneV2View } from "@/lib/hygiene-v2";
import { isEntryDataEmpty } from "@/lib/hygiene-document";

test("две явки за день: обе должности, ранний приход, открытая смена остаётся открытой", () => {
  let day = mergeAttendanceShift(null, { hours: null, position: "Повар", startTime: "09:10" });
  day = mergeAttendanceShift(day, { hours: null, position: "Бармен", startTime: "08:05" });
  day = mergeAttendanceShift(day, { hours: null, position: "повар", startTime: null });
  assert.deepEqual(day, { hours: null, positions: ["Повар", "Бармен"], startTime: "08:05" });
  const closed = mergeAttendanceShift(day, { hours: 4.5, position: "", startTime: "07:00" });
  assert.deepEqual(closed, { hours: 4.5, positions: ["Повар", "Бармен"], startTime: "07:00" });
  assert.equal(mergeAttendanceShift({ hours: 20, positions: [], startTime: null }, { hours: 10 }).hours, 24);
});

const shift = (userId: string, dateKey: string, positions: string[], buildingId: string | null = "b1", startTime: string | null = "08:00"): AttendanceShiftRow => ({
  userId,
  buildingId,
  dateKey,
  positions,
  startTime,
});

test("план дня: сегодня — только открывшие явку, прошлый день — без явки не работал", () => {
  const plan = buildAttendancePlan({
    buildingId: "b1",
    dateKeys: ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"],
    todayKey: "2026-12-19",
    shifts: [
      shift("anna", "2026-12-18", ["Повар"]),
      shift("anna", "2026-12-19", ["Повар", "Бармен"], "b1", "09:00"),
      shift("anna", "2026-12-19", ["Кассир"], "b2", "07:00"),
      shift("boris", "2026-12-19", ["Официант"], "b2"),
    ],
    coveredBuilding: () => true,
  });
  // Будущее не планируется.
  assert.equal(plan.has("2026-12-20"), false);
  // 17-го у организации нет ни одной явки — загрузка не прошла: прежнее поведение.
  assert.deepEqual(attendanceCell(plan, "anna", "2026-12-17"), { kind: "fallback" });
  assert.deepEqual(attendanceCell(plan, "anna", "2026-12-18"), { kind: "present", positions: ["Повар"], startTime: "08:00" });
  assert.deepEqual(attendanceCell(plan, "boris", "2026-12-18"), { kind: "absent" });
  // Сегодня: явка только на своём объекте; Борис на другом — ещё может открыть.
  assert.deepEqual(attendanceCell(plan, "anna", "2026-12-19"), {
    kind: "present",
    positions: ["Повар", "Бармен"],
    startTime: "09:00",
  });
  assert.deepEqual(attendanceCell(plan, "boris", "2026-12-19"), { kind: "skip" });
  // Без плана — прежнее поведение.
  assert.deepEqual(attendanceCell(undefined, "anna", "2026-12-19"), { kind: "fallback" });
});

test("документ без объекта: явки на всех объектах склеиваются", () => {
  const plan = buildAttendancePlan({
    buildingId: null,
    dateKeys: ["2026-12-19"],
    todayKey: "2026-12-19",
    shifts: [shift("anna", "2026-12-19", ["Повар"], "b1", "09:00"), shift("anna", "2026-12-19", ["Кассир"], "b2", "07:00")],
    coveredBuilding: () => true,
  });
  assert.deepEqual(attendanceCell(plan, "anna", "2026-12-19"), {
    kind: "present",
    positions: ["Повар", "Кассир"],
    startTime: "07:00",
  });
});

test("объект, который не ведётся по явкам, остаётся на графике", () => {
  const plan = buildAttendancePlan({
    buildingId: "b9",
    dateKeys: ["2026-12-18", "2026-12-19"],
    todayKey: "2026-12-19",
    shifts: [shift("anna", "2026-12-18", ["Повар"], "b1")],
    coveredBuilding: () => false,
  });
  assert.deepEqual(attendanceCell(plan, "anna", "2026-12-18"), { kind: "fallback" });
  assert.deepEqual(attendanceCell(plan, "anna", "2026-12-19"), { kind: "fallback" });
});

test("отметка по явке — как самоотметка по QR: подписи, «Здоров», должности", () => {
  const hygiene = attendanceEntryData("hygiene", { positions: ["Повар", "Бармен"], startTime: "08:05" });
  assert.equal(hygiene.status, "healthy");
  assert.equal(hygiene.temperatureAbove37, false);
  assert.equal(hygiene.source, "iiko");
  assert.equal(hygiene.confirmedAt, "08:05");
  assert.deepEqual(hygiene.positions, ["Повар", "Бармен"]);
  assert.equal(isEntryDataEmpty(hygiene), false);
  // Бланк Приложения №1 видит подписи сотрудника.
  const view = hygieneV2View(hygiene);
  assert.equal(view.declared, true);
  assert.deepEqual(view.signatures, { temperature: true, infection: true, respiratorySkin: true });

  const health = attendanceEntryData("health_check", { positions: [], startTime: null });
  assert.equal(health.signed, true);
  assert.equal(health.measures, null);
  assert.equal("positions" in health, false);
  assert.equal("confirmedAt" in health, false);
});

test("должность строки — должности явок периода через запятую", () => {
  assert.equal(
    attendancePositionLabel([
      { data: { positions: ["Повар"] } },
      { data: { status: "day_off" } },
      { data: { positions: ["Бармен", "повар"] } },
    ]),
    "Повар, Бармен",
  );
  assert.equal(attendancePositionLabel([{ data: { status: "healthy" } }]), null);
  const users = withAttendancePositions(
    [
      { id: "anna", positionTitle: "Повар" },
      { id: "boris", positionTitle: "Официант" },
    ],
    [
      { employeeId: "anna", data: { positions: ["Повар"] } },
      { employeeId: "anna", data: { positions: ["Бармен"] } },
    ],
  );
  assert.deepEqual(users, [
    { id: "anna", positionTitle: "Повар, Бармен" },
    { id: "boris", positionTitle: "Официант" },
  ]);
});

test("явки iiko: открытая смена без ухода, две должности за день и время прихода", async () => {
  const { iikoAttendanceToTimesheet } = await import("@/lib/supply/iiko-attendance");
  const parsed = iikoAttendanceToTimesheet({
    from: "2026-12-19",
    to: "2026-12-19",
    employees: [{ id: "e1", name: "Иванова Анна" }] as never,
    roles: [
      { id: "r1", code: null, name: "Повар", deleted: false },
      { id: "r2", code: null, name: "Бармен", deleted: false },
    ],
    departments: [],
    attendances: [
      { id: "a1", employeeId: "e1", roleId: "r1", departmentId: null, departmentName: null, dateFrom: "2026-12-19T09:10:00", dateTo: "2026-12-19T13:10:00", type: null },
      { id: "a2", employeeId: "e1", roleId: "r2", departmentId: null, departmentName: null, dateFrom: "2026-12-19T14:00:00", dateTo: null, type: null },
    ],
  });
  const rows = parsed.months[0].rows.map((row) => ({ position: row.position, hours: row.days["19"], start: row.starts?.["19"] }));
  assert.deepEqual(rows, [
    { position: "Повар", hours: 4, start: "09:10" },
    // Открытая явка: часов ещё нет, но смена есть — с должностью и приходом.
    { position: "Бармен", hours: null, start: "14:00" },
  ]);
  // Склейка дня, как в автозагрузке: обе должности, ранний приход.
  let day = null as ReturnType<typeof mergeAttendanceShift> | null;
  for (const row of rows) day = mergeAttendanceShift(day, { hours: row.hours ?? null, position: row.position, startTime: row.start });
  assert.deepEqual(day, { hours: 4, positions: ["Повар", "Бармен"], startTime: "09:10" });
});

test("бланк Приложения №1: должность строки — должности явки этого дня", async () => {
  const { buildHygieneV2Rows } = await import("@/lib/hygiene-v2");
  const rows = buildHygieneV2Rows({
    employees: [{ id: "anna", name: "Иванова А.", position: "Повар" }],
    dateKeys: ["2026-12-18", "2026-12-19"],
    entries: [
      { employeeId: "anna", dateKey: "2026-12-18", data: { status: "healthy", confirmations: { temperature: true, infection: true, respiratorySkin: true } } },
      { employeeId: "anna", dateKey: "2026-12-19", data: attendanceEntryData("hygiene", { positions: ["Повар", "Бармен"], startTime: "09:00" }) },
    ],
  });
  assert.deepEqual(rows.map((row) => [row.dateKey, row.position, row.temperature]), [
    ["2026-12-18", "Повар", "✓"],
    ["2026-12-19", "Повар, Бармен", "✓"],
  ]);
});

test("спецрежим: «Журналы по явкам iiko» — только руками и только с автозаполнением", async () => {
  const { AUTOMATION_OFF, AUTOMATION_ALL_ON, attendanceFillOn, parseJournalControls, specialModeDialogPreset } =
    await import("@/lib/journal-controls");
  assert.equal(AUTOMATION_ALL_ON.attendanceFill, false);
  assert.equal(specialModeDialogPreset(AUTOMATION_OFF).attendanceFill, false);
  assert.equal(specialModeDialogPreset(AUTOMATION_OFF).autoFill, true);
  const on = { automation: { ...AUTOMATION_ALL_ON, attendanceFill: true } };
  assert.equal(attendanceFillOn(on), true);
  assert.equal(attendanceFillOn({ automation: { ...on.automation, autoFill: false } }), false);
  assert.equal(attendanceFillOn({ automation: { ...on.automation, enabled: false } }), false);
  assert.equal(parseJournalControls({ automation: { enabled: true, autoFill: true } }).automation.attendanceFill, false);
  assert.equal(
    parseJournalControls({ automation: { enabled: true, autoFill: true, attendanceFill: true } }).automation.attendanceFill,
    true,
  );
});

test("сбой загрузки явок: текст руководителю — про журналы, только если они ведутся по явкам", async () => {
  const { attendanceImportAlertText } = await import("@/lib/attendance-journal");
  const journals = attendanceImportAlertText({ journals: true, at: "10:30" });
  assert.equal(journals.title, "Не загрузились явки iiko");
  assert.match(journals.label, /гигиенический журнал и журнал здоровья/);
  assert.match(journals.hint, /10:30/);
  const plain = attendanceImportAlertText({ journals: false, at: "10:30" });
  assert.doesNotMatch(plain.label, /журнал/);
  assert.match(plain.label, /табель/);
});
