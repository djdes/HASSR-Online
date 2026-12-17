import { strict as assert } from "node:assert";
import test from "node:test";

import { CHECKLIST_CODE } from "@/lib/custom-checklists";
import { POSITION_JOURNAL_CODES, positionJournalOptions } from "@/lib/journal-access-catalog";
import { ACTIVE_JOURNAL_TEMPLATES } from "@/lib/journal-catalog";
import { createJobPosition } from "@/lib/job-position-create";
import { cleanJournalCodes } from "@/lib/position-journals";
import { writePositionJournals } from "@/lib/position-journals.server";

/**
 * Окно должности (2026-12-15): «Выбрать все» и «Как у управляющего» берут
 * весь список окна — и такой выбор обязан сохраняться. Строки должности
 * ссылаются на шаблон журнала, поэтому в списке только журналы с шаблоном
 * в базе; конструктор чек-листов выдают человеку, а не должности.
 */

// Как в базе после сида: шаблон есть у каждого журнала каталога.
const TEMPLATES = ACTIVE_JOURNAL_TEMPLATES.map((template, index) => ({ id: `t${index}`, code: template.code }));

function fakeClient(templates = TEMPLATES) {
  const positions: Array<{ id: string; name: string }> = [];
  const positionRows: unknown[] = [];
  const client = {
    jobPosition: {
      findUnique: async () => null,
      findFirst: async () => null,
      create: async (args: { data: { name: string } }) => {
        const position = { id: `pos-${positions.length + 1}`, ...args.data };
        positions.push(position);
        return position;
      },
      delete: async (args: { where: { id: string } }) => {
        const index = positions.findIndex((position) => position.id === args.where.id);
        return index >= 0 ? positions.splice(index, 1)[0] : null;
      },
    },
    journalTemplate: {
      findMany: async (args: { where: { code: { in: string[] } } }) =>
        templates.filter((template) => args.where.code.in.includes(template.code)),
    },
    jobPositionJournalAccess: {
      deleteMany: async () => ({ count: 0 }),
      createMany: async (args: { data: unknown[] }) => {
        positionRows.push(...args.data);
        return { count: args.data.length };
      },
      findMany: async () => [],
    },
    user: { findMany: async () => [], updateMany: async () => ({ count: 0 }), update: async () => ({}) },
    userJournalAccess: {
      deleteMany: async () => ({ count: 0 }),
      updateMany: async () => ({ count: 0 }),
      createMany: async () => ({ count: 0 }),
    },
  };
  return { client: client as never, positions, positionRows };
}

const selectAll = () => positionJournalOptions(new Set()).map((option) => option.code);

test("«Выбрать все» проходит проверку кодов сервера", () => {
  assert.deepEqual(cleanJournalCodes(selectAll(), POSITION_JOURNAL_CODES), { ok: true, codes: selectAll() });
});

test("«Выбрать все» при создании: должность получает все отмеченные журналы", async () => {
  const { client, positionRows } = fakeClient();
  const created = await createJobPosition("org", { name: "Повар", categoryKey: "staff", journalCodes: selectAll() }, client);
  assert.equal(created.ok, true);
  if (created.ok) assert.deepEqual(created.journalCodes, selectAll());
  assert.equal(positionRows.length, selectAll().length);
});

test("«Выбрать все» при правке сохраняется", async () => {
  const { client } = fakeClient();
  const written = await writePositionJournals({ organizationId: "org", positionId: "pos", codes: selectAll() }, client);
  assert.deepEqual(written, { ok: true, userIds: [] });
});

test("конструктора чек-листов в окне должности нет, сервер его для должности не принимает", () => {
  assert.equal(selectAll().includes(CHECKLIST_CODE), false);
  assert.deepEqual(cleanJournalCodes([CHECKLIST_CODE], POSITION_JOURNAL_CODES), { ok: false, unknown: [CHECKLIST_CODE] });
});

test("выключенный в организации журнал в окно не попадает", () => {
  const codes = positionJournalOptions(new Set(["fridge"])).map((option) => option.code);
  assert.equal(codes.includes("fridge"), false);
  assert.equal(codes.includes("hygiene"), true);
});

