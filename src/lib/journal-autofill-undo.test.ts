/**
 * Откат автозаполнения («выключить и убрать заполненное») не должен
 * стирать то, что люди записали после прогона: QR-декларацию гигиены,
 * допуск руководителя, правку клетки на сайте, отметку уборки.
 *
 * Запуск: node --import tsx --test src/lib/journal-autofill-undo.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  AUTO_FILL_UNDO_KEY,
  carryAutoFillUndo,
  forgetAutoFillMatrixCell,
  readAutoFillUndo,
  recordAutoFillUndo,
  revertAutoFill,
  snapshotBeforeAutoFill,
} from "@/lib/journal-autofill-undo";

// ---------------------------------------------------------------------------
// In-memory Prisma: ровно те запросы, что делает модуль отката.
// ---------------------------------------------------------------------------

type Row = {
  id: string;
  documentId: string;
  employeeId: string;
  date: Date;
  data: unknown;
  createdAt: Date;
  updatedAt: Date;
  verificationStatus: string | null;
};

const DOC = "doc-1";
const DAY = "2026-11-20";
const DAY_DATE = new Date(`${DAY}T00:00:00.000Z`);

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

function createFakeDb(initial: { config: unknown; rows?: Row[] }) {
  let clock = Date.parse("2026-11-20T05:00:00.000Z");
  // Каждая запись — через минуту после предыдущей.
  const tick = () => new Date((clock += 60_000));
  const state = {
    config: clone(initial.config) as unknown,
    rows: new Map<string, Row>((initial.rows ?? []).map((row) => [row.id, { ...row }])),
  };

  const matchesId = (row: Row, where: Record<string, unknown>): boolean => {
    if (where.documentId !== undefined && row.documentId !== where.documentId) return false;
    const id = where.id as unknown;
    if (typeof id === "string" && row.id !== id) return false;
    if (id && typeof id === "object" && "in" in (id as object)) {
      if (!((id as { in: string[] }).in.includes(row.id))) return false;
    }
    const date = where.date as { in?: Date[] } | undefined;
    if (date?.in && !date.in.some((d) => d.getTime() === row.date.getTime())) return false;
    if (where.updatedAt instanceof Date && row.updatedAt.getTime() !== where.updatedAt.getTime()) {
      return false;
    }
    if (Array.isArray(where.OR)) {
      return (where.OR as Record<string, unknown>[]).some((part) => matchesId(row, part));
    }
    return true;
  };

  const db = {
    journalDocumentEntry: {
      async findMany(args: { where: Record<string, unknown> }) {
        return [...state.rows.values()]
          .filter((row) => matchesId(row, args.where))
          .map((row) => ({ ...row, data: clone(row.data) }));
      },
      async deleteMany(args: { where: Record<string, unknown> }) {
        let count = 0;
        for (const row of [...state.rows.values()]) {
          if (matchesId(row, args.where)) {
            state.rows.delete(row.id);
            count += 1;
          }
        }
        return { count };
      },
      async updateMany(args: { where: Record<string, unknown>; data: { data: unknown } }) {
        let count = 0;
        for (const row of state.rows.values()) {
          if (matchesId(row, args.where)) {
            row.data = clone(args.data.data);
            row.updatedAt = tick();
            count += 1;
          }
        }
        return { count };
      },
      async update(args: { where: { id: string }; data: { data: unknown } }) {
        const row = state.rows.get(args.where.id);
        if (!row) throw new Error("not found");
        row.data = clone(args.data.data);
        row.updatedAt = tick();
        return row;
      },
    },
    journalDocument: {
      async findUnique() {
        return { config: clone(state.config) };
      },
      async update(args: { data: { config: unknown } }) {
        state.config = clone(args.data.config);
        return { id: DOC };
      },
    },
  };

  return {
    db: db as never,
    state,
    /** Строка, которую «завело автозаполнение». */
    insert(id: string, data: unknown, employeeId = "u1") {
      const now = tick();
      state.rows.set(id, {
        id,
        documentId: DOC,
        employeeId,
        date: DAY_DATE,
        data: clone(data),
        createdAt: now,
        updatedAt: now,
        verificationStatus: null,
      });
    },
    /** Запись поверх строки (человек или следующий прогон). */
    write(id: string, data: unknown) {
      const row = state.rows.get(id);
      if (!row) throw new Error(`no row ${id}`);
      row.data = clone(data);
      row.updatedAt = tick();
    },
    setConfig(config: unknown) {
      state.config = clone(config);
    },
  };
}

