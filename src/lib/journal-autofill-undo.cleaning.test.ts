/**
 * Журнал уборки целиком через движок: две ночи автозаполнения, между ними
 * запись конфига через нормализатор (как адаптер TasksFlow и сохранение с
 * сайта), затем «выключить и убрать заполненное».
 *
 * Запуск: node --import tsx --test src/lib/journal-autofill-undo.cleaning.test.ts
 */
import assert from "node:assert/strict";
import test from "node:test";

import { normalizeCleaningDocumentConfig } from "@/lib/cleaning-document";
import { applyJournalAutoFill } from "@/lib/journal-autofill";
import { readAutoFillUndo, revertAutoFill } from "@/lib/journal-autofill-undo";

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function createCleaningDb(config: unknown) {
  const state = { config: clone(config) as unknown };
  const db = {
    room: { findMany: async () => [] },
    journalDocumentEntry: {
      findMany: async () => [],
      deleteMany: async () => ({ count: 0 }),
      updateMany: async () => ({ count: 0 }),
      update: async () => {
        throw new Error("no entries in this test");
      },
    },
    journalDocument: {
      findUnique: async () => ({ config: clone(state.config) }),
      update: async (args: { data: { config: unknown } }) => {
        state.config = clone(args.data.config);
        return {};
      },
    },
  };
  return { db: db as never, state };
}

/** Ночной прогон. `loadedConfig` — конфиг, который крон прочитал в начале прохода. */
function night(
  fake: ReturnType<typeof createCleaningDb>,
  dateKey: string,
  loadedConfig: unknown = fake.state.config
) {
  return applyJournalAutoFill(fake.db, {
    document: {
      id: "doc-1",
      organizationId: "org-1",
      buildingId: null,
      templateCode: "cleaning",
      config: loadedConfig,
      responsibleUserId: null,
      responsibleTitle: null,
      dateFrom: new Date("2026-11-01T00:00:00.000Z"),
      dateTo: new Date("2026-11-30T00:00:00.000Z"),
    },
    dateKeys: [dateKey],
    recordUndo: true,
  });
}

/** Отметка человека через нормализатор — так пишут TasksFlow и сайт. */
function humanMark(fake: ReturnType<typeof createCleaningDb>, dateKey: string, value: string) {
  const config = normalizeCleaningDocumentConfig(fake.state.config);
  config.matrix.room1 = { ...(config.matrix.room1 ?? {}), [dateKey]: value };
  config.marks = config.matrix;
  fake.state.config = clone(config);
}

const matrixOf = (config: unknown) =>
  (config as { matrix: Record<string, Record<string, string>> }).matrix;

test("уборка: лог копится между ночами, откат снимает только клетки автозаполнения", async () => {
  const fake = createCleaningDb({
    cleaningMode: "rooms",
    selectedRoomIds: ["room1"],
    matrix: {},
  });

  await night(fake, "2026-11-20");
  assert.equal(matrixOf(fake.state.config).room1["2026-11-20"], "T");

  // Между ночами: уборщица отметила генеральную в другой день.
  humanMark(fake, "2026-11-18", "G");
  assert.ok(readAutoFillUndo(fake.state.config), "лог пережил запись через нормализатор");

  await night(fake, "2026-11-21");
  assert.equal(matrixOf(fake.state.config).room1["2026-11-21"], "T");
  // После второй ночи человек исправил её «Т» на «Г».
  humanMark(fake, "2026-11-21", "G");

  const result = await revertAutoFill(fake.db, { documentId: "doc-1", config: fake.state.config });
  const room1 = matrixOf(fake.state.config).room1;
  assert.equal(room1["2026-11-20"], undefined, "клетку первой ночи сняли");
  assert.equal(room1["2026-11-21"], "G", "исправление человека осталось");
  assert.equal(room1["2026-11-18"], "G", "отметка человека осталась");
  assert.equal(result.kept, 1);
  assert.equal(readAutoFillUndo(fake.state.config), null);
});

test("уборка: отметка, поставленная после того, как крон загрузил документы, не попадает в лог", async () => {
  const fake = createCleaningDb({
    cleaningMode: "rooms",
    selectedRoomIds: ["room1"],
    matrix: {},
  });
  await night(fake, "2026-11-20");

  // Крон загрузил документы, затем уборщица отметила «Г» за 18-е,
  // и только потом прогон дошёл до этого документа (заполнять нечего).
  const loadedByCron = clone(fake.state.config);
  humanMark(fake, "2026-11-18", "G");
  await night(fake, "2026-11-20", loadedByCron);

  await revertAutoFill(fake.db, { documentId: "doc-1", config: fake.state.config });
  const room1 = matrixOf(fake.state.config).room1;
  assert.equal(room1["2026-11-18"], "G", "отметка человека осталась");
  assert.equal(room1["2026-11-20"], undefined, "клетку автозаполнения сняли");
});

test("уборка: прогон по устаревшему конфигу стёр отметку человека — откат её возвращает", async () => {
  const fake = createCleaningDb({
    cleaningMode: "rooms",
    selectedRoomIds: ["room1"],
    matrix: {},
  });
  const loadedByCron = clone(fake.state.config);
  humanMark(fake, "2026-11-18", "G");
  await night(fake, "2026-11-21", loadedByCron);

  await revertAutoFill(fake.db, { documentId: "doc-1", config: fake.state.config });
  const room1 = matrixOf(fake.state.config).room1;
  assert.equal(room1["2026-11-18"], "G");
  assert.equal(room1["2026-11-21"], undefined);
});