test("создание: у выбранного журнала нет шаблона — должность не создаём", async () => {
  const { client, positions } = fakeClient(TEMPLATES.filter((template) => template.code !== "hygiene"));
  const created = await createJobPosition(
    "org",
    { name: "Повар", categoryKey: "staff", journalCodes: ["hygiene", "med_books"] },
    client
  );
  assert.deepEqual(created, { ok: false, code: "journals-missing", missing: ["hygiene"] });
  assert.equal(positions.length, 0);
});

test("создание: шаблон журнала пропал во время записи — должность не остаётся (2026-12-17)", async () => {
  const { client, positions, positionRows } = fakeClient();
  const findMany = (client as { journalTemplate: { findMany: (args: { where: { code: { in: string[] } } }) => Promise<unknown[]> } }).journalTemplate.findMany;
  let calls = 0;
  (client as { journalTemplate: { findMany: unknown } }).journalTemplate.findMany = async (args: { where: { code: { in: string[] } } }) => {
    calls += 1;
    const found = (await findMany(args)) as Array<{ code: string }>;
    // Первая проверка видит оба шаблона, запись строк — уже без гигиены.
    return calls === 1 ? found : found.filter((template) => template.code !== "hygiene");
  };
  const created = await createJobPosition(
    "org",
    { name: "Повар", categoryKey: "staff", journalCodes: ["hygiene", "med_books"] },
    client
  );
  assert.deepEqual(created, { ok: false, code: "journals-missing", missing: ["hygiene"] });
  assert.equal(positions.length, 0, "the half-made position is removed");
  assert.equal(positionRows.length, 0);
});

test("создание: запись журналов упала с ошибкой базы — должность не остаётся (ревью 2026-12-17)", async () => {
  const { client, positions } = fakeClient();
  (client as { jobPositionJournalAccess: { createMany: unknown } }).jobPositionJournalAccess.createMany = async () => {
    throw new Error("connection reset");
  };
  await assert.rejects(
    createJobPosition("org", { name: "Повар", categoryKey: "staff", journalCodes: ["hygiene"] }, client),
    /connection reset/
  );
  assert.equal(positions.length, 0);
});

test("создание с «Автоматически»: флаг у должности, строк журналов нет", async () => {
  const { client, positions, positionRows } = fakeClient();
  const created = await createJobPosition(
    "org",
    { name: "Повар", categoryKey: "staff", journalsAuto: true, journalCodes: ["hygiene"] },
    client
  );
  assert.equal(created.ok, true);
  if (created.ok) {
    assert.deepEqual(created.journalCodes, []);
    assert.equal(created.journalsAuto, true);
  }
  assert.equal((positions[0] as { journalsAuto?: boolean }).journalsAuto, true);
  assert.equal(positionRows.length, 0);
});

test("создание со списком: флаг снят, строки — отмеченные журналы", async () => {
  const { client, positions, positionRows } = fakeClient();
  const created = await createJobPosition("org", { name: "Повар", categoryKey: "staff", journalCodes: ["hygiene"] }, client);
  assert.equal(created.ok, true);
  if (created.ok) assert.equal(created.journalsAuto, false);
  assert.equal((positions[0] as { journalsAuto?: boolean }).journalsAuto, false);
  assert.equal(positionRows.length, 1);
});

test("создание с пустым списком без «Автоматически» — отказ, должность не создаём", async () => {
  const { client, positions } = fakeClient();
  const created = await createJobPosition("org", { name: "Повар", categoryKey: "staff", journalCodes: [] }, client);
  assert.deepEqual(created, { ok: false, code: "journals-required" });
  assert.equal(positions.length, 0);
});

test("комиссия: журналов нет, флаг не задаётся — как раньше", async () => {
  const { client, positions } = fakeClient();
  const created = await createJobPosition("org", { name: "Комиссия", categoryKey: "commission", journalCodes: [] }, client);
  assert.equal(created.ok, true);
  assert.equal("journalsAuto" in (positions[0] as object), false);
});