/** Один прогон автозаполнения с журналом отката, как в движке. */
async function autoFillRun(
  fake: ReturnType<typeof createFakeDb>,
  mutate: () => void | Promise<void>
) {
  const before = await snapshotBeforeAutoFill(fake.db, {
    documentId: DOC,
    dateKeys: [DAY],
    config: fake.state.config,
  });
  await mutate();
  await recordAutoFillUndo(fake.db, {
    documentId: DOC,
    dateKeys: [DAY],
    before,
    configAfter: fake.state.config,
  });
}

const HEALTHY = { status: "healthy", temperatureAbove37: false };
const SEEDED = { _autoSeeded: true };

async function revert(fake: ReturnType<typeof createFakeDb>) {
  return revertAutoFill(fake.db, { documentId: DOC, config: fake.state.config });
}

// ---------------------------------------------------------------------------
// AC1: строки
// ---------------------------------------------------------------------------

test("откат: нетронутая строка автозаполнения удаляется", async () => {
  const fake = createFakeDb({ config: {} });
  await autoFillRun(fake, () => fake.insert("e1", HEALTHY));

  const result = await revert(fake);
  assert.equal(result.removed, 1);
  assert.equal(fake.state.rows.has("e1"), false);
  assert.equal(readAutoFillUndo(fake.state.config), null);
});

test("откат: QR-декларация сотрудника в строке автозаполнения остаётся", async () => {
  const fake = createFakeDb({ config: {} });
  await autoFillRun(fake, () => fake.insert("e1", HEALTHY));
  const declared = {
    ...HEALTHY,
    confirmations: { noSymptoms: true },
    source: "qr",
    confirmedAt: "09:15",
  };
  fake.write("e1", declared);

  const result = await revert(fake);
  assert.equal(result.removed, 0);
  assert.equal(result.kept, 1);
  assert.deepEqual(fake.state.rows.get("e1")?.data, declared);
});

test("откат: правка клетки на сайте (без служебных меток) тоже остаётся", async () => {
  const fake = createFakeDb({ config: {} });
  await autoFillRun(fake, () => fake.insert("e1", { temperatures: { f1: 3 } }));
  fake.write("e1", { temperatures: { f1: 5 } });

  await revert(fake);
  assert.deepEqual(fake.state.rows.get("e1")?.data, { temperatures: { f1: 5 } });
});

test("откат: проверяющий одобрил строку как есть — строку не удаляем", async () => {
  const fake = createFakeDb({ config: {} });
  await autoFillRun(fake, () => fake.insert("e1", HEALTHY));
  fake.state.rows.get("e1")!.verificationStatus = "approved";

  const result = await revert(fake);
  assert.equal(result.removed, 0);
  assert.ok(fake.state.rows.has("e1"));
});

test("откат: заполненная заготовка возвращается, если после прогона её не трогали", async () => {
  const fake = createFakeDb({ config: {} });
  fake.insert("e1", SEEDED);
  await autoFillRun(fake, () => fake.write("e1", HEALTHY));

  const result = await revert(fake);
  assert.equal(result.restored, 1);
  assert.deepEqual(fake.state.rows.get("e1")?.data, SEEDED);
});

test("откат: допуск руководителя в заполненной заготовке остаётся", async () => {
  const fake = createFakeDb({ config: {} });
  fake.insert("e1", SEEDED);
  await autoFillRun(fake, () => fake.write("e1", HEALTHY));
  const admitted = { ...HEALTHY, verification: { result: "admitted", by: "m1" } };
  fake.write("e1", admitted);

  const result = await revert(fake);
  assert.equal(result.restored, 0);
  assert.deepEqual(fake.state.rows.get("e1")?.data, admitted);
});

test("откат: человек правил между прогонами — возвращаем его состояние, а не болванку", async () => {
  const fake = createFakeDb({ config: {} });
  await autoFillRun(fake, () => fake.insert("e1", { temperatures: { f1: 3 } }));
  // Человек поправил, следующий прогон дописал новый холодильник.
  fake.write("e1", { temperatures: { f1: 5 } });
  await autoFillRun(fake, () => fake.write("e1", { temperatures: { f1: 5, f2: 4 } }));

  const result = await revert(fake);
  assert.equal(result.removed, 0);
  assert.deepEqual(fake.state.rows.get("e1")?.data, { temperatures: { f1: 5 } });
});

test("откат: два прогона без людей — строка удаляется целиком", async () => {
  const fake = createFakeDb({ config: {} });
  await autoFillRun(fake, () => fake.insert("e1", { temperatures: { f1: 3 } }));
  await autoFillRun(fake, () => fake.write("e1", { temperatures: { f1: 3, f2: 4 } }));

  const result = await revert(fake);
  assert.equal(result.removed, 1);
  assert.equal(fake.state.rows.has("e1"), false);
});

