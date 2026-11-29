import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { db } from "@/lib/db";
import { setDisabledJournalCodes, setJournalCodeEnabled, setPointJournalEnabled } from "@/lib/disabled-journals";

/**
 * Фейк Postgres для набора журналов: строки организации и точек в памяти,
 * `SELECT … FOR NO KEY UPDATE` держит блокировку до конца «транзакции». Каждая
 * операция уступает ход — одновременные вызовы перемешиваются, как в базе.
 */
type Row = { disabledJournalCodes: unknown; disabledPaperJournalIds: unknown };

function fakeJournalDb(state: { org: Row; buildings: Record<string, Row> }) {
  const log: string[] = [];
  let lockTail: Promise<void> = Promise.resolve();
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const tx = (release: { fn: (() => void) | null }) => ({
    async $queryRaw(strings: TemplateStringsArray) {
      const sql = strings.join("?");
      log.push(sql.includes("FOR NO KEY UPDATE") ? "lock" : sql);
      const previous = lockTail;
      let done!: () => void;
      lockTail = new Promise<void>((resolve) => (done = resolve));
      await previous;
      release.fn = done;
      return [];
    },
    organization: {
      async findUnique() {
        await tick();
        log.push("read-org");
        return clone(state.org);
      },
      async update(args: { data: Partial<Row> }) {
        await tick();
        log.push("write-org");
        Object.assign(state.org, clone(args.data));
        return state.org;
      },
    },
    building: {
      async findMany() {
        await tick();
        log.push("read-buildings");
        return Object.entries(state.buildings).map(([id, row]) => ({ id, ...clone(row) }));
      },
      async update(args: { where: { id: string }; data: Partial<Row> }) {
        await tick();
        log.push(`write-building:${args.where.id}`);
        Object.assign(state.buildings[args.where.id], clone(args.data));
        return state.buildings[args.where.id];
      },
    },
  });
  const transaction = async (fn: (client: unknown) => Promise<unknown>) => {
    const release: { fn: (() => void) | null } = { fn: null };
    try {
      return await fn(tx(release));
    } finally {
      release.fn?.();
    }
  };
  return { log, transaction };
}

const original = db.$transaction;
afterEach(() => {
  db.$transaction = original;
});

function install(fake: ReturnType<typeof fakeJournalDb>) {
  db.$transaction = fake.transaction as unknown as typeof db.$transaction;
}

describe("setJournalCodeEnabled — переключатель «Включён» страницы журнала", () => {
  it("выключает один журнал точке и не включает её свои выключенные", async () => {
    const state = {
      org: { disabledJournalCodes: ["fryer"], disabledPaperJournalIds: [] },
      buildings: {
        a: { disabledJournalCodes: ["fryer", "ppe"], disabledPaperJournalIds: null },
        b: { disabledJournalCodes: null, disabledPaperJournalIds: null },
      },
    };
    const fake = fakeJournalDb(state);
    install(fake);
    const result = await setJournalCodeEnabled("org-1", "hygiene", false, "a");
    assert.deepEqual(result.disabled.sort(), ["fryer", "hygiene", "ppe"]);
    assert.equal(result.changed, true);
    assert.deepEqual((state.buildings.a.disabledJournalCodes as string[]).sort(), ["fryer", "hygiene", "ppe"]);
    assert.deepEqual(state.org.disabledJournalCodes, ["fryer"]);
    // Сначала блокировка строки организации, потом свежее чтение.
    assert.equal(fake.log[0], "lock");
    assert.ok(fake.log.indexOf("read-org") > 0);
  });

  it("одновременные переключения двух журналов одной точки не теряют друг друга", async () => {
    const state = {
      org: { disabledJournalCodes: [], disabledPaperJournalIds: [] },
      buildings: { a: { disabledJournalCodes: ["ppe"], disabledPaperJournalIds: null } },
    };
    install(fakeJournalDb(state));
    await Promise.all([
      setJournalCodeEnabled("org-1", "hygiene", false, "a"),
      setJournalCodeEnabled("org-1", "fryer", false, "a"),
    ]);
    assert.deepEqual((state.buildings.a.disabledJournalCodes as string[]).sort(), ["fryer", "hygiene", "ppe"]);
  });

  it("уже в нужном состоянии — ничего не пишет", async () => {
    const state = {
      org: { disabledJournalCodes: ["fryer"], disabledPaperJournalIds: [] },
      buildings: {},
    };
    const fake = fakeJournalDb(state);
    install(fake);
    const result = await setJournalCodeEnabled("org-1", "fryer", false, null);
    assert.deepEqual(result, { disabled: ["fryer"], changed: false });
    assert.ok(!fake.log.some((entry) => entry.startsWith("write")));
  });

  it("точка не этой организации — набор организации", async () => {
    const state = {
      org: { disabledJournalCodes: ["fryer"], disabledPaperJournalIds: [] },
      buildings: {},
    };
    install(fakeJournalDb(state));
    const result = await setJournalCodeEnabled("org-1", "fryer", true, "foreign");
    assert.deepEqual(result, { disabled: [], changed: true });
    assert.deepEqual(state.org.disabledJournalCodes, []);
  });
});

describe("setDisabledJournalCodes — полный набор экрана настроек", () => {
  it("пишет как раньше, но под блокировкой строки организации", async () => {
    const state = {
      org: { disabledJournalCodes: ["fryer"], disabledPaperJournalIds: [] },
      buildings: { a: { disabledJournalCodes: null, disabledPaperJournalIds: null } },
    };
    const fake = fakeJournalDb(state);
    install(fake);
    const stored = await setDisabledJournalCodes("org-1", ["ppe", "ppe"], "a");
    assert.deepEqual(stored, ["ppe"]);
    assert.deepEqual(state.buildings.a.disabledJournalCodes, ["ppe"]);
    assert.equal(fake.log[0], "lock");
  });
});

describe("setPointJournalEnabled — «Журналы точек»", () => {
  it("пишет по свежему набору под блокировкой и не откатывает правку со страницы журнала", async () => {
    const state = {
      org: { disabledJournalCodes: [], disabledPaperJournalIds: [] },
      buildings: {
        a: { disabledJournalCodes: null, disabledPaperJournalIds: null },
        b: { disabledJournalCodes: null, disabledPaperJournalIds: null },
      },
    };
    const fake = fakeJournalDb(state);
    install(fake);
    await Promise.all([
      setJournalCodeEnabled("org-1", "hygiene", false, "a"),
      setPointJournalEnabled("org-1", "b", "fryer", false),
    ]);
    assert.deepEqual(state.buildings.a.disabledJournalCodes, ["hygiene"]);
    assert.deepEqual(state.buildings.b.disabledJournalCodes, ["fryer"]);
    assert.equal(fake.log.filter((entry) => entry === "lock").length, 2);
  });

  it("экран «Журналы точек» пишет через него", () => {
    const route = readFileSync(path.join(process.cwd(), "src/app/api/journals/points/route.ts"), "utf8");
    assert.match(route, /setPointJournalEnabled\(organizationId, target, code, enabled\)/);
    assert.doesNotMatch(route, /db\.\$transaction\(\[/);
  });
});
