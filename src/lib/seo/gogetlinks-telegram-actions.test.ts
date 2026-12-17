import assert from "node:assert/strict";
import test from "node:test";
import { PLATFORM_SECTION_KEYS } from "@/lib/platform-access";
import {
  type GglCronAlertOptions,
  notifyGglPlacementEvents,
  notifyGglSlotsReadyForApproval,
  notifyGglWebmasterReplies,
  resolveGglDigestWindow,
  runGglCronPass,
} from "@/lib/seo/gogetlinks-cron.server";
import { acceptGglPlacement, GglPlacementReviewError } from "@/lib/seo/gogetlinks-placement-accept.server";

type Claim = { value: string; updatedAt: Date };

function settingsStore(now: () => Date) {
  const claims = new Map<string, Claim>();
  return {
    claims,
    platformSetting: {
      createMany: async ({ data: [{ key, value }] }: { data: { key: string; value: string }[] }) => {
        if (claims.has(key)) return { count: 0 };
        claims.set(key, { value, updatedAt: now() });
        return { count: 1 };
      },
      updateMany: async () => ({ count: 0 }),
      deleteMany: async ({ where }: { where: { key: string; value?: string } }) => {
        const item = claims.get(where.key);
        if (item && (!where.value || item.value === where.value)) claims.delete(where.key);
        return { count: 1 };
      },
      update: async ({ where, data }: { where: { key: string }; data: { value: string } }) => {
        claims.set(where.key, { value: data.value, updatedAt: now() });
      },
      upsert: async ({ where, create }: { where: { key: string }; create: { value: string } }) => {
        claims.set(where.key, { value: create.value, updatedAt: now() });
      },
    },
  };
}

const callbacks = (markup: GglCronAlertOptions["reply_markup"]) =>
  (markup?.inline_keyboard ?? []).flat().flatMap(button => ("callback_data" in button ? [button.callback_data] : []));
const urls = (markup: GglCronAlertOptions["reply_markup"]) =>
  (markup?.inline_keyboard ?? []).flat().flatMap(button => ("url" in button ? [button.url] : []));

test("ready slots get one approval message each with approve + open buttons; failures release the claim", async () => {
  const now = new Date("2026-12-17T08:00:00Z");
  const store = settingsStore(() => now);
  const target = "https://wesetup.ru/journals-info";
  const fit = {
    version: 1, targetUrl: target, checkedAt: Date.now(), level: "topic", score: 4,
    publications: [{ title: "A", url: "https://donor.example/a" }, { title: "B", url: "https://donor.example/b" }],
  };
  const slotId = "ckslotready000000000000001";
  const client = {
    ...store,
    gglPlannedSlot: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        assert.equal(where.status, "pending_approval");
        assert.deepEqual(where.scheduledDate, { lte: "2026-12-17" });
        return [
          { id: slotId, status: "pending_approval", donorSiteId: 7, donorDomain: "donor.example", targetUrl: target, anchor: "журнал <b>",
            donorMetricsJson: { siteFit: fit }, scheduledDate: "2026-12-17", estimatedPriceRub: 1250, maxPriceRub: 1500 },
          { id: "ckslotnotready0000000000001", status: "pending_approval", donorSiteId: 8, donorDomain: "x.example", targetUrl: target, anchor: "a",
            donorMetricsJson: null, scheduledDate: "2026-12-17", estimatedPriceRub: null, maxPriceRub: 900 },
        ];
      },
    },
  };
  const sent: { text: string; opts?: GglCronAlertOptions }[] = [];
  let deliver = false;
  const run = () => notifyGglSlotsReadyForApproval(now, "2026-12-17", {
    client: client as never,
    notifyAdmins: async (text, opts) => { sent.push({ text, opts }); return deliver; },
  });
  assert.equal(await run(), 0);
  assert.equal(store.claims.size, 0, "failed delivery stays eligible");
  deliver = true;
  assert.equal(await run(), 1);
  assert.equal(await run(), 0, "deduped per slot");
  assert.equal(sent.length, 2, "not-ready slot is never announced");
  const last = sent[1];
  assert.match(last.text, /donor\.example/);
  assert.match(last.text, /journals-info/);
  assert.match(last.text, /журнал &lt;b&gt;/);
  assert.match(last.text, /1 250 ₽/);
  assert.match(last.text, /17\.12\.2026/);
  assert.deepEqual(callbacks(last.opts?.reply_markup), [`ggl:approve:${slotId}`]);
  assert.ok(urls(last.opts?.reply_markup)[0].endsWith(`/root/seo/links?slot=${slotId}`));
  assert.equal(last.opts?.email, false);
  assert.ok(Buffer.byteLength(`ggl:approve:${slotId}`) <= 64);
  assert.equal(store.claims.get(`ggl:slot-approval-alert:${slotId}`)?.value, "sent");
});