// ---------------------------------------------------------------------------
// AC1: старые логи (без отпечатков)
// ---------------------------------------------------------------------------

function legacyConfig(log: Record<string, unknown>) {
  return { [AUTO_FILL_UNDO_KEY]: { at: "2026-11-20T05:00:30.000Z", ...log } };
}

test("старый лог: строку, которую после создания не меняли, удаляем", async () => {
  const fake = createFakeDb({ config: {} });
  fake.insert("e1", HEALTHY);
  fake.setConfig(legacyConfig({ createdEntryIds: ["e1"], changedEntries: [] }));

  const result = await revert(fake);
  assert.equal(result.removed, 1);
});

test("старый лог: строку, изменённую после создания, оставляем", async () => {
  const fake = createFakeDb({ config: {} });
  fake.insert("e1", HEALTHY);
  fake.write("e1", { ...HEALTHY, temperatureAbove37: true });
  fake.setConfig(legacyConfig({ createdEntryIds: ["e1"], changedEntries: [] }));

  const result = await revert(fake);
  assert.equal(result.removed, 0);
  assert.equal(result.kept, 1);
  assert.ok(fake.state.rows.has("e1"));
});

test("старый лог: изменённую строку не откатываем (не знаем, кто писал последним)", async () => {
  const fake = createFakeDb({ config: {} });
  fake.insert("e1", HEALTHY);
  fake.setConfig(legacyConfig({ createdEntryIds: [], changedEntries: [{ id: "e1", data: SEEDED }] }));

  const result = await revert(fake);
  assert.equal(result.restored, 0);
  assert.deepEqual(fake.state.rows.get("e1")?.data, HEALTHY);
});

test("старый лог: prevMatrix не накатывается поверх текущей матрицы", async () => {
  const fake = createFakeDb({
    config: legacyConfig({ createdEntryIds: [], changedEntries: [], prevMatrix: {} }),
  });
  fake.setConfig({
    ...(fake.state.config as object),
    matrix: { room1: { [DAY]: "T" } },
  });

  await revert(fake);
  const config = fake.state.config as { matrix: unknown };
  assert.deepEqual(config.matrix, { room1: { [DAY]: "T" } });
  assert.equal(readAutoFillUndo(config), null);
});

// ---------------------------------------------------------------------------
// AC1: матрица уборки
// ---------------------------------------------------------------------------

test("матрица: снимаем только клетки, где стоит то, что поставило автозаполнение", async () => {
  const fake = createFakeDb({
    config: { matrix: { room1: { "2026-11-19": "G" }, room2: {} } },
  });
  await autoFillRun(fake, () => {
    fake.setConfig({
      matrix: {
        room1: { "2026-11-19": "G", [DAY]: "T" },
        room2: { [DAY]: "T" },
        __cleaning_signature__: { [DAY]: "auto:uid:u1" },
      },
    });
  });
  // Уборщица отметила room2 вручную по-своему.
  const config = fake.state.config as { matrix: Record<string, Record<string, string>> };
  config.matrix.room2[DAY] = "G";

  const result = await revert(fake);
  const after = fake.state.config as { matrix: Record<string, Record<string, string>> };
  assert.deepEqual(after.matrix.room1, { "2026-11-19": "G" });
  assert.deepEqual(after.matrix.room2, { [DAY]: "G" });
  assert.equal(after.matrix.__cleaning_signature__, undefined);
  assert.equal(result.kept, 1);
  assert.equal(readAutoFillUndo(after), null);
});

test("матрица: «было» помним с первого прогона", async () => {
  const fake = createFakeDb({ config: { matrix: { sig: { [DAY]: "auto:uid:u1" } } } });
  await autoFillRun(fake, () => fake.setConfig({
    ...(fake.state.config as object),
    matrix: { sig: { [DAY]: "auto:uid:u2" } },
  }));
  await autoFillRun(fake, () => fake.setConfig({
    ...(fake.state.config as object),
    matrix: { sig: { [DAY]: "auto:uid:u3" } },
  }));

  await revert(fake);
  const after = fake.state.config as { matrix: Record<string, Record<string, string>> };
  assert.deepEqual(after.matrix.sig, { [DAY]: "auto:uid:u1" });
});

// ---------------------------------------------------------------------------
// AC1: гонка «прочитал → удалил»
// ---------------------------------------------------------------------------

