import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { CHECKLIST_CODE } from "@/lib/custom-checklists";

import {
  applyPositionJournals,
  freezeLegacyPositionJournalModes,
  loadPositionJournalCodes,
  syncUserToPosition,
  writePositionJournals,
  type PositionJournalsDb,
} from "@/lib/position-journals.server";

/**
 * Сохранение журналов должности (2026-12-15): люди должности получают ровно
 * её журналы; переход на другую должность — её журналы; пустой набор людей
 * не трогает. База — в памяти, с теми же условиями выборки, что у Prisma.
 */

type UserRow = { id: string; organizationId: string; jobPositionId: string | null; isRoot: boolean; journalAccessMigrated: boolean };
type AccessRow = { userId: string; templateCode: string; canRead: boolean; canWrite: boolean; canFinalize: boolean };
type PositionRow = { jobPositionId: string; organizationId: string; templateId: string };
type JobPositionRow = { id: string; organizationId: string; journalsAuto: boolean | null };

type InFilter = { in?: string[]; notIn?: string[] } | string | undefined;

function matches(value: string, filter: InFilter): boolean {
  if (filter === undefined) return true;
  if (typeof filter === "string") return value === filter;
  if (filter.in && !filter.in.includes(value)) return false;
  if (filter.notIn && filter.notIn.includes(value)) return false;
  return true;
}