test("webmaster reply alert carries the stored AI draft and a send button; no draft means no send button", async () => {
  const now = new Date("2026-12-17T08:00:00Z");
  const store = settingsStore(() => now);
  const client = {
    ...store,
    gglMessage: { findMany: async () => [{ id: "ckmsgwithdraft00000000001", thread: { donorDomain: "viarum.ru" } }, { id: "ckmsgnodraft0000000000001", thread: { donorDomain: "b.ru" } }] },
    telegramLog: { findFirst: async () => null },
  };
  const calls: { audience: string; text: string; opts?: GglCronAlertOptions }[] = [];
  const notified = await notifyGglWebmasterReplies(now, {
    client: client as never,
    notifyAdmins: async (text, opts) => { calls.push({ audience: "admins", text, opts }); return true; },
    notifySeo: async (text, opts) => { calls.push({ audience: "seo", text, opts }); return true; },
    generateDraft: async id => id === "ckmsgwithdraft00000000001" ? { threadId: "th_1", body: "Здравствуйте! Подтверждаем <рубрику>." } : null,
  });
  assert.equal(notified, 2);
  const withDraft = calls.filter(call => call.opts?.dedupeKey === "ckmsgwithdraft00000000001");
  assert.equal(withDraft.length, 2, "admins and SEO users both get the draft button");
  assert.match(withDraft[0].text, /Подтверждаем &lt;рубрику&gt;/);
  assert.deepEqual(callbacks(withDraft[0].opts?.reply_markup), ["ggl:reply:ckmsgwithdraft00000000001"]);
  assert.deepEqual(JSON.parse(store.claims.get("ggl:reply-draft:ckmsgwithdraft00000000001")!.value), { threadId: "th_1", body: "Здравствуйте! Подтверждаем <рубрику>." });
  const noDraft = calls.find(call => call.opts?.dedupeKey === "ckmsgnodraft0000000000001")!;
  assert.deepEqual(callbacks(noDraft.opts?.reply_markup), []);
  assert.equal(urls(noDraft.opts?.reply_markup).length, 1, "the open-chat link stays");
  assert.doesNotMatch(noDraft.text, /Черновик/);
});

test("placement-ready alert gives admins an accept button, SEO users only the link", async () => {
  const now = new Date("2026-12-17T08:00:00Z");
  const store = settingsStore(() => now);
  const client = {
    platformSetting: {
      ...store.platformSetting,
      findMany: async () => [],
      findUnique: async ({ where }: { where: { key: string } }) => store.claims.get(where.key) ?? null,
    },
    user: { findMany: async () => [{ id: "seo", telegramChatId: "seo-chat", isRoot: false, platformSections: ["seo"] }] },
    gglOrder: { findMany: async () => [{ id: "ckorder0000000000000000001", gglReviewId: 55, donorDomain: "d.ru", publishedUrl: null, priceRub: 900, status: "on_check" }] },
    telegramLog: { findFirst: async () => null },
  };
  const markups = new Map<string, GglCronAlertOptions["reply_markup"]>();
  await notifyGglPlacementEvents(now, {
    prismaClient: client as never,
    getAdminChatIds: async () => ["admin-chat"],
    sendTelegram: async (chatId, _text, options) => {
      markups.set(chatId, (options as { reply_markup?: GglCronAlertOptions["reply_markup"] }).reply_markup);
      return true;
    },
  });
  assert.deepEqual(callbacks(markups.get("admin-chat")), ["ggl:accept:ckorder0000000000000000001"]);
  assert.deepEqual(callbacks(markups.get("seo-chat")), []);
  assert.ok(urls(markups.get("seo-chat"))[0].endsWith("/root/seo/links?review=55"));
});

test("digest window opens at 10:00 Moscow time and covers the previous Moscow day", () => {
  assert.equal(resolveGglDigestWindow(new Date("2026-12-17T06:59:00Z")), null);
  const window = resolveGglDigestWindow(new Date("2026-12-17T07:05:00Z"))!;
  assert.equal(window.dateKey, "2026-12-17");
  assert.equal(window.yesterdayFrom.toISOString(), "2026-12-15T21:00:00.000Z");
  assert.equal(window.yesterdayTo.toISOString(), "2026-12-16T21:00:00.000Z");
  assert.equal(resolveGglDigestWindow(new Date("2026-12-17T20:59:00Z"))!.dateKey, "2026-12-17", "23:59 MSK is still the same date");
  assert.equal(resolveGglDigestWindow(new Date("2026-12-17T21:30:00Z")), null, "00:30 MSK of the next date waits for 10:00");
});

