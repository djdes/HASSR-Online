import assert from "node:assert/strict";
import test from "node:test";
import { GglChatError } from "@/lib/seo/gogetlinks-chat.server";
import { GglCallError } from "@/lib/seo/gogetlinks-client.server";
import { runGglCronPass } from "@/lib/seo/gogetlinks-cron.server";
import { prepareUpcomingPlannedSlots, recycleRejectedSlotOrders } from "@/lib/seo/gogetlinks-orders.server";
import { GglPlacementError, inspectPlacementHtml, type PlacementInspection } from "@/lib/seo/gogetlinks-placement.server";
import { runGglPlacementReview } from "@/lib/seo/gogetlinks-placement-review.server";
import {
  autoInspectGglPlacements,
  blacklistRepeatedlyRejectedDonors,
  buildGglReminderText,
  classifyGglLiveLink,
  type GglLinkProblem,
  type GglOnCheckOrder,
  type GglPaidOrder,
  type GglWaitingOrder,
  recheckLiveGglLinks,
  remindOverdueGglWebmasters,
} from "@/lib/seo/gogetlinks-watch.server";
import {
  addGglDonorsToBlacklist,
  GGL_AUTO_ACCEPT_KEY,
  GGL_DONOR_BLACKLIST_KEY,
  memorySettingStore,
  readGglAutoAccept,
  readGglBlacklistedDomains,
  readGglDonorBlacklist,
  removeGglDonorFromBlacklist,
  writeGglAutoAccept,
} from "@/lib/seo/gogetlinks-watch-settings.server";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-17T10:00:00Z");

function report(overrides: Partial<PlacementInspection> = {}): PlacementInspection {
  return {
    id: "insp-1", orderId: "o1", reviewId: 501, checkedAt: NOW.toISOString(),
    publishedUrl: "https://donor.ru/post", finalUrl: "https://donor.ru/post", title: "Статья", status: 200,
    expectedTarget: "https://wesetup.ru/", expectedAnchor: "WeSetup", expectedTitle: null,
    expectedFormat: "article", actualFormat: "article", expectedArticleUrl: null,
    source: "order", candidateOrderId: null, blocks: [], links: [],
    checks: [{ code: "http", status: "pass" }, { code: "link", status: "pass" }],
    canAccept: true, ai: { status: "complete", verdict: "accept", summary: "Текст хороший", reasons: [] },
    ...overrides,
  };
}

const onCheck = (overrides: Partial<GglOnCheckOrder> = {}): GglOnCheckOrder => ({
  id: "o1", gglReviewId: 501, donorDomain: "donor.ru", publishedUrl: "https://donor.ru/post", revisionRounds: 0, ...overrides,
});

// ── Settings ────────────────────────────────────────────────────────────────

test("auto-accept setting defaults to off and round-trips on/off", async () => {
  const store = memorySettingStore();
  assert.equal(await readGglAutoAccept(store), false);
  await writeGglAutoAccept(true, store);
  assert.equal(store.data.get(GGL_AUTO_ACCEPT_KEY), "on");
  assert.equal(await readGglAutoAccept(store), true);
  await writeGglAutoAccept(false, store);
  assert.equal(await readGglAutoAccept(store), false);
});

test("donor blacklist normalizes domains, ignores duplicates and records dismissals on removal", async () => {
  const store = memorySettingStore();
  assert.deepEqual(await addGglDonorsToBlacklist([{ domain: "WWW.Bad.ru", reason: "пропала ссылка" }, { domain: "bad.ru", reason: "дубль" }], NOW, store), ["bad.ru"]);
  assert.deepEqual(await addGglDonorsToBlacklist([{ domain: "bad.ru", reason: "ещё раз" }], NOW, store), []);
  const list = await readGglDonorBlacklist(store);
  assert.deepEqual(list, [{ domain: "bad.ru", reason: "пропала ссылка", addedAt: NOW.toISOString() }]);
  assert.deepEqual([...await readGglBlacklistedDomains(store)], ["bad.ru"]);
  assert.equal(await removeGglDonorFromBlacklist("bad.ru", NOW, store), true);
  assert.equal(await removeGglDonorFromBlacklist("bad.ru", NOW, store), false);
  assert.deepEqual(await readGglDonorBlacklist(store), []);
  store.data.set(GGL_DONOR_BLACKLIST_KEY, "not json");
  assert.deepEqual(await readGglDonorBlacklist(store), [], "corrupt value reads as empty");
});