test("откат не удаляет строку, если её переписали между чтением и удалением", async () => {
  const fake = createFakeDb({ config: {} });
  await autoFillRun(fake, () => fake.insert("e1", HEALTHY));
  const entries = (fake.db as unknown as {
    journalDocumentEntry: { findMany: (args: never) => Promise<unknown> };
  }).journalDocumentEntry;
  const original = entries.findMany;
  entries.findMany = async (args: never) => {
    const rows = await original(args);
    // QR-отметка прилетела сразу после чтения.
    fake.write("e1", { ...HEALTHY, source: "qr" });
    return rows;
  };

  const result = await revert(fake);
  assert.equal(result.removed, 0);
  assert.ok(fake.state.rows.has("e1"));
});

// ---------------------------------------------------------------------------
// AC2: перенос лога при сохранении с сайта
// ---------------------------------------------------------------------------

test("carryAutoFillUndo: лог берётся из БД, копия клиента не в счёт", () => {
  const dbLog = { at: "2026-11-21T05:00:00.000Z", createdEntryIds: ["a"], changedEntries: [] };
  const staleLog = { at: "2026-11-01T05:00:00.000Z", createdEntryIds: [], changedEntries: [] };

  assert.deepEqual(
    carryAutoFillUndo({ [AUTO_FILL_UNDO_KEY]: dbLog }, { title: "x", [AUTO_FILL_UNDO_KEY]: staleLog }),
    { title: "x", [AUTO_FILL_UNDO_KEY]: dbLog }
  );
  assert.deepEqual(
    carryAutoFillUndo({ [AUTO_FILL_UNDO_KEY]: dbLog }, { title: "x" }),
    { title: "x", [AUTO_FILL_UNDO_KEY]: dbLog }
  );
  assert.deepEqual(carryAutoFillUndo({}, { title: "x", [AUTO_FILL_UNDO_KEY]: staleLog }), {
    title: "x",
  });
  const untouched = { title: "x" };
  assert.equal(carryAutoFillUndo({}, untouched), untouched);
});

// ---------------------------------------------------------------------------
// Проводка в маршрутах
// ---------------------------------------------------------------------------

test("откат пишет AuditLog в обоих путях, PATCH документа переносит лог из БД", () => {
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
  const revertRoute = read("src/app/api/organizations/auto-journals/revert/route.ts");
  const staffRoute = read("src/app/api/journal-documents/[id]/staff/route.ts");
  const patchRoute = read("src/app/api/journal-documents/[id]/route.ts");

  for (const source of [revertRoute, staffRoute]) {
    assert.match(source, /recordAuditLog\(\{[\s\S]*?action: "journal\.autofill\.revert"/);
  }
  assert.match(revertRoute, /kept,\s*\n\s*\}\);/);
  assert.match(patchRoute, /data\.config = carryAutoFillUndo\(previousConfig, data\.config\)/);
});

test("уборка подтверждена в TasksFlow по плановой «Т» — откат клетку не снимает", async () => {
  const fake = createFakeDb({ config: { matrix: { pair1: {} } } });
  await autoFillRun(fake, () => fake.setConfig({ matrix: { pair1: { [DAY]: "T" } } }));
  // Адаптер TasksFlow (pairs): клетка уже «T», матрица не меняется.
  const confirmed = forgetAutoFillMatrixCell(fake.state.config, "pair1", DAY);
  assert.ok(confirmed);
  fake.setConfig({ ...(fake.state.config as object), [AUTO_FILL_UNDO_KEY]: confirmed });
  assert.equal(forgetAutoFillMatrixCell(fake.state.config, "pair1", DAY), null);

  await revert(fake);
  const after = fake.state.config as { matrix: Record<string, Record<string, string>> };
  assert.equal(after.matrix.pair1[DAY], "T");

  const adapter = readFileSync(
    path.join(process.cwd(), "src/lib/tasksflow-adapters/cleaning.ts"),
    "utf8"
  );
  // Под блокировкой документа — от свежего конфига, прочитанного в ней.
  assert.match(adapter, /forgetAutoFillMatrixCell\(fresh, rowKey, todayKey\)/);
});

test("старый лог: строка в обоих списках считается один раз", async () => {
  const fake = createFakeDb({ config: {} });
  fake.insert("e1", HEALTHY);
  fake.write("e1", { ...HEALTHY, temperatureAbove37: true });
  fake.setConfig(
    legacyConfig({ createdEntryIds: ["e1"], changedEntries: [{ id: "e1", data: SEEDED }] })
  );

  const result = await revert(fake);
  assert.deepEqual(result, { removed: 0, restored: 0, kept: 1 });
});