function digestDeps(now: Date, sentKeys: Set<string>, sent: { audience: string; text: string; opts?: GglCronAlertOptions }[]) {
  return {
    now,
    hasConfiguredAccount: async () => true,
    syncCabinet: async () => ({
      syncedAt: now.toISOString(), balanceRub: 3000, availableRub: 3000, blockedRub: 0, campaignsCount: 1, ordersCount: 1,
      newUnreadThreadIds: [], newOnCheckOrderIds: [], newReplacementOrderIds: [],
    }),
    recycleRejected: async () => ({ recycledSlotIds: [] }),
    materializeSlots: async () => ({ created: 0 }),
    prepareSlots: async () => ({ prepared: 0, skipped: 0 }),
    getPendingSlotsSummary: async () => ({ dueTodayCount: 2, next7DaysSumRub: 2500, dateKey: "2026-12-17" }),
    wasAlertSentRecently: async (kind: string, key: string) => sentKeys.has(`${kind}|${key}`),
    notifyAdmins: async (text: string, opts?: GglCronAlertOptions) => {
      sent.push({ audience: "admins", text, opts });
      if (opts?.kind && opts.dedupeKey) sentKeys.add(`${opts.kind}|${opts.dedupeKey}`);
      return true;
    },
    notifyDelegatedSeoUsers: async (text: string, opts?: GglCronAlertOptions) => { sent.push({ audience: "seo", text, opts }); return true; },
    loadDailyDigest: async (window: { dateKey: string }) => {
      assert.equal(window.dateKey, "2026-12-17");
      return { purchasesCount: 3, purchasesSumRub: 4200, acceptedCount: 1, onCheckCount: 2, unansweredThreads: 4, failedSlots: 1 };
    },
  };
}

test("daily digest goes to admins and SEO users once per Moscow date after 10:00", async () => {
  const sentKeys = new Set<string>();
  const sent: { audience: string; text: string; opts?: GglCronAlertOptions }[] = [];
  const early = await runGglCronPass(digestDeps(new Date("2026-12-17T06:50:00Z"), sentKeys, sent));
  assert.equal(early.dailyDigestSent, false);
  assert.equal(sent.filter(s => s.opts?.kind === "ggl-daily-digest").length, 0);

  const first = await runGglCronPass(digestDeps(new Date("2026-12-17T07:10:00Z"), sentKeys, sent));
  assert.equal(first.dailyDigestSent, true);
  const digests = sent.filter(s => s.opts?.kind === "ggl-daily-digest");
  assert.deepEqual(digests.map(d => d.audience).sort(), ["admins", "seo"]);
  assert.equal(digests[0].opts?.dedupeKey, "2026-12-17");
  assert.equal(digests[0].opts?.email, false);
  const text = digests[0].text;
  assert.match(text, /Куплено вчера: <b>3 на 4 200 ₽/);
  assert.match(text, /Принято размещений вчера: <b>1/);
  assert.match(text, /На проверке: <b>2/);
  assert.match(text, /Ждут подтверждения сегодня: <b>2/);
  assert.match(text, /Без ответа вебмастерам: <b>4/);
  assert.match(text, /Баланс: <b>3 000 ₽/);
  assert.match(text, /Нужно на 7 дней: <b>2 500 ₽/);
  assert.match(text, /Ошибки закупки \(слоты\): <b>1/);

  const second = await runGglCronPass(digestDeps(new Date("2026-12-17T07:20:00Z"), sentKeys, sent));
  assert.equal(second.dailyDigestSent, false, "deduped by Moscow date");

  const withoutLoader = digestDeps(new Date("2026-12-17T07:30:00Z"), new Set(), []);
  const { loadDailyDigest: _omit, ...rest } = withoutLoader;
  assert.equal((await runGglCronPass(rest)).dailyDigestSent, false, "custom syncCabinet disables the default digest");
});

test("acceptGglPlacement: only administrators, fresh checks must pass, then GoGetLinks review", async () => {
  const admin = { id: "u1", name: "Owner", isRoot: true, platformSections: [] as string[] };
  const seo = { id: "u2", name: "Seo", isRoot: false, platformSections: ["seo"] };
  const store = settingsStore(() => new Date());
  let status = "on_check", canAccept = false, reviews = 0;
  const deps = {
    prismaClient: { ...store, gglOrder: { findFirst: async () => ({ status }) } } as never,
    inspect: async () => ({ canAccept }),
    review: (async (input: { idempotencyKey: string; user: { id: string } }) => {
      reviews++;
      assert.equal(input.idempotencyKey, "tg-accept:o1");
      assert.equal(input.user.id, "u1");
      status = "paid";
      return { id: "o1", status: "paid" };
    }) as never,
    afterPaid: async () => undefined,
  };
  await assert.rejects(acceptGglPlacement("o1", seo, { ...deps, idempotencyKey: "tg-accept:o1" }), (e: unknown) => e instanceof GglPlacementReviewError && e.code === "review_forbidden");
  await assert.rejects(acceptGglPlacement("o1", admin, { ...deps, idempotencyKey: "tg-accept:o1" }), (e: unknown) => e instanceof GglPlacementReviewError && e.code === "placement_checks_failed");
  assert.equal(reviews, 0);
  canAccept = true;
  const order = await acceptGglPlacement("o1", admin, { ...deps, idempotencyKey: "tg-accept:o1" });
  assert.equal(order.status, "paid");
  assert.equal(store.claims.get("ggl:placement-action:o1:accept")?.value, "applied");
  assert.ok(PLATFORM_SECTION_KEYS.length > 0);
});