// ── Shared review path ──────────────────────────────────────────────────────

test("runGglPlacementReview guards accept, re-inspects, claims once and releases the claim when GoGetLinks did not apply", async () => {
  const store = memorySettingStore();
  const reviewCalls: Array<{ reconcileOnly?: boolean }> = [];
  let checksPass = false, failWith: Error | null = null;
  const deps = {
    store,
    findOrderStatus: async (id: string) => (id === "missing" ? null : "on_check"),
    inspect: async () => ({ canAccept: checksPass }),
    review: (async (input: { reconcileOnly?: boolean }) => {
      reviewCalls.push(input);
      if (failWith) throw failWith;
      return { status: "paid" };
    }) as never,
  };
  const input = { orderId: "o1", action: "accept" as const, idempotencyKey: "k", user: { id: "u", name: "U" }, mayAccept: true };
  await assert.rejects(runGglPlacementReview({ ...input, mayAccept: false }, deps), (e: unknown) => e instanceof GglChatError && e.status === 403 && e.message === "review_forbidden");
  await assert.rejects(runGglPlacementReview({ ...input, orderId: "missing" }, deps), (e: unknown) => e instanceof GglChatError && e.status === 404);
  await assert.rejects(runGglPlacementReview(input, deps), (e: unknown) => e instanceof GglChatError && e.message === "placement_checks_failed");
  assert.equal(reviewCalls.length, 0);

  checksPass = true;
  failWith = new GglCallError("refused", "not_applied");
  await assert.rejects(runGglPlacementReview(input, deps), GglCallError);
  assert.equal(store.data.has("ggl:placement-action:o1:accept"), false, "explicit not_applied releases the claim");

  failWith = new GglCallError("timeout", "may_have_applied");
  await assert.rejects(runGglPlacementReview(input, deps), GglCallError);
  assert.equal(store.data.get("ggl:placement-action:o1:accept"), "pending", "ambiguous outcome keeps the claim");

  failWith = null;
  await runGglPlacementReview(input, deps);
  assert.deepEqual(reviewCalls.map(call => call.reconcileOnly), [false, false, true], "a held claim only reconciles");
  assert.equal(store.data.get("ggl:placement-action:o1:accept"), "applied");
});

// ── Step 1/2: auto-inspection ───────────────────────────────────────────────

test("auto-inspection waits for the AI, then auto-accepts once per round when the toggle is on and writes an audit entry", async () => {
  const store = memorySettingStore({ [GGL_AUTO_ACCEPT_KEY]: "on" });
  let current = report({ ai: { status: "waiting" } });
  let orders = [onCheck()];
  const accepted: string[] = [], audits: string[] = [], alerts: string[] = [];
  let analyzeCalls = 0;
  const deps = {
    store,
    findOnCheckOrders: async () => orders,
    analyze: async () => { analyzeCalls++; return current; },
    accept: async (_id: string, key: string) => { accepted.push(key); return { status: "paid" }; },
    writeAudit: async (entry: { action: string }) => { audits.push(entry.action); },
    notifyAdmins: async (text: string) => { alerts.push(text); return true; },
  };
  assert.equal(await autoInspectGglPlacements(NOW, deps), 0);
  assert.equal(accepted.length, 0, "no decision while the AI is still running");
  current = report();
  await autoInspectGglPlacements(NOW, deps);
  assert.equal(accepted.length, 1);
  assert.deepEqual(audits, ["ggl.order.auto_accept"]);
  await autoInspectGglPlacements(NOW, deps);
  assert.equal(analyzeCalls, 2, "a finished round is not inspected again");
  orders = [onCheck({ revisionRounds: 1 })];
  await autoInspectGglPlacements(NOW, deps);
  assert.equal(analyzeCalls, 3, "a new on_check round after a revision is inspected again");
  assert.equal(accepted.length, 2);
  assert.notEqual(accepted[0], accepted[1], "each round uses its own idempotency key");
  assert.equal(alerts.length, 0);
});

