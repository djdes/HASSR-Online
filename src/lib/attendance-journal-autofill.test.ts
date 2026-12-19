import test from "node:test";
import assert from "node:assert/strict";

import { buildAttendancePlan } from "@/lib/attendance-journal";
import { applyStaffJournalAutoFill } from "@/lib/staff-journal-autofill";

type Row = { documentId: string; employeeId: string; date: Date; data: Record<string, unknown> };

/** Минимальная БД автозаполнения: ростер, пустые графики, запись строк. */
function fakeDb(roster: string[], options: { qrAdmission?: boolean; hygieneV2?: boolean } = {}) {
  const created: Row[] = [];
  const updated: { id: string; data: Record<string, unknown> }[] = [];
  const db = {
    user: {
      findMany: async (args: { where?: { id?: { in?: string[] } } }) =>
        roster
          .filter((id) => !args.where?.id?.in || args.where.id.in.includes(id))
          .map((id) => ({ id, weeklyDaysOff: [] })),
    },
    staffWorkOffDay: { findMany: async () => [] },
    staffVacation: { findMany: async () => [] },
    staffSickLeave: { findMany: async () => [] },
    organization: { findUnique: async () => ({ healthQrRequired: options.qrAdmission === true }) },
    journalDocument: { findUnique: async () => ({ config: options.hygieneV2 ? { hygieneFormVersion: 2 } : {} }) },
    journalDocumentEntry: {
      createMany: async ({ data }: { data: Row[] }) => {
        created.push(...data);
        return { count: data.length };
      },
      update: async ({ where, data }: { where: { id: string }; data: { data: Record<string, unknown> } }) => {
        updated.push({ id: where.id, data: data.data });
        return {};
      },
    },
  };
  return { db: db as unknown as Parameters<typeof applyStaffJournalAutoFill>[0], created, updated };
}

const plan = buildAttendancePlan({
  buildingId: "b1",
  dateKeys: ["2000-01-01", "2000-01-02"],
  todayKey: "2000-01-02",
  shifts: [
    { userId: "anna", buildingId: "b1", dateKey: "2000-01-01", positions: ["Повар"], startTime: "08:00" },
    { userId: "anna", buildingId: "b1", dateKey: "2000-01-02", positions: ["Повар", "Бармен"], startTime: "07:55" },
  ],
  coveredBuilding: () => true,
});

function byKey(rows: Row[]) {
  return new Map(rows.map((row) => [`${row.employeeId}:${row.date.toISOString().slice(0, 10)}`, row.data]));
}

test("гигиена по явкам: вышедший отмечен с должностями, вчера без явки — выходной, сегодня без явки — пусто", async () => {
  const { db, created } = fakeDb(["anna", "boris"]);
  const result = await applyStaffJournalAutoFill(db, {
    documentId: "doc",
    organizationId: "org",
    templateCode: "hygiene",
    employeeIds: ["anna", "boris"],
    dateKeys: ["2000-01-01", "2000-01-02"],
    entries: [],
    attendance: plan,
  });
  const rows = byKey(created);
  assert.equal(result.created, 3);
  assert.equal(rows.get("anna:2000-01-02")?.status, "healthy");
  assert.deepEqual(rows.get("anna:2000-01-02")?.positions, ["Повар", "Бармен"]);
  assert.equal(rows.get("anna:2000-01-02")?.confirmedAt, "07:55");
  assert.deepEqual(rows.get("boris:2000-01-01"), { status: "day_off", temperatureAbove37: null });
  // Борис ещё может открыть явку сегодня — ячейку не трогаем.
  assert.equal(rows.has("boris:2000-01-02"), false);
});

test("журнал здоровья по явкам: подпись только у вышедших, у остальных пусто", async () => {
  const { db, created } = fakeDb(["anna", "boris"]);
  await applyStaffJournalAutoFill(db, {
    documentId: "doc",
    organizationId: "org",
    templateCode: "health_check",
    employeeIds: ["anna", "boris"],
    dateKeys: ["2000-01-01", "2000-01-02"],
    entries: [],
    attendance: plan,
  });
  const rows = byKey(created);
  assert.deepEqual([...rows.keys()].sort(), ["anna:2000-01-01", "anna:2000-01-02"]);
  assert.equal(rows.get("anna:2000-01-01")?.signed, true);
  assert.deepEqual(rows.get("anna:2000-01-01")?.positions, ["Повар"]);
});

test("явка — самоотметка: пишется и при допуске по QR, и в новой форме гигиены", async () => {
  const { db, created } = fakeDb(["anna", "boris"], { qrAdmission: true, hygieneV2: true });
  await applyStaffJournalAutoFill(db, {
    documentId: "doc",
    organizationId: "org",
    templateCode: "hygiene",
    employeeIds: ["anna", "boris"],
    dateKeys: ["2000-01-02"],
    entries: [],
    attendance: plan,
  });
  const rows = byKey(created);
  assert.equal(rows.get("anna:2000-01-02")?.source, "iiko");
  assert.equal(rows.has("boris:2000-01-02"), false);
});

test("ручная и QR-отметка не перетираются, пустая ячейка дозаполняется", async () => {
  const { db, created, updated } = fakeDb(["anna", "boris"]);
  await applyStaffJournalAutoFill(db, {
    documentId: "doc",
    organizationId: "org",
    templateCode: "hygiene",
    employeeIds: ["anna", "boris"],
    dateKeys: ["2000-01-01"],
    entries: [
      { id: "e1", employeeId: "anna", date: new Date("2000-01-01T00:00:00.000Z"), data: { status: "sick_leave" } },
      { id: "e2", employeeId: "boris", date: new Date("2000-01-01T00:00:00.000Z"), data: { _autoSeeded: true } },
    ],
    attendance: plan,
  });
  assert.equal(created.length, 0);
  assert.deepEqual(updated, [{ id: "e2", data: { status: "day_off", temperatureAbove37: null } }]);
});

test("без плана явок — прежнее автозаполнение по графику", async () => {
  const { db, created } = fakeDb(["anna", "boris"]);
  await applyStaffJournalAutoFill(db, {
    documentId: "doc",
    organizationId: "org",
    templateCode: "hygiene",
    employeeIds: ["anna", "boris"],
    dateKeys: ["2000-01-02"],
    entries: [],
  });
  const rows = byKey(created);
  assert.deepEqual(rows.get("boris:2000-01-02"), { status: "healthy", temperatureAbove37: false });
});
