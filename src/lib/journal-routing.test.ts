import { strict as assert } from "node:assert";
import { afterEach, describe, it } from "node:test";

import { db } from "@/lib/db";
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
    if (condition !== null && typeof condition === "object") {
      const filter = condition as { in?: unknown[]; notIn?: unknown[] };
      if (filter.in) return filter.in.includes(value);
      // Как в SQL: NOT IN не пропускает NULL.
      if (filter.notIn) return value !== null && value !== undefined && !filter.notIn.includes(value);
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

function installFakeDb() {
  const findTemplate = (async (args: { where: { id?: string; code?: string } }) =>
    TEMPLATES.find((t) => (args.where.id ? t.id === args.where.id : t.code === args.where.code)) ?? null) as unknown;
  db.journalTemplate.findUnique = findTemplate as typeof db.journalTemplate.findUnique;
  db.journalTemplate.findFirst = findTemplate as typeof db.journalTemplate.findFirst;
  db.user.findMany = (async (args: { where: Record<string, unknown> }) =>
    USERS.filter((user) => matchesWhere(user, args.where))) as unknown as typeof db.user.findMany;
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
