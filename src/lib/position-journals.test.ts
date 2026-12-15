import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  DEFAULT_POSITION_JOURNAL_CODES,
  cleanJournalCodes,
  defaultPositionJournalCodes,
  initialPositionJournalPick,
  keepsDefaultJournalTasks,
  mayTakeJournalTask,
  positionJournalsChange,
  positionJournalsPreview,
} from "@/lib/position-journals";

/**
 * Журналы сотрудника задаются должностью (владелец, 2026-12-15): новая
 * должность сразу получает гигиенический журнал и медкнижки, комиссия —
 * ничего; люди старых, ни разу не настроенных должностей не теряют задачи
 * по этим двум журналам, когда их отметили у новой должности.
 */

test("новая должность сотрудников и руководства — гигиена и медкнижки", () => {
  assert.deepEqual([...DEFAULT_POSITION_JOURNAL_CODES], ["hygiene", "med_books"]);
  assert.deepEqual(defaultPositionJournalCodes("staff", new Set()), ["hygiene", "med_books"]);
  assert.deepEqual(defaultPositionJournalCodes("management", new Set()), ["hygiene", "med_books"]);
});

test("сторонней комиссии журналы по умолчанию не даём", () => {
  assert.deepEqual(defaultPositionJournalCodes("commission", new Set()), []);
});

test("выключенный в организации журнал в набор по умолчанию не попадает", () => {
  assert.deepEqual(defaultPositionJournalCodes("staff", new Set(["hygiene"])), ["med_books"]);
  assert.deepEqual(defaultPositionJournalCodes("staff", new Set(["hygiene", "med_books"])), []);
});

test("коды журналов: пробелы и дубли убираются, порядок сохраняется", () => {
  const known = new Set(["hygiene", "med_books", "cleaning"]);
  assert.deepEqual(cleanJournalCodes([" cleaning", "hygiene", "cleaning", "hygiene "], known), {
    ok: true,
    codes: ["cleaning", "hygiene"],
  });
  assert.deepEqual(cleanJournalCodes([], known), { ok: true, codes: [] });
});

test("незнакомый код журнала — ошибка с перечнем", () => {
  const known = new Set(["hygiene"]);
  assert.deepEqual(cleanJournalCodes(["hygiene", "nope", 42, ""], known), {
    ok: false,
    unknown: ["nope", "42"],
  });
});

test("задачи по гигиене и медкнижкам остаются у людей ненастроенной должности", () => {
  const configured = new Set(["pos-new"]);
  const legacy = { journalAccessMigrated: false, jobPositionId: "pos-old" };
  assert.equal(keepsDefaultJournalTasks(legacy, "hygiene", configured), true);
  assert.equal(keepsDefaultJournalTasks(legacy, "med_books", configured), true);
  // Без должности — тоже прежние правила.
  assert.equal(keepsDefaultJournalTasks({ journalAccessMigrated: false, jobPositionId: null }, "hygiene", configured), true);
});

test("исключение не касается других журналов и настроенных людей", () => {
  const configured = new Set(["pos-new", "pos-cooks"]);
  const legacy = { journalAccessMigrated: false, jobPositionId: "pos-old" };
  assert.equal(keepsDefaultJournalTasks(legacy, "cleaning", configured), false);
  // Строгий режим — решают его строки доступа, а не исключение.
  assert.equal(keepsDefaultJournalTasks({ journalAccessMigrated: true, jobPositionId: "pos-old" }, "hygiene", configured), false);
  // Его должность уже настроена и гигиену ей не дали — так и задумано.
  assert.equal(keepsDefaultJournalTasks({ journalAccessMigrated: false, jobPositionId: "pos-cooks" }, "hygiene", configured), false);
});

test("раздача задач: строку берёт человек отмеченной должности, а гигиену — и человек ненастроенной", () => {
  const allowed = new Set(["pos-new"]);
  const configured = new Set(["pos-new", "pos-cooks"]);
  const user = (jobPositionId: string | null, journalAccessMigrated = false) => ({ jobPositionId, journalAccessMigrated });
  assert.equal(mayTakeJournalTask(user("pos-new"), "hygiene", allowed, configured), true);
  assert.equal(mayTakeJournalTask(user("pos-old"), "hygiene", allowed, configured), true);
  assert.equal(mayTakeJournalTask(user(null), "med_books", allowed, configured), true);
  // Настроенная должность без гигиены и строгий режим — не берут.
  assert.equal(mayTakeJournalTask(user("pos-cooks"), "hygiene", allowed, configured), false);
  assert.equal(mayTakeJournalTask(user("pos-old", true), "hygiene", allowed, configured), false);
  // Уборка — только отмеченные должности, как раньше.
  assert.equal(mayTakeJournalTask(user("pos-old"), "cleaning", new Set(["pos-cooks"]), configured), false);
  assert.equal(mayTakeJournalTask(user("pos-cooks"), "cleaning", new Set(["pos-cooks"]), configured), true);
  // Человека нет среди активных — строку не раздаём.
  assert.equal(mayTakeJournalTask(undefined, "hygiene", allowed, configured), false);
});