test("auto-inspection never accepts with the toggle off, or when checks / AI verdict fail, and alerts admins with reasons and a review link", async () => {
  const accepted: string[] = [];
  const alerts: Array<{ text: string; dedupeKey?: string }> = [];
  const run = (store: ReturnType<typeof memorySettingStore>, current: PlacementInspection | Error) => autoInspectGglPlacements(NOW, {
    store,
    findOnCheckOrders: async () => [onCheck()],
    analyze: async () => { if (current instanceof Error) throw current; return current; },
    accept: async id => { accepted.push(id); return { status: "paid" }; },
    writeAudit: async () => {},
    notifyAdmins: async (text, opts) => { alerts.push({ text, dedupeKey: opts?.dedupeKey }); return true; },
  });

  assert.equal(await run(memorySettingStore(), report()), 0, "toggle off + all good: nothing to report, no accept");
  assert.equal(accepted.length, 0);

  const failing = report({ canAccept: false, checks: [{ code: "link", status: "fail" }, { code: "indexable", status: "fail" }] });
  assert.equal(await run(memorySettingStore({ [GGL_AUTO_ACCEPT_KEY]: "on" }), failing), 1);
  assert.equal(accepted.length, 0);
  assert.match(alerts[0].text, /не прошло автопроверку/);
  assert.match(alerts[0].text, /Ссылка с нашим анкором не найдена/);
  assert.match(alerts[0].text, /\/root\/seo\/links\?review=501/);

  const aiRevise = report({ ai: { status: "complete", verdict: "revise", summary: "Текст <шаблонный>", reasons: ["Повторы"] } });
  await run(memorySettingStore({ [GGL_AUTO_ACCEPT_KEY]: "on" }), aiRevise);
  assert.equal(accepted.length, 0, "AI verdict must be accept");
  assert.match(alerts[1].text, /нужна доработка/);
  assert.match(alerts[1].text, /&lt;шаблонный&gt;/, "AI text is escaped");

  const store = memorySettingStore();
  await run(store, new GglPlacementError(422, "no_publication"));
  assert.match(alerts[2].text, /no_publication/);
  await run(store, new GglPlacementError(422, "no_publication"));
  assert.equal(alerts.length, 3, "a finished round does not alert twice");
});

test("auto-inspection retries transient errors and processes a bounded batch", async () => {
  const store = memorySettingStore();
  const analyzed: string[] = [];
  const alerts: string[] = [];
  const deps = {
    store, batchSize: 2,
    findOnCheckOrders: async () => [onCheck({ id: "a" }), onCheck({ id: "b" }), onCheck({ id: "c" })],
    analyze: async (id: string) => { analyzed.push(id); throw new Error("ECONNRESET"); },
    notifyAdmins: async (text: string) => { alerts.push(text); return true; },
  };
  await autoInspectGglPlacements(NOW, deps);
  assert.deepEqual(analyzed, ["a", "b"]);
  await autoInspectGglPlacements(NOW, deps);
  assert.equal(alerts.length, 0);
  await autoInspectGglPlacements(NOW, deps);
  assert.equal(alerts.length, 2, "third consecutive failure alerts and closes the round");
});

// ── Step 3/4: live link recheck + blacklist ─────────────────────────────────

const paid = (id: string, donorDomain = `${id}.ru`): GglPaidOrder => ({
  id, gglReviewId: 700, donorDomain, publishedUrl: `https://${donorDomain}/post`, targetUrl: "https://wesetup.ru/", anchor: "WeSetup",
});

