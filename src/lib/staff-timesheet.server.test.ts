import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { db } from "@/lib/db";
import { applyTimesheetCell, fillTimesheetWeekdays, setTimesheetCell, TimesheetError } from "@/lib/staff-timesheet.server";

/**
 * Табель сотрудников платформы (2026-11-26): правка ячейки читала месяц,
 * меняла одну ячейку и писала все значения обратно без блокировки — быстрая
 * правка второй ячейки затирала первую. Теперь — под блокировкой строки месяца.
 */

function fakeTimesheetDb() {
  const months = new Map<string, { id: string; values: unknown }>();
  const locks = new Map<string, Promise<void>>();
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const key = (personId: string, month: string) => `${personId}|${month}`;
  let seq = 0;
  const tx = (held: Array<() => void>) => ({
    staffTimesheetMonth: {
      async createMany(args: { data: Array<{ personId: string; month: string; values: unknown }>; skipDuplicates?: boolean }) {
        await tick();
        let count = 0;
        for (const row of args.data) {
          const k = key(row.personId, row.month);
          if (months.has(k)) {
            assert.ok(args.skipDuplicates);
            continue;
          }
          months.set(k, { id: `m${++seq}`, values: clone(row.values) });
          count += 1;
        }
        return { count };
      },
      async findUnique(args: { where: { personId_month: { personId: string; month: string } } }) {
        await tick();
        const row = months.get(key(args.where.personId_month.personId, args.where.personId_month.month));
        return row ? clone(row) : null;
      },
      async update(args: { where: { personId_month: { personId: string; month: string } }; data: { values: unknown } }) {
        await tick();
        const row = months.get(key(args.where.personId_month.personId, args.where.personId_month.month));
        assert.ok(row);
        row.values = clone(args.data.values);
        return row;
      },
    },
    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      assert.match(strings.join("?"), /FROM "StaffTimesheetMonth" WHERE "personId" = \? AND month = \? FOR UPDATE/);
      const k = key(String(values[0]), String(values[1]));
      while (locks.has(k)) await locks.get(k);
      let release!: () => void;
      locks.set(k, new Promise<void>((resolve) => (release = resolve)));
      held.push(() => {
        locks.delete(k);
        release();
      });
      return [];
    },
  });
  const transaction = async (fn: (client: unknown) => Promise<unknown>) => {
    const held: Array<() => void> = [];
    try {
      return await fn(tx(held));
    } finally {
      for (const release of held) release();
    }
  };
  return { months, transaction, key };
}

const originalTransaction = db.$transaction;
const originalPerson = db.staffTimesheetPerson.findUnique;
afterEach(() => {
  db.$transaction = originalTransaction;
  db.staffTimesheetPerson.findUnique = originalPerson;
});

describe("setTimesheetCell", () => {
  it("две быстрые правки разных ячеек не теряют друг друга", async () => {
    const fake = fakeTimesheetDb();
    db.$transaction = fake.transaction as unknown as typeof db.$transaction;
    db.staffTimesheetPerson.findUnique = (async () => ({ id: "p-1" })) as unknown as typeof db.staffTimesheetPerson.findUnique;
    await Promise.all([
      setTimesheetCell({ personId: "p-1", month: "2026-11", key: "3", raw: "8" }),
      setTimesheetCell({ personId: "p-1", month: "2026-11", key: "4", raw: "6" }),
      setTimesheetCell({ personId: "p-1", month: "2026-11", key: "p1", raw: "1500" }),
    ]);
    assert.deepEqual(fake.months.get(fake.key("p-1", "2026-11"))?.values, { "3": 8, "4": 6, p1: 1500 });
  });
  it("«Заполнить будни» и правка ячейки одновременно — обе остаются", async () => {
    const fake = fakeTimesheetDb();
    db.$transaction = fake.transaction as unknown as typeof db.$transaction;
    db.staffTimesheetPerson.findUnique = (async () => ({ id: "p-1" })) as unknown as typeof db.staffTimesheetPerson.findUnique;
    // 2026-11-01 — воскресенье, 2026-11-02 — понедельник.
    await Promise.all([
      fillTimesheetWeekdays({ personId: "p-1", month: "2026-11", hours: 8, lastDay: 3 }),
      setTimesheetCell({ personId: "p-1", month: "2026-11", key: "1", raw: "Б" }),
    ]);
    const values = fake.months.get(fake.key("p-1", "2026-11"))?.values as Record<string, unknown>;
    assert.equal(values["1"], "Б");
    assert.equal(values["2"], 8);
    assert.equal(values["3"], 8);
  });
});

describe("applyTimesheetCell", () => {
  it("ставит, очищает и проверяет ячейки как раньше", () => {
    assert.deepEqual(applyTimesheetCell({ "1": 8 }, "2", "7,5"), { "1": 8, "2": 7.5 });
    assert.deepEqual(applyTimesheetCell({ "1": 8 }, "1", ""), {});
    assert.deepEqual(applyTimesheetCell({ p2: 500 }, "p2", "0"), {});
    assert.throws(() => applyTimesheetCell({}, "32", "8"), TimesheetError);
    assert.throws(() => applyTimesheetCell({}, "p1", "много"), TimesheetError);
  });
});
