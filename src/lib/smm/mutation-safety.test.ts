import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { Prisma } from "@prisma/client";

const require = createRequire(import.meta.url);
const requestKey = "31fd83fb-070b-4457-a631-9867c7d2819a";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function fixture(quality?: (text: string) => Promise<void>) {
  const saved = new Map<string, NodeJS.Module | undefined>();
  let clock = Date.parse("2026-12-01T00:00:00Z");
  const post = {
    id: "source", text: "Original content", images: [] as string[], media: null, poll: null,
    channelId: "channel", channel: { platform: "telegram", chatId: "-1001", link: null, removed: false },
    status: "draft", approval: "none", approvalHash: null, overrideHash: null, forcedById: null,
    groupingId: null, campaignId: null, scheduledAt: null, sentAt: null, attempts: 0,
    buttonText: null, buttonUrl: null, campaign: null, rubric: null, updatedAt: new Date(clock),
  };
  const sent: string[] = [];
  const versions: Record<string, unknown>[] = [];
  const copies = new Map<string, Record<string, unknown> & { id: string }>();
  let uniqueConflicts = 0;
  function matches(where: Record<string, unknown>) {
    if (where.id && where.id !== post.id) return false;
    if (typeof where.status === "string" && where.status !== post.status) return false;
    if (where.status && typeof where.status === "object" && "in" in where.status && !(where.status.in as string[]).includes(post.status)) return false;
    if (where.updatedAt instanceof Date && where.updatedAt.getTime() !== post.updatedAt.getTime()) return false;
    return !(where.approval && post.approval === "pending");
  }
  function apply(data: Record<string, unknown>) {
    const target = post as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries(data)) {
      target[key] = value && typeof value === "object" && "increment" in value
        ? Number(target[key]) + Number(value.increment) : structuredClone(value);
    }
    post.updatedAt = data.updatedAt instanceof Date ? new Date(data.updatedAt) : new Date(++clock);
  }
  const tables = {
    maxChannelPost: {
      findUnique: async ({ where }: { where: Record<string, unknown> }) => where.recurrenceKey
        ? structuredClone(copies.get(String(where.recurrenceKey)) ?? null) : structuredClone(post),
      findUniqueOrThrow: async () => structuredClone(post),
      findMany: async () => [],
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        if (!matches(where)) return { count: 0 };
        apply(data); return { count: 1 };
      },
      update: async ({ data }: { data: Record<string, unknown> }) => { apply(data); return structuredClone(post); },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const key = String(data.recurrenceKey);
        if (copies.has(key)) {
          uniqueConflicts++;
          throw new Prisma.PrismaClientKnownRequestError("Duplicate recurrence key", { code: "P2002", clientVersion: "fixture" });
        }
        const copy = { ...structuredClone(data), id: `copy-${copies.size}` };
        copies.set(key, copy); return copy;
      },
    },
    maxChannelPostVersion: {
      create: async ({ data }: { data: Record<string, unknown> }) => { versions.push(structuredClone(data)); return data; },
      findFirst: async () => ({ text: "Restored content", buttonText: null, buttonUrl: null }),
    },
  };
  let transactionTail: Promise<unknown> = Promise.resolve();
  async function transaction<T>(work: (tx: typeof tables) => Promise<T>): Promise<T> {
    const result = transactionTail.then(async () => {
      const snapshot = structuredClone(post), count = versions.length;
      try { return await work(tables); }
      catch (error) { Object.assign(post, snapshot); versions.splice(count); throw error; }
    });
    transactionTail = result.catch(() => undefined);
    return result;
  }
  function stub(path: string, exports: unknown) {
    const id = require.resolve(path);
    if (!saved.has(id)) saved.set(id, require.cache[id]);
    require.cache[id] = { id, filename: id, loaded: true, exports } as NodeJS.Module;
  }
  function fresh(path: string) {
    const id = require.resolve(path);
    if (!saved.has(id)) saved.set(id, require.cache[id]);
    delete require.cache[id]; return require(path);
  }
  stub("../db", { db: { ...tables, $transaction: transaction } });
  stub("../auth-helpers", { requireRoot: async () => ({ user: { id: "fixture-root" } }) });
  stub("./service.server", {
    qualityFor: async (draft: { text: string }) => { await quality?.(draft.text); return { verdict: "ready", score: 90 }; },
    assertQualityGate: () => {}, newShortCode: () => "fixture-code",
    QualityGateError: class extends Error {},
  });
  stub("./external-publish.server", { validateChannelTargets: async () => {} });
  stub("./link-check.server", { checkPostLinks: async () => [] });
  stub("../platform-admin", { notifyPlatformAdmin: async () => {} });
  stub("../max/telegram-channel.server", { sendTelegramPost: async (_channel: unknown, draft: { text: string }) => {
    sent.push(draft.text); return { messageIds: [42], url: null };
  } });
  const pipeline = fresh("../max/channel.server");
  fresh("../max/channel-api.server");
  const route = fresh("../../app/api/root/max-channel/posts/[id]/route");
  const actions = fresh("../../app/api/root/max-channel/posts/[id]/actions/route");
  const context = { params: Promise.resolve({ id: post.id }) };
  const request = (body: unknown, method: string) => new Request("http://localhost/api/root/max-channel/posts/source", {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return {
    post, sent, versions, copies,
    conflicts: () => uniqueConflicts,
    patch: (text: string) => route.PATCH(request({ text, images: [] }, "PATCH"), context) as Promise<Response>,
    action: (body: unknown) => actions.POST(request(body, "POST"), context) as Promise<Response>,
    publish: () => pipeline.publishPost(post.id) as Promise<{ ok: boolean }>,
    close: () => { for (const [id, value] of saved) { if (value) require.cache[id] = value; else delete require.cache[id]; } },
  };
}

test("a delayed PATCH cannot reopen a delivered post or create a history entry", async () => {
  const entered = deferred(), release = deferred();
  const f = fixture(async (text) => { if (text === "Edited content") { entered.resolve(); await release.promise; } });
  try {
    const edit = f.patch("Edited content");
    await entered.promise;
    assert.equal((await f.publish()).ok, true);
    release.resolve();
    assert.equal((await edit).status, 409);
    assert.equal(f.post.status, "sent");
    assert.equal(f.post.text, "Original content");
    assert.equal(f.versions.length, 0);
    assert.equal((await f.publish()).ok, false);
    assert.deepEqual(f.sent, ["Original content"]);
  } finally { release.resolve(); f.close(); }
});

test("concurrent edits of one revision accept one change and one history entry", async () => {
  const ready = deferred(), release = deferred(); let entered = 0;
  const f = fixture(async () => { if (++entered === 2) ready.resolve(); await release.promise; });
  try {
    const first = f.patch("First edit"), second = f.patch("Second edit");
    await ready.promise; release.resolve();
    const statuses = await Promise.all([first, second].map(async (response) => (await response).status));
    assert.deepEqual(statuses.sort(), [200, 409]);
    assert.equal(f.versions.length, 1);
    assert.equal(f.versions[0].text, "Original content");
  } finally { release.resolve(); f.close(); }
});

test("approval calculated for an old revision cannot approve a concurrent edit", async () => {
  const entered = deferred(), release = deferred();
  const f = fixture(async () => { entered.resolve(); await release.promise; });
  try {
    f.post.status = "review"; f.post.approval = "pending";
    const approval = f.action({ action: "approve" });
    await entered.promise;
    f.post.text = "Changed after review"; f.post.updatedAt = new Date(f.post.updatedAt.getTime() + 1);
    release.resolve();
    assert.equal((await approval).status, 409);
    assert.equal(f.post.approval, "pending");
    assert.equal(f.post.approvalHash, null);
  } finally { release.resolve(); f.close(); }
});

test("an edit advances its revision even when the previous timestamp is ahead of the clock", async () => {
  const f = fixture();
  try {
    const previous = Date.now() + 10_000;
    f.post.updatedAt = new Date(previous);
    assert.equal((await f.patch("New revision")).status, 200);
    assert.ok(f.post.updatedAt.getTime() > previous);
  } finally { f.close(); }
});

test("ordinary copy requires a request key and replays return the original copy", async () => {
  const f = fixture();
  try {
    assert.equal((await f.action({ action: "duplicate", repeatWeeks: 0 })).status, 400);
    assert.equal(f.copies.size, 0);
    const body = { action: "duplicate", repeatWeeks: 0, requestKey };
    const first = await (await f.action(body)).json();
    const retry = await (await f.action(body)).json();
    assert.deepEqual(retry.ids, first.ids); assert.equal(f.copies.size, 1);
    await f.action({ ...body, requestKey: "083f0f3f-2bf3-40c3-85bc-389e02bdb242" });
    assert.equal(f.copies.size, 2);
  } finally { f.close(); }
});

test("concurrent copy replays reconcile the unique-key race", async () => {
  const f = fixture();
  try {
    const body = { action: "duplicate", repeatWeeks: 0, requestKey };
    const responses = await Promise.all([f.action(body), f.action(body)]);
    assert.deepEqual(responses.map(r => r.status), [200, 200]);
    const [first, retry] = await Promise.all(responses.map(r => r.json()));
    assert.deepEqual(first.ids, retry.ids); assert.equal(f.copies.size, 1);
    assert.ok(f.conflicts() > 0);
  } finally { f.close(); }
});

test("concurrent finite-repeat replays create one series", async () => {
  const f = fixture();
  try {
    const body = { action: "duplicate", everyDays: 3, count: 3, requestKey };
    const responses = await Promise.all([f.action(body), f.action(body)]);
    assert.deepEqual(responses.map(r => r.status), [200, 200]);
    const [first, retry] = await Promise.all(responses.map(r => r.json()));
    assert.deepEqual(first.ids, retry.ids); assert.equal(f.copies.size, 3);
  } finally { f.close(); }
});
