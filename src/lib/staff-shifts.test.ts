import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { dateKeysBetween, isShiftDayClosed, loadShiftDays, pickShiftSigner, type ShiftUser } from "./staff-shifts";

const users: ShiftUser[] = [
  { id: "chef", name: "Кононов Сергей", positionTitle: "Шеф повар" },
  { id: "sous", name: "Попов Семен", positionTitle: "Су-шеф" },
  { id: "cook", name: "Бакунова Наталья", positionTitle: "Повар" },
  { id: "waiter", name: "Дубков Константин", positionTitle: "Официант" },
];

describe("pickShiftSigner", () => {
  it("ответственный на смене — подписывает он", () => {
    assert.equal(
      pickShiftSigner({ day: { userIds: ["cook", "chef"], source: "timesheet" }, responsibleUserId: "chef", users }),
      "chef"
    );
  });

  it("ответственный выходной по табелю — старший из тех, кто на смене", () => {
    assert.equal(
      pickShiftSigner({ day: { userIds: ["waiter", "cook", "sous"], source: "timesheet" }, responsibleUserId: "chef", users }),
      "sous"
    );
    assert.equal(
      pickShiftSigner({ day: { userIds: ["waiter", "cook"], source: "schedule" }, responsibleUserId: "chef", users }),
      "cook"
    );
  });

  it("смена неизвестна — как раньше, ответственный", () => {
    assert.equal(pickShiftSigner({ day: undefined, responsibleUserId: "chef", users }), "chef");
    assert.equal(pickShiftSigner({ day: { userIds: [], source: "unknown" }, responsibleUserId: "chef", users }), "chef");
  });

  it("наблюдатель и контроль-группа день не подписывают", () => {
    const readOnly: ShiftUser[] = [
      { id: "obs", name: "Абрамов Олег", positionTitle: "Шеф повар", permissionPreset: "observer" },
      { id: "ctl", name: "Белова Ирина", positionTitle: "Су-шеф", permissionPreset: "control_group" },
      ...users,
    ];
    assert.equal(
      pickShiftSigner({ day: { userIds: ["obs", "ctl", "waiter"], source: "timesheet" }, responsibleUserId: "chef", users: readOnly }),
      "waiter"
    );
    assert.equal(
      pickShiftSigner({ day: { userIds: ["obs", "ctl"], source: "timesheet" }, responsibleUserId: "chef", users: readOnly }),
      null
    );
  });

  it("никого на смене по табелю — подписать некому", () => {
    assert.equal(pickShiftSigner({ day: { userIds: [], source: "timesheet" }, responsibleUserId: "chef", users }), null);
  });
});

describe("isShiftDayClosed", () => {
  it("закрыт объект или по табелю никого", () => {
    assert.equal(isShiftDayClosed({ userIds: [], source: "closed" }), true);
    assert.equal(isShiftDayClosed({ userIds: [], source: "timesheet" }), true);
    assert.equal(isShiftDayClosed({ userIds: ["a"], source: "timesheet" }), false);
    assert.equal(isShiftDayClosed({ userIds: [], source: "unknown" }), false);
    assert.equal(isShiftDayClosed(undefined), false);
  });
});

type Row = Record<string, unknown>;
function fakeDb(data: { shifts?: Row[]; closed?: Row[]; users?: Row[]; offDays?: Row[] }) {
  const inRange = (date: Date, where: { gte: Date; lte: Date }) => date >= where.gte && date <= where.lte;
  return {
    staffShift: {
      findMany: async ({ where }: { where: { organizationId: string; date: { gte: Date; lte: Date } } }) =>
        (data.shifts ?? []).filter((row) => row.organizationId === where.organizationId && inRange(row.date as Date, where.date)),
    },
    buildingClosedDay: {
      findMany: async ({ where }: { where: { buildingId: string; date: { gte: Date; lte: Date } } }) =>
        (data.closed ?? []).filter((row) => row.buildingId === where.buildingId && inRange(row.date as Date, where.date)),
    },
    user: { findMany: async () => data.users ?? [] },
    staffWorkOffDay: { findMany: async () => data.offDays ?? [] },
    staffVacation: { findMany: async () => [] },
    staffSickLeave: { findMany: async () => [] },
  } as unknown as Parameters<typeof loadShiftDays>[0];
}

const d = (key: string) => new Date(`${key}T00:00:00.000Z`);

