import { strict as assert } from "node:assert";
import { afterEach, describe, it } from "node:test";

import { db } from "@/lib/db";
import { loadLegacyEligibleEmployees } from "@/lib/journal-automation-staff";
import { loadSlotRoster } from "@/lib/journal-responsibles-cascade";
import { getEligibleEmployeesForJournal } from "@/lib/journal-eligible-employees";
import { getEligibleEmployees } from "@/lib/journal-routing";

/**
 * Кому идут задачи журнала (2026-12-15). Новая должность сразу получает
 * гигиену и медкнижки — и строки этих журналов появляются у должностей.
 * Люди старых, ни разу не настроенных должностей (видят все журналы) не
 * должны от этого терять задачи по гигиене и медкнижкам; остальные журналы
 * распределяются как раньше.
 */

const ORG = "org-1";
const TEMPLATES = [
  { id: "t-hygiene", code: "hygiene" },
  { id: "t-med", code: "med_books" },
  { id: "t-cleaning", code: "cleaning" },
];
// pos-new: новая должность (гигиена, медкнижки); pos-cooks: настроена, только уборка;
// pos-old: старая, журналы не выбраны.
const POSITION_ROWS = [
  { organizationId: ORG, jobPositionId: "pos-new", templateId: "t-hygiene" },
  { organizationId: ORG, jobPositionId: "pos-new", templateId: "t-med" },
  { organizationId: ORG, jobPositionId: "pos-cooks", templateId: "t-cleaning" },
];
type FakeUser = {
  id: string;
  name: string;
  role: string;
  organizationId: string;
  jobPositionId: string | null;
  journalAccessMigrated: boolean;
  isActive: boolean;
  archivedAt: null;
  isRoot: boolean;
  buildingIds: string[];
  jobPosition: { categoryKey: string } | null;
  permissionPreset?: string | null;
};
const person = (id: string, jobPositionId: string | null, journalAccessMigrated = false): FakeUser => ({
  id,
  name: id,
  role: "cook",
  organizationId: ORG,
  jobPositionId,
  journalAccessMigrated,
  isActive: true,
  archivedAt: null,
  isRoot: false,
  buildingIds: [],
  jobPosition: jobPositionId ? { categoryKey: "staff" } : null,
});
const USERS = [
  person("anna-old", "pos-old"),
  person("boris-new", "pos-new"),
  person("vera-cooks", "pos-cooks"),
  person("gleb-none", null),
  person("dina-strict", "pos-old", true),
];

/** Условия выборки Prisma, которые используют функции маршрутизации. */
function matchesWhere(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR") return (condition as Record<string, unknown>[]).some((part) => matchesWhere(row, part));
    if (key === "AND") return (condition as Record<string, unknown>[]).every((part) => matchesWhere(row, part));
    const value = row[key];
    // Поле, которого нет у строки фейка, в базе — NULL.
    if (condition === null) return value === null || value === undefined;
    if (condition !== null && typeof condition === "object") {
      const filter = condition as { in?: unknown[]; notIn?: unknown[]; is?: Record<string, unknown>; not?: unknown };
      if (filter.in) return filter.in.includes(value);
      // Как в SQL: NOT IN не пропускает NULL.
      if (filter.notIn) return value !== null && value !== undefined && !filter.notIn.includes(value);
      if (filter.is) return value !== null && value !== undefined && matchesWhere(value as Record<string, unknown>, filter.is);
      if ("not" in filter) return value !== filter.not;
      const list = condition as { isEmpty?: boolean; has?: unknown };
      if (list.isEmpty === true) return Array.isArray(value) && value.length === 0;
      if ("has" in list) return Array.isArray(value) && value.includes(list.has);
      throw new Error(`условие ${key} не поддержано`);
    }
    return value === condition;
  });
}

const original = {
  templateFindUnique: db.journalTemplate.findUnique,
  templateFindFirst: db.journalTemplate.findFirst,
  userFindMany: db.user.findMany,
  positionFindMany: db.jobPositionJournalAccess.findMany,
  accessFindMany: db.userJournalAccess.findMany,
};
afterEach(() => {
  db.journalTemplate.findUnique = original.templateFindUnique;
  db.journalTemplate.findFirst = original.templateFindFirst;
  db.user.findMany = original.userFindMany;
  db.jobPositionJournalAccess.findMany = original.positionFindMany;
  db.userJournalAccess.findMany = original.accessFindMany;
});