function fakeDb(seed: { users: UserRow[]; access?: AccessRow[]; positions?: PositionRow[]; jobPositions?: JobPositionRow[] }) {
  const templates = [
    { id: "t-hygiene", code: "hygiene" },
    { id: "t-med", code: "med_books" },
    { id: "t-cleaning", code: "cleaning" },
    { id: "t-fridge", code: "fridge" },
  ];
  const state = {
    users: seed.users.map((user) => ({ ...user })),
    access: (seed.access ?? []).map((row) => ({ ...row })),
    positions: (seed.positions ?? []).map((row) => ({ ...row })),
    jobPositions: (seed.jobPositions ?? []).map((row) => ({ ...row })),
  };
  const codeOf = (templateId: string) => templates.find((t) => t.id === templateId)?.code ?? "";
  const client = {
    jobPosition: {
      async findFirst(args: { where: { id: string; organizationId: string } }) {
        const row = state.jobPositions.find((p) => p.id === args.where.id && p.organizationId === args.where.organizationId);
        return row ? { id: row.id, journalsAuto: row.journalsAuto } : null;
      },
      async findMany(args: { where: { organizationId: string; journalsAuto?: null } }) {
        return state.jobPositions
          .filter((p) => p.organizationId === args.where.organizationId)
          .filter((p) => !("journalsAuto" in args.where) || p.journalsAuto === args.where.journalsAuto)
          .map((p) => ({ id: p.id }));
      },
      async update(args: { where: { id: string }; data: { journalsAuto: boolean } }) {
        const row = state.jobPositions.find((p) => p.id === args.where.id);
        assert.ok(row, "должность есть в базе");
        row.journalsAuto = args.data.journalsAuto;
        return { id: row.id, journalsAuto: row.journalsAuto };
      },
      async updateMany(args: { where: { id: { in: string[] }; journalsAuto?: null }; data: { journalsAuto: boolean } }) {
        let count = 0;
        for (const row of state.jobPositions) {
          if (!args.where.id.in.includes(row.id)) continue;
          if ("journalsAuto" in args.where && row.journalsAuto !== args.where.journalsAuto) continue;
          row.journalsAuto = args.data.journalsAuto;
          count += 1;
        }
        return { count };
      },
    },
    journalTemplate: {
      async findMany(args: { where: { code: { in: string[] } } }) {
        return templates.filter((t) => args.where.code.in.includes(t.code)).map((t) => ({ id: t.id, code: t.code }));
      },
    },
    jobPositionJournalAccess: {
      async findMany(args: { where: { organizationId: string; jobPositionId?: string } }) {
        return state.positions
          .filter((row) => row.organizationId === args.where.organizationId && matches(row.jobPositionId, args.where.jobPositionId))
          .map((row) => ({ jobPositionId: row.jobPositionId, template: { code: codeOf(row.templateId) } }));
      },
      async deleteMany(args: { where: { organizationId: string; jobPositionId: string } }) {
        const before = state.positions.length;
        state.positions = state.positions.filter(
          (row) => !(row.organizationId === args.where.organizationId && row.jobPositionId === args.where.jobPositionId)
        );
        return { count: before - state.positions.length };
      },
      async createMany(args: { data: PositionRow[] }) {
        state.positions.push(...args.data.map((row) => ({ ...row })));
        return { count: args.data.length };
      },
    },
    user: {
      async findMany(args: {
        where: {
          organizationId?: string;
          jobPositionId?: string;
          isRoot?: boolean;
          id?: { in: string[] };
          journalAccessMigrated?: boolean;
        };
      }) {
        const where = args.where;
        return state.users
          .filter(
            (user) =>
              (where.organizationId === undefined || user.organizationId === where.organizationId) &&
              (where.jobPositionId === undefined || user.jobPositionId === where.jobPositionId) &&
              (where.isRoot === undefined || user.isRoot === where.isRoot) &&
              (where.id === undefined || where.id.in.includes(user.id)) &&
              (where.journalAccessMigrated === undefined || user.journalAccessMigrated === where.journalAccessMigrated)
          )
          .map((user) => ({ id: user.id }));
      },
      async updateMany(args: { where: { id: { in: string[] } }; data: { journalAccessMigrated: boolean } }) {
        let count = 0;
        for (const user of state.users) {
          if (!args.where.id.in.includes(user.id)) continue;
          user.journalAccessMigrated = args.data.journalAccessMigrated;
          count += 1;
        }
        return { count };
      },
      async update(args: { where: { id: string }; data: { journalAccessMigrated: boolean } }) {
        const user = state.users.find((row) => row.id === args.where.id);
        assert.ok(user);
        user.journalAccessMigrated = args.data.journalAccessMigrated;
        return { id: user.id };
      },
    },
    userJournalAccess: {
      async deleteMany(args: { where: { userId: InFilter; templateCode?: InFilter } }) {
        const before = state.access.length;
        state.access = state.access.filter(
          (row) => !(matches(row.userId, args.where.userId) && matches(row.templateCode, args.where.templateCode))
        );
        return { count: before - state.access.length };
      },
      async updateMany(args: {
        where: { userId: InFilter; templateCode: InFilter };
        data: { canRead: boolean; canWrite: boolean; canFinalize?: boolean };
      }) {
        let count = 0;
        for (const row of state.access) {
          if (!matches(row.userId, args.where.userId) || !matches(row.templateCode, args.where.templateCode)) continue;
          row.canRead = args.data.canRead;
          row.canWrite = args.data.canWrite;
          if (args.data.canFinalize !== undefined) row.canFinalize = args.data.canFinalize;
          count += 1;
        }
        return { count };
      },
      async createMany(args: { data: AccessRow[]; skipDuplicates?: boolean }) {
        let count = 0;
        for (const row of args.data) {
          const exists = state.access.some((r) => r.userId === row.userId && r.templateCode === row.templateCode);
          if (exists) {
            assert.ok(args.skipDuplicates, "дубликаты строк доступа без skipDuplicates");
            continue;
          }
          state.access.push({ ...row });
          count += 1;
        }
        return { count };
      },
    },
  };
  return { client: client as unknown as PositionJournalsDb, state };
}

const ORG = "org-1";

function accessOf(state: { access: AccessRow[] }, userId: string) {
  return state.access
    .filter((row) => row.userId === userId)
    .map((row) => `${row.templateCode}:${row.canRead ? "r" : "-"}${row.canWrite ? "w" : "-"}${row.canFinalize ? "f" : "-"}`)
    .sort();
}

