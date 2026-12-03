import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { findOrCreateOrgInspectorQr } from "./inspector-qr-service";
import { INSPECTOR_QR_OPEN_PERIOD_TO } from "./inspector-qr";

type Row = { id: string; organizationId: string; buildingId: string | null; revokedAt: Date | null; expiresAt: Date; periodTo: Date; tokenHash?: string };
async function withStore(run: (rows: Row[], locks: string[]) => Promise<void>) {
  const original = db.$transaction;
  const secret = process.env.EQUIPMENT_QR_TOKEN_SECRET;
  process.env.EQUIPMENT_QR_TOKEN_SECRET = "test-inspector-qr-secret";
  const rows: Row[] = [];
  const seenLocks: string[] = [];
  const pending = new Map<string, Promise<void>>();
  db.$transaction = (async (operation: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
    let release: (() => void) | undefined;
    const tx = {
      $executeRaw: async (_sql: unknown, key: string) => {
        seenLocks.push(key);
        const previous = pending.get(key) ?? Promise.resolve();
        const held = new Promise<void>(resolve => { release = resolve; });
        pending.set(key, previous.then(() => held));
        await previous;
        return 1;
      },
      building: { findFirst: async ({ where }: { where: { id: string; organizationId: string } }) => where.id === "point-a" && where.organizationId === "org-a" ? { id: "point-a" } : null },
      organization: { findUnique: async () => ({ timezone: "UTC" }) },
      inspectorToken: {
        findFirst: async ({ where }: { where: { organizationId: string; buildingId: string | null; expiresAt: { gt: Date } } }) => {
          await new Promise(resolve => setTimeout(resolve, 2));
          return rows.filter(row => row.organizationId === where.organizationId && row.buildingId === where.buildingId && !row.revokedAt && row.expiresAt > where.expiresAt.gt && row.periodTo.getTime() === INSPECTOR_QR_OPEN_PERIOD_TO.getTime()).sort((a, b) => b.expiresAt.getTime() - a.expiresAt.getTime())[0] ?? null;
        },
        create: async ({ data }: { data: Omit<Row, "id" | "revokedAt"> }) => {
          const row = { ...data, id: `qr-${rows.length + 1}`, revokedAt: null };
          rows.push(row); return row;
        },
        update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
          const row = rows.find(row => row.id === where.id)!;
          Object.assign(row, data); return row;
        },
      },
    } as unknown as Prisma.TransactionClient;
    try { return await operation(tx); } finally { release?.(); }
  }) as typeof db.$transaction;
  try { await run(rows, seenLocks); } finally {
    db.$transaction = original;
    if (secret === undefined) delete process.env.EQUIPMENT_QR_TOKEN_SECRET; else process.env.EQUIPMENT_QR_TOKEN_SECRET = secret;
  }
}

test("default QR is created once and reused by concurrent page loads", () => withStore(async (rows, locks) => {
  const results = await Promise.all(Array.from({ length: 5 }, () => findOrCreateOrgInspectorQr("org-a", "manager", "point-a")));
  assert.equal(rows.length, 1);
  assert.equal(new Set(results.map(row => row.id)).size, 1);
  assert.equal(results.filter(row => row.created).length, 1);
  assert.equal(new Set(locks).size, 1);
  assert.ok(rows[0].tokenHash && !rows[0].tokenHash.startsWith("pending:"));
}));

test("organization and object defaults have distinct identities", () => withStore(async rows => {
  const org = await findOrCreateOrgInspectorQr("org-a", "manager");
  const point = await findOrCreateOrgInspectorQr("org-a", "manager", "point-a");
  assert.notEqual(org.id, point.id);
  assert.deepEqual(rows.map(row => row.buildingId), [null, "point-a"]);
  await assert.rejects(findOrCreateOrgInspectorQr("other-org", "manager", "point-a"));
}));

test("expired and revoked links remain invalid when a fresh default is prepared", () => withStore(async rows => {
  const old = await findOrCreateOrgInspectorQr("org-a", "manager");
  rows[0].revokedAt = new Date();
  const next = await findOrCreateOrgInspectorQr("org-a", "manager");
  assert.notEqual(old.id, next.id);
  assert.ok(rows[0].revokedAt);
  rows[1].expiresAt = new Date(0);
  const fresh = await findOrCreateOrgInspectorQr("org-a", "manager");
  assert.notEqual(fresh.id, next.id);
  assert.equal(rows[1].expiresAt.getTime(), 0);
}));

test("legacy marker or changed signing key cannot make the default QR unusable", () => withStore(async rows => {
  const legacy = await findOrCreateOrgInspectorQr("org-a", "manager");
  rows[0].tokenHash = "legacy-random-token-hash";
  const usable = await findOrCreateOrgInspectorQr("org-a", "manager");
  assert.notEqual(usable.id, legacy.id);
  assert.equal(rows[0].tokenHash, "legacy-random-token-hash");
  assert.equal((await findOrCreateOrgInspectorQr("org-a", "manager")).id, usable.id);
}));
