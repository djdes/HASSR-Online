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
  positionGrantCodes,
  positionJournalsChange,
  positionJournalsPreview,
  positionJournalsRequest,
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

const change = (over: Partial<Parameters<typeof positionJournalsChange>[0]>) =>
  positionJournalsChange({
    creating: false,
    categoryKey: "staff",
    saved: [],
    savedAuto: false,
    auto: false,
    picked: [],
    enabled: ENABLED,
    ...over,
  });

test("новая должность: «Автоматически» или отмеченные журналы, пустой список нельзя; комиссии — пустой", () => {
  assert.deepEqual(change({ creating: true, picked: ["hygiene", "cleaning"] }), {
    ok: true,
    journalsAuto: false,
    journalCodes: ["hygiene", "cleaning"],
  });
  assert.deepEqual(change({ creating: true, auto: true, picked: ["hygiene"] }), { ok: true, journalsAuto: true });
  assert.deepEqual(change({ creating: true, picked: [] }), { ok: false, error: "required" });
  assert.deepEqual(change({ creating: true, categoryKey: "commission", picked: ["hygiene"] }), { ok: true, journalCodes: [] });
});

test("правка без изменений журналов ничего о журналах не шлёт", () => {
  assert.deepEqual(change({ saved: ["hygiene", "med_books"], picked: ["med_books", "hygiene"] }), { ok: true });
  assert.deepEqual(change({ categoryKey: "commission", saved: ["hygiene"], picked: [] }), { ok: true });
  // «Автоматически» было и осталось — список не важен.
  assert.deepEqual(change({ savedAuto: true, auto: true, picked: ["hygiene"] }), { ok: true });
});

test("«Автоматически»: включили — уходит только флаг; выключили — отмеченные журналы", () => {
  assert.deepEqual(change({ saved: ["hygiene"], auto: true, picked: ["hygiene"] }), { ok: true, journalsAuto: true });
  assert.deepEqual(change({ savedAuto: true, picked: ["hygiene", "cleaning"] }), {
    ok: true,
    journalsAuto: false,
    journalCodes: ["hygiene", "cleaning"],
  });
  assert.deepEqual(change({ savedAuto: true, picked: [] }), { ok: false, error: "required" });
});

test("правка: новый список уходит, а выключенные в организации журналы должности сохраняются", () => {
  assert.deepEqual(change({ saved: ["hygiene", "fryer"], picked: ["hygiene", "cleaning"] }), {
    ok: true,
    journalsAuto: false,
    journalCodes: ["hygiene", "cleaning", "fryer"],
  });
});

test("снять все журналы у должности без «Автоматически» нельзя", () => {
  assert.deepEqual(change({ saved: ["hygiene", "fryer"], picked: [] }), { ok: false, error: "required" });
});

test("запрос к серверу: «авто», ровно эти журналы, оставить строки или отказ", () => {
  assert.deepEqual(positionJournalsRequest({ currentCodes: ["hygiene"] }), { action: "none" });
  assert.deepEqual(positionJournalsRequest({ journalsAuto: true, codes: ["hygiene"], currentCodes: [] }), { action: "auto" });
  assert.deepEqual(positionJournalsRequest({ journalsAuto: true, codes: [], currentCodes: [] }), { action: "auto" });
  assert.deepEqual(positionJournalsRequest({ codes: ["hygiene"], currentCodes: [] }), { action: "write", codes: ["hygiene"] });
  assert.deepEqual(positionJournalsRequest({ journalsAuto: false, codes: ["cleaning"], currentCodes: ["hygiene"] }), {
    action: "write",
    codes: ["cleaning"],
  });
  assert.deepEqual(positionJournalsRequest({ journalsAuto: false, currentCodes: ["hygiene"] }), { action: "keep" });
  assert.deepEqual(positionJournalsRequest({ journalsAuto: false, currentCodes: [] }), { action: "required" });
  assert.deepEqual(positionJournalsRequest({ codes: [], currentCodes: [] }), { action: "required" });
  assert.deepEqual(positionJournalsRequest({ codes: [], currentCodes: ["hygiene"] }), { action: "required" });
});

test("новым людям «авто»-должности журналы не выдаются — они идут за должностью", () => {
  assert.deepEqual(positionGrantCodes({ journalsAuto: true }, ["hygiene"]), []);
  assert.deepEqual(positionGrantCodes({ journalsAuto: false }, ["hygiene"]), ["hygiene"]);
  assert.deepEqual(positionGrantCodes({ journalsAuto: null }, ["hygiene"]), ["hygiene"]);
  assert.deepEqual(positionGrantCodes(null, ["hygiene"]), ["hygiene"]);
});

test("все пути найма берут журналы должности через positionGrantCodes («авто» — без строк)", () => {
  // staff-create.ts читает должность целиком (без select) — флаг в ней есть.
  const files: Array<[string, boolean]> = [
    ["src/lib/staff-create.ts", false],
    ["src/app/api/join/[token]/route.ts", true],
    ["src/app/api/staff/bulk/route.ts", true],
    ["src/app/api/staff/import/route.ts", true],
    ["src/app/api/users/invite/route.ts", true],
    ["src/app/api/users/invite/tg/route.ts", true],
  ];
  for (const [file, selects] of files) {
    const source = readFileSync(file, "utf8");
    assert.match(source, /positionGrantCodes\(/, `${file} — positionGrantCodes`);
    if (selects) assert.match(source, /select: \{[^}]*journalsAuto: true/, `${file} — выбирает journalsAuto должности`);
  }
});