describe("writePositionJournals", () => {
  it("переписывает журналы должности и выдаёт ровно их людям должности", async () => {
    const { client, state } = fakeDb({
      users: [
        { id: "cook", organizationId: ORG, jobPositionId: "pos-cook", isRoot: false, journalAccessMigrated: false },
        { id: "chef", organizationId: ORG, jobPositionId: "pos-cook", isRoot: false, journalAccessMigrated: true },
        { id: "root", organizationId: ORG, jobPositionId: "pos-cook", isRoot: true, journalAccessMigrated: false },
        { id: "waiter", organizationId: ORG, jobPositionId: "pos-waiter", isRoot: false, journalAccessMigrated: false },
      ],
      access: [
        // Лишний журнал уйдёт, право закрывать гигиену останется, чтение без записи станет записью.
        { userId: "chef", templateCode: "fridge", canRead: true, canWrite: true, canFinalize: false },
        { userId: "chef", templateCode: "hygiene", canRead: true, canWrite: false, canFinalize: true },
        { userId: "waiter", templateCode: "fridge", canRead: true, canWrite: true, canFinalize: false },
      ],
      positions: [{ jobPositionId: "pos-cook", organizationId: ORG, templateId: "t-fridge" }],
    });

    const result = await writePositionJournals({ organizationId: ORG, positionId: "pos-cook", codes: ["hygiene", "med_books"] }, client);

    assert.deepEqual(result, { ok: true, userIds: ["cook", "chef"] });
    assert.deepEqual(
      state.positions.filter((row) => row.jobPositionId === "pos-cook").map((row) => row.templateId).sort(),
      ["t-hygiene", "t-med"]
    );
    // Видел все журналы — конструктор чек-листов (доступ человека) остаётся за ним.
    assert.deepEqual(accessOf(state, "cook"), [`${CHECKLIST_CODE}:rwf`, "hygiene:rw-", "med_books:rw-"]);
    assert.deepEqual(accessOf(state, "chef"), ["hygiene:rwf", "med_books:rw-"]);
    assert.equal(state.users.find((u) => u.id === "cook")?.journalAccessMigrated, true);
    // ROOT и люди других должностей не тронуты.
    assert.deepEqual(accessOf(state, "root"), []);
    assert.equal(state.users.find((u) => u.id === "root")?.journalAccessMigrated, false);
    assert.deepEqual(accessOf(state, "waiter"), ["fridge:rw-"]);
    assert.equal(state.users.find((u) => u.id === "waiter")?.journalAccessMigrated, false);
  });

  it("пустой набор переписывает только должность, людей не трогает", async () => {
    const { client, state } = fakeDb({
      users: [{ id: "cook", organizationId: ORG, jobPositionId: "pos-cook", isRoot: false, journalAccessMigrated: true }],
      access: [{ userId: "cook", templateCode: "fridge", canRead: true, canWrite: true, canFinalize: false }],
      positions: [{ jobPositionId: "pos-cook", organizationId: ORG, templateId: "t-fridge" }],
    });

    const result = await writePositionJournals({ organizationId: ORG, positionId: "pos-cook", codes: [] }, client);

    assert.deepEqual(result, { ok: true, userIds: [] });
    assert.deepEqual(state.positions, []);
    assert.deepEqual(accessOf(state, "cook"), ["fridge:rw-"]);
    assert.equal(state.users[0].journalAccessMigrated, true);
  });

  it("незнакомый журнал — ничего не пишем", async () => {
    const { client, state } = fakeDb({
      users: [{ id: "cook", organizationId: ORG, jobPositionId: "pos-cook", isRoot: false, journalAccessMigrated: false }],
      positions: [{ jobPositionId: "pos-cook", organizationId: ORG, templateId: "t-fridge" }],
    });

    const result = await writePositionJournals({ organizationId: ORG, positionId: "pos-cook", codes: ["hygiene", "nope"] }, client);

    assert.deepEqual(result, { ok: false, missing: ["nope"] });
    assert.deepEqual(state.positions.map((row) => row.templateId), ["t-fridge"]);
    assert.deepEqual(accessOf(state, "cook"), []);
  });
});

