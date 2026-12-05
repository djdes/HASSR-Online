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
  channels: unknown;
  revokedAt: Date | null;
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
          sentAt: new Date(Date.parse("2026-12-04T10:00:00.000Z") + (seq - 1) * 60_000),
          sentById: data.sentById ?? null,
          sentByName: data.sentByName ?? null,
          openCount: 0,
          firstOpenedAt: null,
          lastOpenedAt: null,
          channels: data.channels ?? null,
          revokedAt: null,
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
      findMany: async ({ where, take }: { where: { organizationId: string }; orderBy: unknown; take?: number }) =>
        rows
          .filter((row) => row.organizationId === where.organizationId)
          .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime())
          .slice(0, take ?? rows.length),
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
  assert.equal(await mod.registerProposalOpen(token as never, { staff: false } as never, first as never), "first");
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

test("first open of a client is «first» (for the sender's alert), later ones «counted»; staff — no counters", async () => {
  const { rows, mod } = harness();
  const id = (await mod.createProposalLink({ organizationId: "org-1", vars: VARS, sentById: "root-1", sentByName: null } as never)) as string;
  const token = signProposalLinkToken(id);
  assert.equal(await mod.registerProposalOpen(token as never, { staff: true } as never), "staff");
  assert.equal(rows[0].openCount, 0);
  assert.equal(rows[0].firstOpenedAt, null);
  assert.equal(await mod.registerProposalOpen(token as never, { staff: false } as never, new Date("2026-12-05T08:00:00.000Z") as never), "first");
  assert.equal(await mod.registerProposalOpen(token as never, { staff: false } as never, new Date("2026-12-05T09:00:00.000Z") as never), "counted");
  assert.equal(rows[0].openCount, 2);
});

test("revoke: the link stops opening and counting; another org's id or a second revoke — false", async () => {
  const { rows, mod } = harness();
  const id = (await mod.createProposalLink({ organizationId: "org-1", vars: VARS, sentById: "root-1", sentByName: null } as never)) as string;
  const token = signProposalLinkToken(id);
  const at = new Date("2026-12-05T10:00:00.000Z");
  const revokedAt = () => rows[0].revokedAt;
  assert.equal(await mod.revokeProposalLink("org-2" as never, id as never, at as never), false);
  assert.equal(revokedAt(), null);
  assert.equal(await mod.revokeProposalLink("org-1" as never, id as never, at as never), true);
  assert.equal(revokedAt()?.toISOString(), at.toISOString());
  assert.equal(await mod.revokeProposalLink("org-1" as never, id as never, new Date() as never), false);
  assert.equal(revokedAt()?.toISOString(), at.toISOString(), "the first revoke date stays");
  assert.equal(await mod.loadProposalLink(token as never), null);
  assert.equal(await mod.registerProposalOpen(token as never, { staff: false } as never), "invalid");
  assert.equal(rows[0].openCount, 0);
  assert.equal(await mod.revokeProposalLink("org-1" as never, "missing-id" as never), false);
});

test("channels: stored at creation, replaced after the send; garbage dropped", async () => {
  const { rows, mod } = harness();
  const id = (await mod.createProposalLink({
    organizationId: "org-1",
    vars: VARS,
    sentById: "root-1",
    sentByName: null,
    channels: { email: [], telegram: [], max: [], link: true },
  } as never)) as string;
  assert.deepEqual(plain(rows[0].channels), { email: [], telegram: [], max: [], link: true });
  await mod.setProposalLinkChannels(id as never, { email: ["a@cafe.example"], telegram: ["Ольга"], max: [], link: false } as never);
  assert.deepEqual(plain(rows[0].channels), { email: ["a@cafe.example"], telegram: ["Ольга"], max: [], link: false });
  const normalize = mod.normalizeLinkChannels as unknown as (value: unknown) => unknown;
  assert.equal(normalize(null), null);
  assert.equal(normalize("x"), null);
  assert.equal(normalize([]), null);
  assert.deepEqual(plain(normalize({ email: ["a@cafe.example", 5, " "], telegram: "Ольга", max: [null, "Пётр"], link: "yes" })), {
    email: ["a@cafe.example"],
    telegram: [],
    max: ["Пётр"],
    link: false,
  });
});

test("history: newest first, variant and plan from the sent vars (missing — «Подробно», «Стандарт»), channels, opens, revoke", async () => {
  const { mod } = harness();
  const old = (await mod.createProposalLink({ organizationId: "org-1", vars: { ...VARS, plan: "vip", layout: undefined }, sentById: "root-1", sentByName: "Анна" } as never)) as string;
  const fresh = (await mod.createProposalLink({
    organizationId: "org-1",
    vars: { ...VARS, layout: "faq" },
    sentById: "root-1",
    sentByName: "Пётр",
    channels: { email: ["a@cafe.example"], telegram: [], max: ["Ольга"], link: false },
  } as never)) as string;
  await mod.createProposalLink({ organizationId: "org-2", vars: VARS, sentById: "root-1", sentByName: null } as never);
  await mod.registerProposalOpen(signProposalLinkToken(fresh) as never, { staff: false } as never, new Date("2026-12-05T08:00:00.000Z") as never);
  await mod.revokeProposalLink("org-1" as never, old as never, new Date("2026-12-05T09:00:00.000Z") as never);
  const history = plain(await mod.listProposalHistory("org-1" as never)) as Array<Record<string, unknown>>;
  assert.equal(history.length, 2);
  assert.equal(history[0].id, fresh);
  assert.equal(history[0].layout, "faq");
  assert.equal(history[0].plan, "premium");
  assert.equal(history[0].sentByName, "Пётр");
  assert.deepEqual(history[0].channels, { email: ["a@cafe.example"], telegram: [], max: ["Ольга"], link: false });
  assert.equal(history[0].openCount, 1);
  assert.equal(history[0].lastOpenedAt, "2026-12-05T08:00:00.000Z");
  assert.equal(history[0].revokedAt, null);
  assert.match(String(history[0].url), new RegExp(`/kp/c/${fresh}\\.[A-Za-z0-9_-]{43}$`));
  assert.equal(history[0].pdfUrl, `${history[0].url}/pdf`);
  assert.equal(history[1].id, old);
  assert.equal(history[1].layout, "detailed");
  assert.equal(history[1].plan, "vip");
  assert.equal(history[1].channels, null, "old rows have no channels");
  assert.equal(history[1].revokedAt, "2026-12-05T09:00:00.000Z");
  assert.equal(((await mod.listProposalHistory("org-1" as never, 1 as never)) as unknown[]).length, 1);
});