describe("loadShiftDays", () => {
  it("табель за месяц: на смене — только смены этого объекта; без смен — закрыт", async () => {
    const db = fakeDb({
      shifts: [
        { organizationId: "org", userId: "cook", buildingId: "kurum", date: d("2026-11-20") },
        { organizationId: "org", userId: "waiter", buildingId: "volk", date: d("2026-11-20") },
        { organizationId: "org", userId: "sous", buildingId: "kurum", date: d("2026-11-21") },
        { organizationId: "org", userId: "waiter", buildingId: "volk", date: d("2026-11-23") },
      ],
      users: [{ id: "cook", buildingIds: ["kurum"], weeklyDaysOff: [] }],
    });
    const days = await loadShiftDays(db, {
      organizationId: "org",
      buildingId: "kurum",
      dateKeys: ["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-24"],
    });
    assert.deepEqual(days.get("2026-11-20"), { userIds: ["cook"], source: "timesheet" });
    assert.deepEqual(days.get("2026-11-21"), { userIds: ["sous"], source: "timesheet" });
    assert.deepEqual(days.get("2026-11-22"), { userIds: [], source: "timesheet" });
    // После последнего дня табеля (23-е) — снова график.
    assert.deepEqual(days.get("2026-11-24"), { userIds: ["cook"], source: "schedule" });
  });

  it("объекта нет в табеле месяца — для него график, а не «закрыт»", async () => {
    const db = fakeDb({
      shifts: [{ organizationId: "org", userId: "waiter", buildingId: "volk", date: d("2026-11-25") }],
      users: [{ id: "cook", buildingIds: ["kurum"], weeklyDaysOff: [] }],
    });
    const days = await loadShiftDays(db, { organizationId: "org", buildingId: "kurum", dateKeys: ["2026-11-20"] });
    assert.deepEqual(days.get("2026-11-20"), { userIds: ["cook"], source: "schedule" });
  });

  it("отметка «объект закрыт» побеждает", async () => {
    const db = fakeDb({
      shifts: [{ organizationId: "org", userId: "cook", buildingId: "kurum", date: d("2026-11-20") }],
      closed: [{ buildingId: "kurum", date: d("2026-11-20") }],
    });
    const days = await loadShiftDays(db, { organizationId: "org", buildingId: "kurum", dateKeys: ["2026-11-20"] });
    assert.deepEqual(days.get("2026-11-20"), { userIds: [], source: "closed" });
  });

  it("без табеля — график: выходные отсеиваются, пусто — «неизвестно»", async () => {
    const db = fakeDb({
      users: [
        { id: "cook", buildingIds: ["kurum"], weeklyDaysOff: [] },
        { id: "sous", buildingIds: ["kurum"], weeklyDaysOff: [] },
      ],
      offDays: [{ userId: "sous", date: d("2026-12-20"), kind: "off" }],
    });
    const days = await loadShiftDays(db, { organizationId: "org", buildingId: "kurum", dateKeys: ["2026-12-20"] });
    assert.deepEqual(days.get("2026-12-20"), { userIds: ["cook"], source: "schedule" });

    const empty = await loadShiftDays(fakeDb({}), { organizationId: "org", buildingId: "kurum", dateKeys: ["2026-12-20"] });
    assert.deepEqual(empty.get("2026-12-20"), { userIds: [], source: "unknown" });
  });

  it("явки за 13–15 число: 1–12-е остаются на графике, а не «закрыты»", async () => {
    const db = fakeDb({
      shifts: [
        { organizationId: "org", userId: "cook", buildingId: "kurum", date: d("2026-12-13") },
        { organizationId: "org", userId: "sous", buildingId: "kurum", date: d("2026-12-15") },
      ],
      users: [{ id: "cook", buildingIds: ["kurum"], weeklyDaysOff: [] }],
    });
    const days = await loadShiftDays(db, {
      organizationId: "org",
      buildingId: "kurum",
      dateKeys: ["2026-12-10", "2026-12-13", "2026-12-14", "2026-12-15"],
    });
    assert.deepEqual(days.get("2026-12-10"), { userIds: ["cook"], source: "schedule" });
    assert.deepEqual(days.get("2026-12-13"), { userIds: ["cook"], source: "timesheet" });
    assert.deepEqual(days.get("2026-12-14"), { userIds: [], source: "timesheet" });
    assert.deepEqual(days.get("2026-12-15"), { userIds: ["sous"], source: "timesheet" });
  });

  it("dateKeysBetween", () => {
    assert.deepEqual(dateKeysBetween("2026-11-29", "2026-12-02"), ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
  });
});