describe("syncUserToPosition", () => {
  it("должность с журналами — строгий режим ровно с ними", async () => {
    const { client, state } = fakeDb({
      users: [{ id: "anna", organizationId: ORG, jobPositionId: "pos-cook", isRoot: false, journalAccessMigrated: false }],
      access: [{ userId: "anna", templateCode: "fridge", canRead: true, canWrite: true, canFinalize: false }],
      positions: [
        { jobPositionId: "pos-cook", organizationId: ORG, templateId: "t-hygiene" },
        { jobPositionId: "pos-cook", organizationId: ORG, templateId: "t-cleaning" },
      ],
    });

    const codes = await syncUserToPosition({ organizationId: ORG, userId: "anna", positionId: "pos-cook" }, client);

    assert.deepEqual(codes, ["hygiene", "cleaning"]);
    assert.equal(state.users[0].journalAccessMigrated, true);
    assert.deepEqual(accessOf(state, "anna"), ["cleaning:rw-", `${CHECKLIST_CODE}:rwf`, "hygiene:rw-"]);
  });

  it("должность без журналов — снова видит все журналы", async () => {
    const { client, state } = fakeDb({
      users: [{ id: "anna", organizationId: ORG, jobPositionId: "pos-new", isRoot: false, journalAccessMigrated: true }],
      access: [{ userId: "anna", templateCode: "fridge", canRead: true, canWrite: true, canFinalize: false }],
    });

    const codes = await syncUserToPosition({ organizationId: ORG, userId: "anna", positionId: "pos-new" }, client);

    assert.deepEqual(codes, []);
    assert.equal(state.users[0].journalAccessMigrated, false);
    assert.deepEqual(accessOf(state, "anna"), []);
  });
});

describe("конструктор чек-листов — доступ человека, а не должности", () => {
  it("сохранение журналов должности не снимает выданный человеку конструктор", async () => {
    const { client, state } = fakeDb({
      users: [{ id: "chef", organizationId: ORG, jobPositionId: "pos-cook", isRoot: false, journalAccessMigrated: true }],
      access: [
        { userId: "chef", templateCode: "fridge", canRead: true, canWrite: true, canFinalize: false },
        { userId: "chef", templateCode: CHECKLIST_CODE, canRead: true, canWrite: false, canFinalize: false },
      ],
    });

    await writePositionJournals({ organizationId: ORG, positionId: "pos-cook", codes: ["hygiene"] }, client);

    assert.deepEqual(accessOf(state, "chef"), [`${CHECKLIST_CODE}:r--`, "hygiene:rw-"]);
  });

  it("кто видел все журналы, сохраняет конструктор, как и раньше, с полным доступом", async () => {
    const { client, state } = fakeDb({
      users: [
        { id: "cook", organizationId: ORG, jobPositionId: "pos-cook", isRoot: false, journalAccessMigrated: false },
        // Старая строка ничего не решала, пока человек видел все журналы.
        { id: "baker", organizationId: ORG, jobPositionId: "pos-cook", isRoot: false, journalAccessMigrated: false },
      ],
      access: [{ userId: "baker", templateCode: CHECKLIST_CODE, canRead: true, canWrite: false, canFinalize: false }],
    });

    await writePositionJournals({ organizationId: ORG, positionId: "pos-cook", codes: ["hygiene"] }, client);

    assert.deepEqual(accessOf(state, "cook"), [`${CHECKLIST_CODE}:rwf`, "hygiene:rw-"]);
    assert.deepEqual(accessOf(state, "baker"), [`${CHECKLIST_CODE}:rwf`, "hygiene:rw-"]);
  });

  it("переход на должность без журналов: конструктор остаётся за человеком", async () => {
    const { client, state } = fakeDb({
      users: [{ id: "anna", organizationId: ORG, jobPositionId: "pos-new", isRoot: false, journalAccessMigrated: true }],
      access: [
        { userId: "anna", templateCode: "fridge", canRead: true, canWrite: true, canFinalize: false },
        { userId: "anna", templateCode: CHECKLIST_CODE, canRead: true, canWrite: true, canFinalize: true },
      ],
    });

    await syncUserToPosition({ organizationId: ORG, userId: "anna", positionId: "pos-new" }, client);

    assert.equal(state.users[0].journalAccessMigrated, false);
    assert.deepEqual(accessOf(state, "anna"), [`${CHECKLIST_CODE}:rwf`]);
  });
});