test("classifyGglLiveLink distinguishes gone, nofollow, noindex and healthy links", () => {
  const target = "https://wesetup.ru/";
  const page = (body: string, head = "") => inspectPlacementHtml({ html: `<html><head>${head}</head><body><article>${body}</article></body></html>`, url: "https://donor.ru/post", status: 200, target, anchor: "WeSetup", source: "order" });
  assert.equal(classifyGglLiveLink(page(`<p><a href="${target}">WeSetup</a></p>`), target), null);
  assert.equal(classifyGglLiveLink(page("<p>нет ссылки</p>"), target), "gone");
  assert.equal(classifyGglLiveLink(page(`<p><a rel="nofollow" href="${target}">WeSetup</a></p>`), target), "nofollow");
  assert.equal(classifyGglLiveLink(page(`<p><a href="${target}">WeSetup</a></p>`, '<meta name="robots" content="noindex">'), target), "noindex");
  assert.equal(classifyGglLiveLink(page(`<p><a href="${target}">WeSetup</a></p>`, '<meta name="robots" content="nofollow">'), target), "nofollow");
});

test("live links are rechecked at most every 30 days in small batches; confirmed loss alerts once and blacklists the donor", async () => {
  const store = memorySettingStore();
  const problems = new Map<string, GglLinkProblem | null>([["a", null], ["b", "gone"], ["c", "error"]]);
  const checked: string[] = [];
  const alerts: Array<{ text: string; dedupeKey?: string }> = [];
  const deps = (batchSize = 5) => ({
    store, batchSize,
    findPaidOrders: async () => [paid("a"), paid("b"), paid("c")],
    findRejectedOrders: async () => [],
    checkLink: async (order: GglPaidOrder) => { checked.push(order.id); return problems.get(order.id) ?? null; },
    notifyAdmins: async (text: string, opts?: { dedupeKey?: string }) => { alerts.push({ text, dedupeKey: opts?.dedupeKey }); return true; },
  });

  await recheckLiveGglLinks(NOW, deps(2));
  assert.deepEqual(checked, ["a", "b"], "batch size is respected");
  checked.length = 0;
  await recheckLiveGglLinks(NOW, deps());
  assert.deepEqual(checked, ["c"], "fresh checks are not repeated");

  checked.length = 0;
  assert.equal(await recheckLiveGglLinks(new Date(NOW.getTime() + DAY), deps()), 1, "second 'gone' in a row alerts");
  assert.deepEqual(checked.sort(), ["b", "c"], "failing links are re-confirmed daily, healthy ones wait a month");
  assert.match(alerts[0].text, /ссылка пропала/);
  assert.equal(alerts[0].dedupeKey, "link-lost:b:gone");
  assert.deepEqual([...await readGglBlacklistedDomains(store)], ["b.ru"]);

  checked.length = 0;
  assert.equal(await recheckLiveGglLinks(new Date(NOW.getTime() + 2 * DAY), deps()), 1, "page errors alert on the third check");
  assert.deepEqual(checked, ["c"], "an alerted link goes back to the monthly cadence");
  assert.deepEqual([...await readGglBlacklistedDomains(store)].sort(), ["b.ru", "c.ru"]);

  checked.length = 0;
  problems.set("b", null);
  await recheckLiveGglLinks(new Date(NOW.getTime() + 31 * DAY), deps());
  assert.deepEqual(checked.sort(), ["a", "b"]);
  assert.equal(alerts.length, 2);
  assert.equal(JSON.parse(store.data.get("ggl:link-recheck:b")!).failures, 0, "a recovered link resets its streak");
});

