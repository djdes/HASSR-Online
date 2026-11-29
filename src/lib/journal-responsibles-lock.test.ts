import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { db } from "@/lib/db";
import {
  archiveAndFreeOrgSlots,
  freeUserSlots,
  removeUserFromPointResponsibles,
  saveOrgJournalSlots,
  savePointJournalSlots,
} from "@/lib/journal-responsibles-points";

/**
 * Архив сотрудника и сохранение ответственных (2026-11-26). Архив читал
 * карту ответственных организации, делал ещё несколько запросов и писал
 * карту целиком обратно — сохранения ответственных за это время (и «null»
 * параллельного архива) терялись, и архивный человек снова становился
 * ответственным. Теперь обе записи идут под блокировкой строки и по
 * свежему чтению, а люди перепроверяются внутри неё.
 */

type UserRow = { organizationId: string; archivedAt: Date | null; isActive: boolean };

function fakeResponsiblesDb(state: {
  orgMap: unknown;
  buildings: Record<string, unknown>;
  users: Record<string, UserRow>;
  /** Вызывается сразу после проверки «живых» людей внутри сохранения. */
  afterLiveCheck?: () => void;
}) {
  const log: string[] = [];
  const locks = new Map<string, Promise<void>>();
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const clone = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T));
  const tx = (held: Array<() => void>) => ({
    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      const sql = strings.join("?");
      assert.match(sql, /FOR NO KEY UPDATE/);
      const table = /FROM "(\w+)"/.exec(sql)?.[1] ?? "?";
      const key = `${table}:${String(values[0])}`;
      log.push(`lock:${key}`);
      while (locks.has(key)) await locks.get(key);
      let release!: () => void;
      locks.set(key, new Promise<void>((resolve) => (release = resolve)));
      held.push(() => {
        locks.delete(key);
        release();
      });
      return [];
    },
    organization: {
      async findUnique() {
        await tick();
        return { journalResponsibleUsersJson: clone(state.orgMap) };
      },
      async update(args: { data: { journalResponsibleUsersJson: unknown } }) {
        await tick();
        log.push("write:org");
        state.orgMap = clone(args.data.journalResponsibleUsersJson);
        return {};
      },
    },
    building: {
      async findFirst(args: { where: { id: string } }) {
        await tick();
        return args.where.id in state.buildings ? { journalResponsibleUsersJson: clone(state.buildings[args.where.id]) } : null;
      },
      async update(args: { where: { id: string }; data: { journalResponsibleUsersJson: unknown } }) {
        await tick();
        log.push(`write:building:${args.where.id}`);
        state.buildings[args.where.id] = clone(args.data.journalResponsibleUsersJson);
        return {};
      },
    },
    user: {
      async findMany(args: { where: { id: { in: string[] }; organizationId: string } }) {
        await tick();
        const live = args.where.id.in
          .filter((id) => {
            const user = state.users[id];
            return user && user.organizationId === args.where.organizationId && user.isActive && user.archivedAt === null;
          })
          .map((id) => ({ id }));
        state.afterLiveCheck?.();
        return live;
      },
      async update(args: { where: { id: string }; data: Partial<UserRow> }) {
        await tick();
        Object.assign(state.users[args.where.id], args.data);
        return {};
      },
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
  const findMany = async () => Object.keys(state.buildings).map((id) => ({ id }));
  return { log, transaction, findMany };
}

const originalTransaction = db.$transaction;
const originalFindMany = db.building.findMany;
afterEach(() => {
  db.$transaction = originalTransaction;
  db.building.findMany = originalFindMany;
});

function install(fake: ReturnType<typeof fakeResponsiblesDb>) {
  db.$transaction = fake.transaction as unknown as typeof db.$transaction;
  db.building.findMany = fake.findMany as unknown as typeof db.building.findMany;
}

const archive = (userId: string) => (tx: { user: { update: (args: unknown) => Promise<unknown> } }) =>
  tx.user.update({ where: { id: userId }, data: { archivedAt: new Date("2026-11-26T10:00:00Z"), isActive: false } });

function users(): Record<string, UserRow> {
  return {
    ivan: { organizationId: "org-1", archivedAt: null, isActive: true },
    olga: { organizationId: "org-1", archivedAt: null, isActive: true },
  };
}

describe("freeUserSlots", () => {
  it("снимает человека со всех слотов и говорит, какие освободились", () => {
    const raw = { hygiene: { main: "ivan", verifier: "olga" }, fryer: { main: "olga", extra: "ivan" }, broken: "x" };
    const { maps, freed } = freeUserSlots(raw, "ivan");
    assert.deepEqual(maps, { hygiene: { main: null, verifier: "olga" }, fryer: { main: "olga", extra: null }, broken: "x" });
    assert.deepEqual(freed, [
      { journalCode: "hygiene", slotIds: ["main"] },
      { journalCode: "fryer", slotIds: ["extra"] },
    ]);
    assert.deepEqual(raw.hygiene, { main: "ivan", verifier: "olga" }, "исходник не меняется");
  });
});

describe("архив и сохранение ответственных организации", () => {
  it("сохранение другого журнала во время архива не теряется", async () => {
    const state = { orgMap: { hygiene: { main: "ivan" } } as unknown, buildings: {}, users: users() };
    install(fakeResponsiblesDb(state));
    const [freed] = await Promise.all([
      archiveAndFreeOrgSlots("org-1", "ivan", archive("ivan") as never),
      saveOrgJournalSlots("org-1", "fryer", { main: "olga" }),
    ]);
    assert.deepEqual(state.orgMap, { hygiene: { main: null }, fryer: { main: "olga" } });
    assert.deepEqual(freed, [{ journalCode: "hygiene", slotIds: ["main"] }]);
  });

  it("архивный сотрудник не возвращается в ответственные одновременным сохранением", async () => {
    for (const order of ["archive-first", "save-first"] as const) {
      const state = { orgMap: { hygiene: { main: "ivan" } } as unknown, buildings: {}, users: users() };
      install(fakeResponsiblesDb(state));
      const runArchive = () => archiveAndFreeOrgSlots("org-1", "ivan", archive("ivan") as never);
      const runSave = () => saveOrgJournalSlots("org-1", "fryer", { main: "ivan" });
      await Promise.all(order === "archive-first" ? [runArchive(), runSave()] : [runSave(), runArchive()]);
      assert.deepEqual(state.orgMap, { hygiene: { main: null }, fryer: { main: null } }, order);
    }
  });

  it("сохранение возвращает проверенную карту: чужих и архивных — пустыми", async () => {
    const state = {
      orgMap: {} as unknown,
      buildings: {},
      users: { ...users(), gone: { organizationId: "org-1", archivedAt: new Date(), isActive: false } },
    };
    install(fakeResponsiblesDb(state));
    const saved = await saveOrgJournalSlots("org-1", "hygiene", { main: "olga", verifier: "gone", extra: "stranger" });
    assert.deepEqual(saved, { main: "olga", verifier: null, extra: null });
    assert.deepEqual(state.orgMap, { hygiene: { main: "olga", verifier: null, extra: null } });
  });
});

describe("ответственные точки", () => {
  it("сохранение точки — под блокировкой её строки, с проверкой людей", async () => {
    const state = {
      orgMap: {} as unknown,
      buildings: { "b-1": { fryer: { main: "olga" } } as unknown },
      users: { ...users(), gone: { organizationId: "org-1", archivedAt: new Date(), isActive: false } },
    };
    const fake = fakeResponsiblesDb(state);
    install(fake);
    const saved = await savePointJournalSlots("org-1", "b-1", "hygiene", { main: "gone", verifier: "ivan" });
    assert.deepEqual(saved, { main: null, verifier: "ivan" });
    assert.deepEqual(state.buildings["b-1"], { fryer: { main: "olga" }, hygiene: { main: null, verifier: "ivan" } });
    assert.equal(fake.log[0], "lock:Building:b-1");
  });

  it("снятие архивного с точек не теряет одновременное сохранение точки", async () => {
    const state = {
      orgMap: {} as unknown,
      buildings: { "b-1": { hygiene: { main: "ivan" } } as unknown },
      users: users(),
    };
    install(fakeResponsiblesDb(state));
    await Promise.all([
      removeUserFromPointResponsibles("org-1", "ivan"),
      savePointJournalSlots("org-1", "b-1", "fryer", { main: "olga" }),
    ]);
    assert.deepEqual(state.buildings["b-1"], { hygiene: { main: null }, fryer: { main: "olga" } });
  });
  it("точка, которую сохраняют в момент архива, тоже очищается", async () => {
    // Сохранение точки уже проверило ivan «живым», но ещё не записало его,
    // когда архив закоммитился и запустил снятие с точек: снятие должно
    // дождаться блокировки точки и перечитать её, а не пропустить по
    // старому чтению.
    let remover: Promise<number> | null = null;
    const state: Parameters<typeof fakeResponsiblesDb>[0] = {
      orgMap: {},
      buildings: { "b-1": null },
      users: users(),
    };
    state.afterLiveCheck = () => {
      if (remover) return;
      // Архив закоммитился уже после проверки — и сразу снимает с точек.
      state.users.ivan.archivedAt = new Date();
      state.users.ivan.isActive = false;
      remover = removeUserFromPointResponsibles("org-1", "ivan");
    };
    install(fakeResponsiblesDb(state));
    const saved = await savePointJournalSlots("org-1", "b-1", "hygiene", { main: "ivan" });
    assert.deepEqual(saved, { main: "ivan" }, "сохранение успело проверить ivan живым");
    assert.ok(remover);
    await remover;
    assert.deepEqual(state.buildings["b-1"], { hygiene: { main: null } });
  });
});

describe("кто пишет карты ответственных", () => {
  it("архив и каскад ответственных пишут через блокирующие помощники", () => {
    const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
    const archiveRoute = read("src/app/api/staff/[id]/archive/route.ts");
    assert.match(archiveRoute, /archiveAndFreeOrgSlots\(orgId, user\.id,/);
    assert.doesNotMatch(archiveRoute, /journalResponsibleUsersJson: slotsByJournal/);
    const cascade = read("src/lib/journal-responsibles-cascade.ts");
    assert.match(cascade, /saveOrgJournalSlots\(organizationId, journalCode, slotUsers\)/);
    assert.doesNotMatch(cascade, /data: \{ journalResponsibleUsersJson: allOrgSlots as never \}/);
  });
});