describe("loadPositionJournalCodes", () => {
  it("коды журналов по должностям организации", async () => {
    const { client } = fakeDb({
      users: [],
      positions: [
        { jobPositionId: "pos-cook", organizationId: ORG, templateId: "t-hygiene" },
        { jobPositionId: "pos-cook", organizationId: ORG, templateId: "t-med" },
        { jobPositionId: "pos-waiter", organizationId: ORG, templateId: "t-med" },
        { jobPositionId: "pos-other", organizationId: "org-2", templateId: "t-med" },
      ],
    });

    const map = await loadPositionJournalCodes(ORG, client);

    assert.deepEqual(Object.fromEntries(map), { "pos-cook": ["hygiene", "med_books"], "pos-waiter": ["med_books"] });
  });
});

describe("«Автоматически выдавать доступ ко всем журналам» (2026-12-16)", () => {
  it("включили: флаг, строки должности остаются, люди снова идут за должностью, конструктор чек-листов — за ними", async () => {
    const { client, state } = fakeDb({
      users: [
        { id: "cook", organizationId: ORG, jobPositionId: "pos-cook", isRoot: false, journalAccessMigrated: true },
        { id: "anna", organizationId: ORG, jobPositionId: "pos-cook", isRoot: false, journalAccessMigrated: false },
        { id: "root", organizationId: ORG, jobPositionId: "pos-cook", isRoot: true, journalAccessMigrated: true },
      ],
      access: [
        { userId: "cook", templateCode: "fridge", canRead: true, canWrite: true, canFinalize: false },
        { userId: "cook", templateCode: CHECKLIST_CODE, canRead: true, canWrite: true, canFinalize: true },
        { userId: "root", templateCode: "fridge", canRead: true, canWrite: true, canFinalize: false },
      ],
      positions: [{ jobPositionId: "pos-cook", organizationId: ORG, templateId: "t-fridge" }],
      jobPositions: [{ id: "pos-cook", organizationId: ORG, journalsAuto: false }],
    });

    const result = await applyPositionJournals(
      { organizationId: ORG, positionId: "pos-cook", request: { action: "auto" } },
      client,
    );

    assert.deepEqual(result, { ok: true, userIds: ["cook", "anna"], journalsAuto: true, journalCodes: ["fridge"] });
    assert.equal(state.jobPositions[0].journalsAuto, true);
    assert.deepEqual(state.positions.map((row) => row.templateId), ["t-fridge"]);
    assert.equal(state.users.find((u) => u.id === "cook")?.journalAccessMigrated, false);
    assert.deepEqual(accessOf(state, "cook"), [`${CHECKLIST_CODE}:rwf`]);
    // ROOT не тронут.
    assert.equal(state.users.find((u) => u.id === "root")?.journalAccessMigrated, true);
    assert.deepEqual(accessOf(state, "root"), ["fridge:rw-"]);
  });

  it("выключили с отмеченными журналами: флаг снят, ровно эти журналы людям", async () => {
    const { client, state } = fakeDb({
      users: [{ id: "anna", organizationId: ORG, jobPositionId: "pos-cook", isRoot: false, journalAccessMigrated: false }],
      jobPositions: [{ id: "pos-cook", organizationId: ORG, journalsAuto: true }],
    });

    const result = await applyPositionJournals(
      { organizationId: ORG, positionId: "pos-cook", request: { action: "write", codes: ["hygiene"] } },
      client,
    );

    assert.deepEqual(result, { ok: true, userIds: ["anna"], journalsAuto: false, journalCodes: ["hygiene"] });
    assert.equal(state.jobPositions[0].journalsAuto, false);
    // Видела все журналы — конструктор чек-листов остаётся за ней.
    assert.deepEqual(accessOf(state, "anna"), [`${CHECKLIST_CODE}:rwf`, "hygiene:rw-"]);
  });

  it("выключили без списка: строки остаются, флаг снят, кэш людей сбросить", async () => {
    const { client, state } = fakeDb({
      users: [{ id: "anna", organizationId: ORG, jobPositionId: "pos-cook", isRoot: false, journalAccessMigrated: false }],
      positions: [{ jobPositionId: "pos-cook", organizationId: ORG, templateId: "t-hygiene" }],
      jobPositions: [{ id: "pos-cook", organizationId: ORG, journalsAuto: true }],
    });

    const result = await applyPositionJournals(
      { organizationId: ORG, positionId: "pos-cook", request: { action: "keep" } },
      client,
    );

    assert.deepEqual(result, { ok: true, userIds: ["anna"], journalsAuto: false, journalCodes: ["hygiene"] });
    assert.equal(state.jobPositions[0].journalsAuto, false);
    assert.equal(state.users[0].journalAccessMigrated, false);
  });

  it("старые должности перед правкой со стороны журнала: без строк — «авто», со строками — свой список", async () => {
    const { client, state } = fakeDb({
      users: [],
      positions: [{ jobPositionId: "pos-rows", organizationId: ORG, templateId: "t-hygiene" }],
      jobPositions: [
        { id: "pos-empty", organizationId: ORG, journalsAuto: null },
        { id: "pos-rows", organizationId: ORG, journalsAuto: null },
        { id: "pos-set", organizationId: ORG, journalsAuto: false },
        { id: "pos-other-org", organizationId: "org-2", journalsAuto: null },
      ],
    });

    await freezeLegacyPositionJournalModes(ORG, client);

    const auto = Object.fromEntries(state.jobPositions.map((row) => [row.id, row.journalsAuto]));
    assert.deepEqual(auto, { "pos-empty": true, "pos-rows": false, "pos-set": false, "pos-other-org": null });
  });

  it("переход на «авто»-должность со строками: человек идёт за должностью, а не получает её строки", async () => {
    const { client, state } = fakeDb({
      users: [{ id: "anna", organizationId: ORG, jobPositionId: "pos-cook", isRoot: false, journalAccessMigrated: true }],
      access: [{ userId: "anna", templateCode: "fridge", canRead: true, canWrite: true, canFinalize: false }],
      positions: [{ jobPositionId: "pos-cook", organizationId: ORG, templateId: "t-hygiene" }],
      jobPositions: [{ id: "pos-cook", organizationId: ORG, journalsAuto: true }],
    });

    const codes = await syncUserToPosition({ organizationId: ORG, userId: "anna", positionId: "pos-cook" }, client);

    assert.deepEqual(codes, []);
    assert.equal(state.users[0].journalAccessMigrated, false);
    assert.deepEqual(accessOf(state, "anna"), []);
  });
});

describe("правка со стороны журнала не превращает «все журналы» в «только этот»", () => {
  const writers = [
    "src/app/api/settings/journals/[code]/distribution/route.ts",
    "src/app/api/settings/journal-responsibles/[code]/route.ts",
    "src/app/api/settings/journal-responsibles/apply-presets/route.ts",
    "src/app/api/onboarding/apply/route.ts",
  ];
  for (const file of writers) {
    it(`${file}: старые должности получают явный флаг до записи строк`, () => {
      const source = readFileSync(file, "utf8");
      const freeze = source.indexOf("freezeLegacyPositionJournalModes(");
      const write = source.indexOf("jobPositionJournalAccess.deleteMany(");
      assert.ok(freeze > 0, "вызывает freezeLegacyPositionJournalModes");
      assert.ok(write > 0 && freeze < write, "до записи строк должностей");
    });
  }

  it("онбординг: фиксирует до создания должностей, а должностям набора ставит свой список", () => {
    const source = readFileSync("src/app/api/onboarding/apply/route.ts", "utf8");
    assert.ok(source.indexOf("freezeLegacyPositionJournalModes(") < source.indexOf("db.jobPosition.upsert("));
    assert.match(source, /journalsAuto: ids\.length === 0/);
  });
});