test("TasksFlow «раздать на сегодня» фильтрует строки этим правилом", () => {
  const source = readFileSync("src/app/api/integrations/tasksflow/bulk-assign-today/route.ts", "utf8");
  assert.match(source, /mayTakeJournalTask\(/);
  assert.match(source, /journalAccessMigrated: true/);
});

test("строка журналов должности: по алфавиту, три названия и «ещё N»", () => {
  const names: Record<string, string> = {
    hygiene: "Гигиенический журнал",
    med_books: "Медицинские книжки",
    cleaning: "Уборка",
    fridge: "Температура холодильников",
    acceptance: "Приёмка продукции",
  };
  const preview = positionJournalsPreview(Object.keys(names), (code) => names[code]);
  assert.deepEqual(preview, {
    names: ["Гигиенический журнал", "Медицинские книжки", "Приёмка продукции"],
    more: 2,
  });
  assert.deepEqual(positionJournalsPreview(["hygiene"], (code) => names[code]), {
    names: ["Гигиенический журнал"],
    more: 0,
  });
  assert.deepEqual(positionJournalsPreview(["cleaning", "hygiene"], (code) => names[code], 1), {
    names: ["Гигиенический журнал"],
    more: 1,
  });
});

const ENABLED = new Set(["hygiene", "med_books", "cleaning", "finished_product"]);

test("окно новой должности открывается с гигиеной и медкнижками, если организация их ведёт", () => {
  assert.deepEqual(initialPositionJournalPick(null, ENABLED), ["hygiene", "med_books"]);
  assert.deepEqual(initialPositionJournalPick(null, new Set(["med_books", "cleaning"])), ["med_books"]);
});

test("окно правки отмечает журналы должности, кроме выключенных в организации", () => {
  assert.deepEqual(initialPositionJournalPick(["cleaning", "fryer", "hygiene"], ENABLED), ["cleaning", "hygiene"]);
  assert.deepEqual(initialPositionJournalPick([], ENABLED), []);
});

test("новая должность: уходит отмеченный список, пустой тоже; комиссии — пустой", () => {
  assert.deepEqual(
    positionJournalsChange({ creating: true, categoryKey: "staff", saved: [], picked: ["hygiene", "cleaning"], enabled: ENABLED }),
    { ok: true, journalCodes: ["hygiene", "cleaning"] }
  );
  assert.deepEqual(
    positionJournalsChange({ creating: true, categoryKey: "staff", saved: [], picked: [], enabled: ENABLED }),
    { ok: true, journalCodes: [] }
  );
  assert.deepEqual(
    positionJournalsChange({ creating: true, categoryKey: "commission", saved: [], picked: ["hygiene"], enabled: ENABLED }),
    { ok: true, journalCodes: [] }
  );
});

test("правка без изменений журналов ничего о журналах не шлёт", () => {
  assert.deepEqual(
    positionJournalsChange({ creating: false, categoryKey: "staff", saved: ["hygiene", "med_books"], picked: ["med_books", "hygiene"], enabled: ENABLED }),
    { ok: true }
  );
  assert.deepEqual(
    positionJournalsChange({ creating: false, categoryKey: "commission", saved: ["hygiene"], picked: [], enabled: ENABLED }),
    { ok: true }
  );
  assert.deepEqual(
    positionJournalsChange({ creating: false, categoryKey: "staff", saved: [], picked: [], enabled: ENABLED }),
    { ok: true }
  );
});

test("правка: новый список уходит, а выключенные в организации журналы должности сохраняются", () => {
  assert.deepEqual(
    positionJournalsChange({ creating: false, categoryKey: "staff", saved: ["hygiene", "fryer"], picked: ["hygiene", "cleaning"], enabled: ENABLED }),
    { ok: true, journalCodes: ["hygiene", "cleaning", "fryer"] }
  );
  assert.deepEqual(
    positionJournalsChange({ creating: false, categoryKey: "management", saved: [], picked: ["cleaning"], enabled: ENABLED }),
    { ok: true, journalCodes: ["cleaning"] }
  );
});

test("снять все журналы у настроенной должности нельзя", () => {
  assert.deepEqual(
    positionJournalsChange({ creating: false, categoryKey: "staff", saved: ["hygiene", "fryer"], picked: [], enabled: ENABLED }),
    { ok: false, error: "required" }
  );
});
