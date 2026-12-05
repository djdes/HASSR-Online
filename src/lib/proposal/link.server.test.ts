import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import { signProposalLinkToken } from "./link";

/*
 * Строки веб-версии отправленного КП: создать при отправке, удалить, если
 * письмо не ушло, открыть по подписанной ссылке и посчитать открытия клиента
 * (сотрудники панели не считаются, испорченная ссылка — ничего не трогает).
 */

process.env.NEXTAUTH_SECRET ||= "kp-link-test-secret-0123456789";

const FILE = path.join(process.cwd(), "src/lib/proposal/link.server.ts");
/** Объекты из песочницы vm — с её прототипами: сравниваем по содержимому. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;
const require = createRequire(FILE);

type Row = {
  id: string;
  organizationId: string;
  vars: unknown;
  sentAt: Date;
  sentById: string | null;
  sentByName: string | null;
  openCount: number;
  firstOpenedAt: Date | null;
  lastOpenedAt: Date | null;
};

function harness() {
  const rows: Row[] = [];
  let seq = 0;
  const matches = (row: Row, where: Record<string, unknown>) =>
    Object.entries(where).every(([key, value]) => (row as unknown as Record<string, unknown>)[key] === value);
  const db = {
    clientProposalLink: {
      create: async ({ data }: { data: Partial<Row> }) => {
        seq += 1;
        const row: Row = {
          id: `cmxlink${String(seq).padStart(6, "0")}`,
          organizationId: String(data.organizationId),
          vars: data.vars,
          sentAt: new Date("2026-12-04T10:00:00.000Z"),
          sentById: data.sentById ?? null,
          sentByName: data.sentByName ?? null,
          openCount: 0,
          firstOpenedAt: null,
          lastOpenedAt: null,
        };
        rows.push(row);
        return { id: row.id };
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i -= 1) if (matches(rows[i], where)) rows.splice(i, 1);
        return { count: before - rows.length };
      },
      findUnique: async ({ where }: { where: { id: string } }) => rows.find((row) => row.id === where.id) ?? null,
      findFirst: async ({ where }: { where: { organizationId: string } }) =>
        rows.filter((row) => row.organizationId === where.organizationId).sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime())[0] ?? null,
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        let count = 0;
        for (const row of rows) {
          if (!matches(row, where)) continue;
          count += 1;
          for (const [key, value] of Object.entries(data)) {
            if (value && typeof value === "object" && "increment" in (value as object)) {
              (row as unknown as Record<string, number>)[key] += (value as { increment: number }).increment;
            } else (row as unknown as Record<string, unknown>)[key] = value;
          }
        }
        return { count };
      },
    },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const source = ts.transpileModule(readFileSync(FILE, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    process,
    require: (name: string) => (name === "@/lib/db" ? { db } : require(name)),
  });
  return { rows, mod: fakeModule.exports as Record<string, (...args: never[]) => Promise<unknown>> };
}

const VARS = {
  sphere: "restaurant",
  companyName: "ООО «БФС»",
  plan: "premium",
  individual: { cycle: "month", tiers: [{ from: 1, priceRub: 2299 }, { from: 50, priceRub: 1799 }], objects: 120 },
  validUntil: "2026-12-31",
};

test("created at send time with the sent vars and the sender; loaded by the signed link", async () => {
  const { rows, mod } = harness();
  const id = (await mod.createProposalLink({ organizationId: "org-1", vars: VARS, sentById: "root-1", sentByName: "Анна Петрова" } as never)) as string;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sentByName, "Анна Петрова");
  const loaded = (await mod.loadProposalLink(signProposalLinkToken(id) as never)) as { id: string; organizationId: string; vars: Record<string, unknown>; sentAt: Date };
  assert.equal(loaded.id, id);
  assert.equal(loaded.organizationId, "org-1");
  assert.equal(loaded.vars.companyName, "ООО «БФС»");
  assert.deepEqual(plain(loaded.vars.individual), VARS.individual);
  assert.equal(loaded.vars.validUntil, "2026-12-31");
  assert.equal(loaded.sentAt.toISOString(), "2026-12-04T10:00:00.000Z");
  assert.equal(await mod.loadProposalLink(`${id}.${"A".repeat(43)}` as never), null);
});

test("opens: the client is counted, staff and broken links are not", async () => {
  const { rows, mod } = harness();
  const id = (await mod.createProposalLink({ organizationId: "org-1", vars: VARS, sentById: "root-1", sentByName: null } as never)) as string;
  const token = signProposalLinkToken(id);
  const first = new Date("2026-12-05T08:00:00.000Z");
  const second = new Date("2026-12-06T09:30:00.000Z");
  assert.equal(await mod.registerProposalOpen(token as never, { staff: true } as never, first as never), "staff");
  assert.equal(rows[0].openCount, 0);
  assert.equal(await mod.registerProposalOpen(token as never, { staff: false } as never, first as never), "counted");
  assert.equal(await mod.registerProposalOpen(token as never, { staff: false } as never, second as never), "counted");
  assert.equal(rows[0].openCount, 2);
  assert.equal(rows[0].firstOpenedAt?.toISOString(), first.toISOString());
  assert.equal(rows[0].lastOpenedAt?.toISOString(), second.toISOString());
  assert.equal(await mod.registerProposalOpen(`${id}.${"B".repeat(43)}` as never, { staff: false } as never, second as never), "invalid");
  assert.equal(await mod.registerProposalOpen("garbage" as never, { staff: false } as never, second as never), "invalid");
  assert.equal(rows[0].openCount, 2);
  assert.deepEqual(plain(await mod.lastProposalLink("org-1" as never)), { sentAt: "2026-12-04T10:00:00.000Z", openCount: 2, lastOpenedAt: second.toISOString() });
  assert.equal(await mod.lastProposalLink("org-2" as never), null);
});

test("a failed send deletes the row: the link stops working and is not counted", async () => {
  const { rows, mod } = harness();
  const id = (await mod.createProposalLink({ organizationId: "org-1", vars: VARS, sentById: "root-1", sentByName: null } as never)) as string;
  await mod.deleteProposalLink(id as never);
  assert.equal(rows.length, 0);
  assert.equal(await mod.loadProposalLink(signProposalLinkToken(id) as never), null);
  assert.equal(await mod.registerProposalOpen(signProposalLinkToken(id) as never, { staff: false } as never), "invalid");
});