test("donors that rejected our orders twice are blacklisted, and a manual removal sticks for older rejections", async () => {
  const store = memorySettingStore();
  let rejected = [
    { donorDomain: "twice.ru", cancelledAt: new Date(NOW.getTime() - 5 * DAY) },
    { donorDomain: "www.twice.ru", cancelledAt: new Date(NOW.getTime() - 4 * DAY) },
    { donorDomain: "once.ru", cancelledAt: new Date(NOW.getTime() - 4 * DAY) },
  ];
  const deps = { store, findRejectedOrders: async () => rejected };
  assert.deepEqual(await blacklistRepeatedlyRejectedDonors(NOW, deps), ["twice.ru"]);
  await removeGglDonorFromBlacklist("twice.ru", NOW, store);
  assert.deepEqual(await blacklistRepeatedlyRejectedDonors(NOW, deps), [], "rejections before the removal do not count");
  rejected = [...rejected, { donorDomain: "twice.ru", cancelledAt: new Date(NOW.getTime() + DAY) }, { donorDomain: "twice.ru", cancelledAt: new Date(NOW.getTime() + 2 * DAY) }];
  assert.deepEqual(await blacklistRepeatedlyRejectedDonors(new Date(NOW.getTime() + 3 * DAY), deps), ["twice.ru"]);
});

test("slot preparation and rejected-slot recycling skip blacklisted donors", async () => {
  const used = new Set<string>();
  await prepareUpcomingPlannedSlots(NOW, 7, {
    findUpcomingPlannedSlots: async () => [{ id: "s1", plan: { campaign: { isWesetup: true } } }] as never,
    loadScoringContext: async () => ({ clusters: [], topvisorRows: [], existingOrders: [], candidatePages: [], usedDonorDomains: used }),
    loadDonorBlacklist: async () => new Set(["bad.ru"]),
    claimSlotPreparing: async () => false,
  });
  assert.ok(used.has("bad.ru"), "blacklisted donors are excluded like already-used ones");

  const applied: string[] = [], exhausted: string[] = [];
  const alt = (domain: string) => ({ siteId: domain.length, domain, priceRub: 800, format: "article" as const, metrics: { tf: 10, cf: 10, trust: 5, dailyTraffic: 500 } });
  const result = await recycleRejectedSlotOrders({
    findRejectedLinkedSlots: async () => [
      { slotId: "s1", alternativeDonors: [alt("bad.ru"), alt("good.ru")] },
      { slotId: "s2", alternativeDonors: [alt("www.bad.ru")] },
    ],
    loadDonorBlacklist: async () => new Set(["bad.ru"]),
    applyFallbackDonor: async (_slotId, next, remaining) => { applied.push(next.domain, ...remaining.map(r => r.domain)); },
    markExhaustedSlot: async slotId => { exhausted.push(slotId); },
  });
  assert.deepEqual(applied, ["good.ru"]);
  assert.deepEqual(result.exhaustedSlotIds, ["s2"]);
  assert.deepEqual(exhausted, ["s2"]);
});

// ── Step 5: reminders ───────────────────────────────────────────────────────

test("overdue webmasters get one polite reminder after 7 days and admins a cancellation suggestion after 14", async () => {
  const store = memorySettingStore();
  const sent: Array<{ threadId: string; body: string; idempotencyKey: string }> = [];
  const alerts: string[] = [];
  const waiting = (id: string, days: number, threadId: string | null = `t-${id}`): GglWaitingOrder => ({
    id, gglReviewId: 900, donorDomain: `${id}.ru`, status: "pending_webmaster", waitingSince: new Date(NOW.getTime() - days * DAY), threadId,
  });
  let orders = [waiting("fresh", 3), waiting("late", 8), waiting("nochat", 9, null)];
  const deps = {
    store,
    findWaitingOrders: async () => orders,
    sendReminder: async (input: { threadId: string; body: string; idempotencyKey: string }) => { sent.push(input); },
    notifyAdmins: async (text: string) => { alerts.push(text); return true; },
  };
  assert.equal(await remindOverdueGglWebmasters(NOW, deps), 0);
  assert.deepEqual(sent.map(s => s.threadId), ["t-late"]);
  assert.equal(sent[0].idempotencyKey, "ggl-reminder:late");
  assert.match(sent[0].body, /Здравствуйте/);
  assert.equal(sent[0].body, buildGglReminderText({ gglReviewId: 900, donorDomain: "late.ru" }));

  await remindOverdueGglWebmasters(NOW, deps);
  assert.equal(sent.length, 1, "only one reminder per order");

  orders = [waiting("late", 15), waiting("nochat", 15, null)];
  assert.equal(await remindOverdueGglWebmasters(NOW, deps), 2);
  assert.match(alerts[0], /Предлагаем отменить заказ/);
  assert.match(alerts[0], /напоминание: <b>отправлено/i);
  assert.match(alerts[1], /нет чата/);
  assert.equal(await remindOverdueGglWebmasters(NOW, deps), 0, "escalation is sent once");
  assert.equal(sent.length, 1, "nothing is cancelled or re-sent");
});