function installFakeDb(users: FakeUser[] = USERS) {
  const findTemplate = (async (args: { where: { id?: string; code?: string } }) =>
    TEMPLATES.find((t) => (args.where.id ? t.id === args.where.id : t.code === args.where.code)) ?? null) as unknown;
  db.journalTemplate.findUnique = findTemplate as typeof db.journalTemplate.findUnique;
  db.journalTemplate.findFirst = findTemplate as typeof db.journalTemplate.findFirst;
  db.user.findMany = (async (args: { where: Record<string, unknown> }) =>
    users.filter((user) => matchesWhere(user, args.where))) as unknown as typeof db.user.findMany;
  db.jobPositionJournalAccess.findMany = (async (args: { where: Record<string, unknown> }) =>
    POSITION_ROWS.filter((row) => matchesWhere(row, args.where))) as unknown as typeof db.jobPositionJournalAccess.findMany;
  // Строгий режим у «dina-strict» без строки гигиены: доступа нет — не она.
  db.userJournalAccess.findMany = (async () => []) as unknown as typeof db.userJournalAccess.findMany;
}

const ids = (rows: Array<{ id: string }>) => rows.map((row) => row.id).sort();

describe("getEligibleEmployees", () => {
  it("гигиена: новая должность и люди ненастроенных должностей", async () => {
    installFakeDb();
    assert.deepEqual(ids(await getEligibleEmployees(ORG, "t-hygiene")), ["anna-old", "boris-new", "gleb-none"]);
  });

  it("медкнижки — так же", async () => {
    installFakeDb();
    assert.deepEqual(ids(await getEligibleEmployees(ORG, "t-med")), ["anna-old", "boris-new", "gleb-none"]);
  });

  it("другие журналы — только отмеченные должности, как раньше", async () => {
    installFakeDb();
    assert.deepEqual(ids(await getEligibleEmployees(ORG, "t-cleaning")), ["vera-cooks"]);
  });
});

describe("getEligibleEmployeesForJournal", () => {
  const select = { id: true, jobPositionId: true } as const;

  it("гигиена: новая должность и люди ненастроенных должностей", async () => {
    installFakeDb();
    const rows = await getEligibleEmployeesForJournal<{ id: string; jobPositionId: string | null }>({
      organizationId: ORG,
      templateCode: "hygiene",
      select,
    });
    assert.deepEqual(ids(rows), ["anna-old", "boris-new", "gleb-none"]);
  });

  it("другие журналы — только отмеченные должности", async () => {
    installFakeDb();
    const rows = await getEligibleEmployeesForJournal<{ id: string; jobPositionId: string | null }>({
      organizationId: ORG,
      templateCode: "cleaning",
      select,
    });
    assert.deepEqual(ids(rows), ["vera-cooks"]);
  });
});

describe("«Наблюдатель» задач не получает (2026-12-16)", () => {
  const observer: FakeUser = { ...person("olga-observer", "pos-old"), role: "manager", permissionPreset: "observer" };
  const withObserver = [...USERS, observer];
  const select = { id: true, jobPositionId: true } as const;

  it("getEligibleEmployees пропускает наблюдателя", async () => {
    installFakeDb(withObserver);
    assert.deepEqual(ids(await getEligibleEmployees(ORG, "t-hygiene")), ["anna-old", "boris-new", "gleb-none"]);
  });

  it("getEligibleEmployeesForJournal пропускает наблюдателя — и когда журнал не распределён", async () => {
    installFakeDb(withObserver);
    const hygiene = await getEligibleEmployeesForJournal<{ id: string; jobPositionId: string | null }>({
      organizationId: ORG,
      templateCode: "hygiene",
      select,
    });
    assert.deepEqual(ids(hygiene), ["anna-old", "boris-new", "gleb-none"]);
    const unknown = await getEligibleEmployeesForJournal<{ id: string; jobPositionId: string | null }>({
      organizationId: ORG,
      templateCode: "not_distributed",
      select,
    });
    assert.ok(!ids(unknown).includes("olga-observer"));
    assert.equal(unknown.length, USERS.length);
  });
});

describe("Контроль-группа задач не получает (2026-12-17)", () => {
  const controller: FakeUser = { ...person("kira-control", "pos-old"), role: "manager", permissionPreset: "control_group" };
  const select = { id: true, jobPositionId: true } as const;

  it("getEligibleEmployees и getEligibleEmployeesForJournal пропускают участника контроль-группы", async () => {
    installFakeDb([...USERS, controller]);
    assert.deepEqual(ids(await getEligibleEmployees(ORG, "t-hygiene")), ["anna-old", "boris-new", "gleb-none"]);
    const unknown = await getEligibleEmployeesForJournal<{ id: string; jobPositionId: string | null }>({
      organizationId: ORG,
      templateCode: "not_distributed",
      select,
    });
    assert.ok(!ids(unknown).includes("kira-control"));
  });
});

describe("loadLegacyEligibleEmployees", () => {
  // Строки документа гигиены и медкнижек: их заводят сидер документа,
  // авто-создание журналов и «Пересоздать документы».
  const staffDb = (users: FakeUser[] = USERS) =>
    ({
      journalTemplate: {
        findUnique: async (args: { where: { code: string } }) => TEMPLATES.find((t) => t.code === args.where.code) ?? null,
      },
      jobPositionJournalAccess: {
        findMany: async (args: { where: Record<string, unknown> }) =>
          POSITION_ROWS.filter((row) => matchesWhere(row, args.where)),
      },
      user: {
        findMany: async (args: { where: Record<string, unknown> }) => users.filter((user) => matchesWhere(user, args.where)),
      },
    }) as never;

  it("гигиена: новая должность и люди ненастроенных должностей", async () => {
    const rows = await loadLegacyEligibleEmployees(staffDb(), { organizationId: ORG, templateCode: "hygiene" });
    assert.deepEqual([...rows].sort(), ["anna-old", "boris-new", "gleb-none"]);
  });

  it("медкнижки — так же", async () => {
    const rows = await loadLegacyEligibleEmployees(staffDb(), { organizationId: ORG, templateCode: "med_books" });
    assert.deepEqual([...rows].sort(), ["anna-old", "boris-new", "gleb-none"]);
  });

  it("документ точки: человек другой точки в гигиену не попадает", async () => {
    const users = [...USERS, { ...person("egor-other-point", "pos-old"), buildingIds: ["b2"] }];
    const rows = await loadLegacyEligibleEmployees(staffDb(users), {
      organizationId: ORG,
      templateCode: "hygiene",
      buildingId: "b1",
    });
    assert.deepEqual([...rows].sort(), ["anna-old", "boris-new", "gleb-none"]);
  });

  it("другие журналы — только отмеченные должности, как раньше", async () => {
    const rows = await loadLegacyEligibleEmployees(staffDb(), { organizationId: ORG, templateCode: "cleaning" });
    assert.deepEqual([...rows].sort(), ["vera-cooks"]);
  });
});

describe("loadSlotRoster", () => {
  // Автоподбор ответственного в пустой слот журнала берёт людей по тому же
  // правилу: иначе ответственным за гигиену стал бы человек новой должности.
  it("гигиена: новая должность и люди ненастроенных должностей", async () => {
    installFakeDb();
    assert.deepEqual(ids(await loadSlotRoster(ORG, "hygiene", ["pos-new"])), ["anna-old", "boris-new", "gleb-none"]);
  });

  it("другие журналы — только отмеченные должности, как раньше", async () => {
    installFakeDb();
    assert.deepEqual(ids(await loadSlotRoster(ORG, "cleaning", ["pos-cooks"])), ["vera-cooks"]);
  });

  // Наблюдатель и контроль-группа журналы не заполняют — в слоты по
  // умолчанию не попадают (ревью ролей 2026-12-18).
  it("наблюдатель и контроль-группа в подбор не попадают", async () => {
    installFakeDb([
      ...USERS,
      { ...person("lena-control", "pos-cooks"), permissionPreset: "control_group" },
      { ...person("oleg-observer", "pos-cooks"), permissionPreset: "observer" },
      { ...person("ira-cashier", "pos-cooks"), permissionPreset: "cashier" },
    ]);
    assert.deepEqual(ids(await loadSlotRoster(ORG, "cleaning", ["pos-cooks"])), ["ira-cashier", "vera-cooks"]);
    assert.deepEqual(ids(await loadSlotRoster(ORG, "cleaning", [])).includes("lena-control"), false);
  });
});