test("a failed reminder is retried up to three times", async () => {
  const store = memorySettingStore();
  let attempts = 0;
  const deps = {
    store,
    findWaitingOrders: async (): Promise<GglWaitingOrder[]> => [{ id: "o", gglReviewId: 1, donorDomain: "d.ru", status: "in_progress", waitingSince: new Date(NOW.getTime() - 8 * DAY), threadId: "t" }],
    sendReminder: async () => { attempts++; throw new Error("not_sent"); },
    notifyAdmins: async () => true,
  };
  for (let i = 0; i < 5; i++) await remindOverdueGglWebmasters(NOW, deps);
  assert.equal(attempts, 3);
});

// ── Cron wiring ─────────────────────────────────────────────────────────────

test("runGglCronPass runs the watch steps isolated from each other and from the main pass", async () => {
  const calls: string[] = [];
  const base = {
    now: NOW,
    hasConfiguredAccount: async () => true,
    recycleRejected: async () => ({ recycledSlotIds: [] }),
    materializeSlots: async () => ({ created: 0 }),
    prepareSlots: async () => ({ prepared: 0, skipped: 0 }),
    getPendingSlotsSummary: async () => ({ dueTodayCount: 0, next7DaysSumRub: 0, dateKey: "2026-12-17" }),
    wasAlertSentRecently: async () => false,
    notifyAdmins: async () => true,
    notifyDelegatedSeoUsers: async () => false,
    notifyNewReplies: async () => 0,
    notifyPlacements: async () => 0,
    reopenCampaign: async () => "open" as const,
    syncCabinet: async () => ({ availableRub: 0, newOnCheckOrderIds: [], newReplacementOrderIds: [], syncedAt: NOW.toISOString() }) as never,
  };
  const result = await runGglCronPass({
    ...base,
    autoInspectPlacements: async () => { calls.push("inspect"); throw new Error("boom"); },
    recheckLiveLinks: async () => { calls.push("recheck"); return 1; },
    remindWebmasters: async () => { calls.push("remind"); return 2; },
  });
  assert.deepEqual(calls.sort(), ["inspect", "recheck", "remind"]);
  assert.equal(result.skipped, false);
  assert.equal(result.operationalAlertsSent, 3, "a failing step does not hide the others' alerts");

  const disabled = await runGglCronPass(base);
  assert.equal(disabled.operationalAlertsSent, 0, "an injected test sync disables the default watch steps");
});

test("a placement found ready while auto-accept was off is re-checked and accepted once the toggle is on", async () => {
  const store = memorySettingStore();
  const accepted: string[] = [];
  let analyzeCalls = 0;
  const deps = {
    store,
    findOnCheckOrders: async () => [onCheck()],
    analyze: async () => { analyzeCalls++; return report(); },
    accept: async (_id: string, key: string) => { accepted.push(key); return { status: "paid" }; },
    writeAudit: async () => {},
    notifyAdmins: async () => true,
  };
  await autoInspectGglPlacements(NOW, deps);
  await autoInspectGglPlacements(NOW, deps);
  assert.equal(analyzeCalls, 1, "ready + toggle off is not re-inspected");
  assert.equal(accepted.length, 0);
  await writeGglAutoAccept(true, store);
  await autoInspectGglPlacements(NOW, deps);
  assert.equal(analyzeCalls, 2, "fresh check before accepting");
  assert.equal(accepted.length, 1);
  await autoInspectGglPlacements(NOW, deps);
  assert.equal(analyzeCalls, 2, "accepted round is final");
});
