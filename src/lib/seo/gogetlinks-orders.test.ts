import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { PLATFORM_SECTION_KEYS } from "@/lib/platform-access";
import { applyGglEditorialReview, type EditorialCandidate } from "@/lib/seo/gogetlinks-editorial-review.server";
import { GglAuthError, GglCallError, GglIsolationError } from "@/lib/seo/gogetlinks-client.server";
import { isGglSlotReadyForApproval } from "@/lib/seo/gogetlinks-site-fit";
import {
  approvePlannedSlot,
  createManualGglOrder,
  GglOrderError,
  materializePlanSlots,
  mutatePlannedSlot,
  prepareUpcomingPlannedSlots,
  type PrepareSlotsDeps,
  recycleRejectedSlotOrders,
  serializePlannedSlot,
  serializeSchedulePlan,
  upsertSchedulePlan,
} from "@/lib/seo/gogetlinks-orders.server";

const requireCjs = createRequire(import.meta.url);

test("manual preparation scopes the batch to the requested slot and surfaces failures", async () => {
  const claimed: string[] = [];
  const options: PrepareSlotsDeps = {
    onlySlotId: "selected",
    findUpcomingPlannedSlots: async () => [
      { id: "earlier", plan: { campaign: { isWesetup: true } } },
      { id: "selected", plan: { campaign: { isWesetup: true } } },
    ] as never,
    loadScoringContext: async () => ({ clusters: [], topvisorRows: [], existingOrders: [], candidatePages: [], usedDonorDomains: new Set() }),
    claimSlotPreparing: async id => { claimed.push(id); return false; },
  };
  await prepareUpcomingPlannedSlots(new Date(), 35, options);
  assert.deepEqual(claimed, ["selected"]);
  let reverted = false;
  options.claimSlotPreparing = async () => true;
  options.revertPreparingSlot = async () => { reverted = true; };
  options.findUpcomingPlannedSlots = async () => [{
    id: "selected", maxPriceRub: 2500,
    previous: { targetUrl: "/journals-info/general_cleaning", targetKeyword: "cleaning" },
    plan: { campaign: { isWesetup: true } },
  }] as never;
  options.editorialReview = { resume: async () => { throw Error("dispatcher unavailable"); }, enqueue: async () => {}, clear: async () => {} };
  await assert.rejects(prepareUpcomingPlannedSlots(new Date(), 35, options), /dispatcher unavailable/);
  assert.equal(reverted, true);
});

test("prepareUpcomingPlannedSlots with onlySlotId reports waiting_dispatcher, failed (without re-enqueue), no_donors, and ready", async () => {
  const baseDeps = (): PrepareSlotsDeps => ({
    onlySlotId: "slot_1",
    findUpcomingPlannedSlots: async () => [
      {
        id: "slot_1",
        planId: "plan_1",
        scheduledDate: "2026-11-20",
        maxPriceRub: 2500,
        previous: { targetUrl: "/journals-info/general_cleaning", targetKeyword: "генеральная уборка" },
        plan: {
          id: "plan_1",
          campaignId: "camp_1",
          minTfCf: 10,
          minTrust: 5,
          minDailyTraffic: 100,
          allowedFormats: ["article"],
          anchorMixBrandPct: 50,
          campaign: { id: "camp_1", gglCampaignId: 123, isWesetup: true },
        },
      },
    ] as never,
    claimSlotPreparing: async () => true,
    revertPreparingSlot: async () => {},
    loadScoringContext: async () => ({
      clusters: [],
      topvisorRows: [],
      existingOrders: [],
      candidatePages: [{ url: "/journals-info/general_cleaning", title: "Уборка", facts: [], keywords: [] }],
      usedDonorDomains: new Set(),
    }),
    searchCatalogDonors: async () => [],
    assessDonor: async (domain: string, landing: string) => verifiedSite(domain, landing),
    generateDraft: async () => ({
      title: "T",
      announcement: "A",
      bodyHtml: "<p>B</p>",
      metaTitle: "",
      metaDescription: "",
      metaKeywords: "",
      briefText: "Brief",
    }),
    savePreparedSlot: async () => {},
  });

  // 1. failed from editorial.resume does NOT re-enqueue
  let enqueuedOnFailure = false;
  const failedRes = await prepareUpcomingPlannedSlots(new Date("2026-11-18T00:00:00Z"), 7, {
    ...baseDeps(),
    editorialReview: {
      resume: async () => ({
        status: "failed",
        reason: "ИИ-диспетчер недоступен — не удалось проверить статус задачи",
        meta: { jobId: "j1", queuedAt: 1000, candidateDomains: ["a.ru"] },
      }),
      enqueue: async () => { enqueuedOnFailure = true; },
      clear: async () => {},
    },
  });
  assert.equal(enqueuedOnFailure, false);
  assert.equal(failedRes.preparationStatus?.phase, "failed");
  assert.match(failedRes.preparationStatus?.message ?? "", /ИИ-диспетчер недоступен/);
  assert.deepEqual(failedRes.preparationStatus?.candidateDomains, ["a.ru"]);
  assert.equal(typeof failedRes.preparationStatus?.startedAtMs, "number");
  assert.ok((failedRes.preparationStatus?.elapsedSec ?? 0) >= 1);

  // 2. waiting from editorial.resume receives fallbackAfterMs and uses server queuedAt timing
  const recentQueuedAt = Date.now() - 12_000;
  let capturedResumeOptions: { fallbackAfterMs?: number } | undefined;
  const waitingRes = await prepareUpcomingPlannedSlots(new Date("2026-11-18T00:00:00Z"), 7, {
    ...baseDeps(),
    editorialReview: {
      resume: async (_ctx, opts) => {
        capturedResumeOptions = opts;
        return {
          status: "waiting",
          meta: { jobId: "j2", queuedAt: recentQueuedAt, candidateDomains: ["a.ru", "b.ru"] },
        };
      },
      enqueue: async () => {},
      clear: async () => {},
    },
  });
  assert.equal(capturedResumeOptions?.fallbackAfterMs, 45_000);
  assert.equal(waitingRes.preparationStatus?.phase, "waiting_dispatcher");
  assert.equal(waitingRes.preparationStatus?.jobId, "j2");
  assert.deepEqual(waitingRes.preparationStatus?.candidateDomains, ["a.ru", "b.ru"]);
  assert.match(waitingRes.preparationStatus?.message ?? "", /2 площадок/);
  assert.equal(waitingRes.preparationStatus?.startedAtMs, recentQueuedAt);
  assert.ok((waitingRes.preparationStatus?.elapsedSec ?? 0) >= 12);

  // 3. complete with empty candidates returns no_donors with server timing
  const noDonorsRes = await prepareUpcomingPlannedSlots(new Date("2026-11-18T00:00:00Z"), 7, {
    ...baseDeps(),
    editorialReview: {
      resume: async () => ({ status: "complete", candidates: [] }),
      enqueue: async () => {},
      clear: async () => {},
    },
  });
  assert.equal(noDonorsRes.preparationStatus?.phase, "no_donors");
  assert.equal(typeof noDonorsRes.preparationStatus?.startedAtMs, "number");
  assert.ok((noDonorsRes.preparationStatus?.elapsedSec ?? 0) >= 1);

  // 4. reusableAlternatives from sibling slots fills approvedDonors when catalog returns empty
  let savedDomain = "";
  const reusableFit = verifiedSite("reusable-donor.ru", "/journals-info/general_cleaning");
  const reusableCandidate: EditorialCandidate = {
    siteId: 888,
    domain: "reusable-donor.ru",
    priceArticleRub: 1200,
    priceNoteRub: null,
    tf: 35,
    cf: 40,
    trust: 9,
    dailyTraffic: 2500,
    indexedYandex: true,
    indexedGoogle: true,
    selectedFormat: "article",
    selectedPriceRub: 1200,
    valueScore: 1,
    siteFit: reusableFit,
  };
  const reusableRes = await prepareUpcomingPlannedSlots(new Date("2026-11-18T00:00:00Z"), 7, {
    ...baseDeps(),
    editorialReview: null,
    loadScoringContext: async () => ({
      clusters: [],
      topvisorRows: [],
      existingOrders: [],
      candidatePages: [{ url: "/journals-info/general_cleaning", title: "Уборка", facts: [], keywords: [] }],
      usedDonorDomains: new Set(),
      reusableAlternatives: [reusableCandidate],
    }),
    savePreparedSlot: async (_slotId, payload) => {
      savedDomain = payload.donorDomain;
    },
  });
  assert.equal(reusableRes.prepared, 1);
  assert.equal(savedDomain, "reusable-donor.ru");
  assert.equal(reusableRes.preparationStatus?.phase, "ready");
  assert.equal(typeof reusableRes.preparationStatus?.startedAtMs, "number");
  assert.ok((reusableRes.preparationStatus?.elapsedSec ?? 0) >= 1);
});

function loadRouteFixture<T>(file: string, mocks: Record<string, unknown>): T {
  const output = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const fixtureModule = { exports: {} };
  vm.runInNewContext(output, {
    module: fixtureModule,
    exports: fixtureModule.exports,
    console,
    process,
    Date,
    Response,
    Request,
    Headers,
    URL,
    URLSearchParams,
    require: (id: string) => (Object.hasOwn(mocks, id) ? mocks[id] : requireCjs(id)),
  });
  return fixtureModule.exports as T;
}

function createFakeDecimal(val: number) {
  return {
    toNumber: () => val,
    toString: () => val.toFixed(2),
    valueOf: () => val,
  };
}

const adminActor = {
  id: "u_root",
  name: "Олег",
  isRoot: true,
  platformSections: [...PLATFORM_SECTION_KEYS],
};

const seoActor = {
  id: "u_seo",
  name: "Анна SEO",
  isRoot: false,
  platformSections: ["seo"],
};

test("manual default lookup reads the current exact-site/format price instead of a stale offer", async (t) => {
  let mode = "ok", submits = 0, claims = 0;
  const fixture = loadRouteFixture<{ createManualGglOrder: typeof createManualGglOrder }>("src/lib/seo/gogetlinks-orders.server.ts", {
    "@/lib/db": { db: { platformSetting: { findMany: async () => assert.fail("cached offer 1101 must not determine the live price") } } },
    "@/lib/seo/gogetlinks-client.server": {
      GglAuthError, GglCallError, GglIsolationError,
      readGglWebmasterSource: async (input: { kind: string; siteId: number }) => {
        assert.equal(input.kind, "site"); assert.equal(input.siteId, 277722);
        if (mode === "auth") throw new GglAuthError("fixture expired");
        return `<div class="site-info"><div class="site-info__header"><div>Сайт: ${mode === "wrong_domain" ? "other.ru" : "posudaguide.ru"}</div></div><div class="site-info__cell"><div class="site-info__title">Стоимость размещения</div><div class="site-info__item"><div>${mode === "missing_format" ? "Заметка" : "Статья"}</div><div>${mode === "higher" ? "1 101" : mode === "invalid_price" ? "недоступно" : "1 100"} Р</div></div></div></div>`;
      },
    },
  });
  const input = { campaignId: "campaign", donorSiteId: 277722, donorDomain: "posudaguide.ru", placementFormat: "article" as const, maxPriceRub: 1100, targetUrl: "https://wesetup.ru/journals-info/uv_lamp_runtime", anchor: "журнал онлайн", articleId: "article", idempotencyKey: "live-price" };
  const deps = {
    prismaClient: {
      gglAccount: { findFirst: async () => ({ availableRub: createFakeDecimal(4000), allowSeoApproveWithinPlan: false }) },
      gglCampaign: { findFirst: async () => ({ id: "campaign", gglCampaignId: 884931, isWesetup: true }) },
      gglArticle: { findUnique: async () => ({ id: "article", title: "Статья", bodyHtml: "<p>Text</p>", gglArticleId: 112653 }) },
      gglOrder: {
        findUnique: async () => null,
        findFirst: async () => null,
        create: async ({ data }: { data: { priceRub: number } }) => { claims++; assert.equal(data.priceRub, 1100); return { id: "order", status: "sending" }; },
        update: async () => ({}),
      },
    } as never,
    ensureTargetAnchorInGgl: async () => {}, uploadArticleIfNeeded: async () => 112653,
    submitRemoteOrder: async () => { submits++; return { status: "applied" as const, gglReviewId: 99800, priceRub: 1100 }; },
    writeAudit: async () => {},
  };
  await t.test("live 1100 passes the exact 1100 ceiling", async () => {
    assert.equal((await fixture.createManualGglOrder(input, adminActor, deps)).status, "pending_webmaster");
    assert.equal(submits, 1); assert.equal(claims, 1);
  });
  for (const bad of ["wrong_domain", "missing_format", "invalid_price", "higher", "auth"]) await t.test(`blocks ${bad} before claiming or buying`, async () => {
    mode = bad; submits = 0; claims = 0;
    await assert.rejects(fixture.createManualGglOrder(input, adminActor, deps), err => bad === "auth" ? err instanceof GglAuthError : (err as { status?: number }).status === 422);
    assert.equal(submits, 0); assert.equal(claims, 0);
  });
});

test("manual order idempotency recovers definitive failures, claims once and never repeats uncertain sends", async (t) => {
  const targetUrl = "https://wesetup.ru/journals-info/uv_lamp_runtime";
  const article = { id: "article", gglArticleId: 112653, title: "Учёт облучателей", bodyHtml: `<p><a href="${targetUrl}">журнал онлайн</a></p>` };
  const input = { campaignId: "campaign", donorSiteId: 277722, donorDomain: "posudaguide.ru", placementFormat: "article" as const, maxPriceRub: 1101, targetUrl, anchor: "журнал онлайн", idempotencyKey: "stable", articleDraft: { title: article.title, bodyHtml: article.bodyHtml } };
  let order: Record<string, unknown> | null = null, remoteCalls = 0, articleCreates = 0, mode = "ok";
  let busy: { id: string; status: string } | null = null;
  const releasedSlotArticles: unknown[] = [];
  const failed = () => ({ id: "order", ...input, campaignId: "campaign", articleId: article.id, status: "failed", gglReviewId: null });
  const prismaClient = {
    gglAccount: { findFirst: async () => ({ allowSeoApproveWithinPlan: false, availableRub: createFakeDecimal(4000), defaultCampaignId: 884931 }) },
    gglCampaign: { findFirst: async () => ({ id: "campaign", gglCampaignId: 884931, isWesetup: true }) },
    gglArticle: {
      findUnique: async ({ where }: { where: { campaignId: string } }) => { assert.equal(where.campaignId, "campaign"); return article; },
      create: async () => { articleCreates++; return article; },
    },
    gglOrder: {
      findUnique: async () => order ? { ...order } : null,
      findFirst: async ({ where }: { where: { campaignId: string; donorDomain: { in: string[] }; status: { in: string[] }; NOT?: { id: string } } }) => {
        assert.deepEqual(where.donorDomain.in, ["posudaguide.ru", "www.posudaguide.ru"]);
        return busy && where.NOT?.id !== busy.id && where.status.in.includes(busy.status) ? { id: busy.id } : null;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        if (order) throw Object.assign(new Error("unique"), { code: "P2002" });
        order = { id: "order", ...data }; return order;
      },
      updateMany: async ({ where, data }: { where: { status: string }; data: Record<string, unknown> }) => {
        if (order?.status !== where.status || order?.gglReviewId) return { count: 0 };
        Object.assign(order, data); return { count: 1 };
      },
      update: async ({ data }: { data: Record<string, unknown> }) => { Object.assign(order!, data); return order; },
    },
    gglPlannedSlot: {
      updateMany: async ({ where, data }: { where: { article: unknown }; data: { articleId: null } }) => {
        assert.equal(data.articleId, null);
        releasedSlotArticles.push(where.article);
        return { count: 1 };
      },
    },
  };
  const deps = {
    prismaClient: prismaClient as never,
    fetchLiveDonorPrice: async () => 1101,
    ensureTargetAnchorInGgl: async () => {},
    uploadArticleIfNeeded: async () => article.gglArticleId,
    submitRemoteOrder: async (args: { donorDomain: string; placementFormat: string; maxPriceRub: number; uploadedGglArticleId: number | null }) => {
      remoteCalls++;
      assert.equal(args.donorDomain, "posudaguide.ru"); assert.equal(args.placementFormat, "article");
      assert.equal(args.maxPriceRub, 1101); assert.equal(args.uploadedGglArticleId, 112653);
      if (mode === "not_applied" || mode === "may_have_applied") throw new GglCallError("fixture", mode);
      return { status: "applied" as const, gglReviewId: mode === "missing_id" ? null : 99800, priceRub: 1100 };
    },
    writeAudit: async () => {},
  };
  await t.test("failed attempt reuses its uploaded article and actual confirmed price", async () => {
    order = failed();
    assert.deepEqual(await createManualGglOrder(input, adminActor, deps), { orderId: "order", status: "pending_webmaster" });
    assert.equal(articleCreates, 0); assert.equal(remoteCalls, 1); assert.equal(order.priceRub, 1100);
    assert.deepEqual(releasedSlotArticles.at(-1), {
      OR: [{ id: article.id }, { title: article.title, bodyHtml: article.bodyHtml }],
    }, "the planner slot that lent this text gives it up");
    assert.equal((await createManualGglOrder(input, adminActor, deps)).orderId, "order");
    assert.equal(remoteCalls, 1, "confirmed replay does not buy again");
  });
  await t.test("duplicate clicks atomically claim one failed attempt", async () => {
    order = failed(); remoteCalls = 0;
    const results = await Promise.allSettled([createManualGglOrder(input, adminActor, deps), createManualGglOrder(input, adminActor, deps)]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(remoteCalls, 1);
  });
  for (const bad of ["sending", "rejected"]) await t.test(`cached ${bad} is a conflict, never a successful send`, async () => {
    order = { ...failed(), status: bad }; remoteCalls = 0;
    await assert.rejects(createManualGglOrder(input, adminActor, deps), e => e instanceof GglOrderError && e.status === 409);
    assert.equal(remoteCalls, 0);
  });
  await t.test("donor with another unfinished request in the campaign is refused before any GoGetLinks call", async () => {
    order = null; remoteCalls = 0; busy = { id: "uv-lamp-revision", status: "in_progress" };
    await assert.rejects(createManualGglOrder(input, adminActor, deps), e => e instanceof GglOrderError && e.status === 409 && /posudaguide\.ru/.test(e.message));
    assert.equal(remoteCalls, 0); assert.equal(order, null, "no failed row is claimed");
    busy = { id: "old-paid", status: "paid" };
    assert.equal((await createManualGglOrder(input, adminActor, deps)).status, "pending_webmaster", "finished placements do not block");
    busy = null;
  });
  await t.test("same key cannot return a different donor's order", async () => {
    order = { ...failed(), donorSiteId: 999, status: "pending_webmaster", gglReviewId: 123 }; remoteCalls = 0;
    await assert.rejects(createManualGglOrder(input, adminActor, deps), e => e instanceof GglOrderError && e.status === 409);
    assert.equal(remoteCalls, 0);
  });
  for (const bad of ["may_have_applied", "missing_id", "not_applied"]) await t.test(`${bad} retains the correct retry state`, async () => {
    order = failed(); mode = bad; remoteCalls = 0;
    await assert.rejects(createManualGglOrder(input, adminActor, deps));
    assert.equal(order.status, bad === "not_applied" ? "failed" : "sending");
    if (bad !== "not_applied") {
      await assert.rejects(createManualGglOrder(input, adminActor, deps), e => e instanceof GglOrderError && e.status === 409);
      assert.equal(remoteCalls, 1);
    } else {
      mode = "ok";
      assert.equal((await createManualGglOrder(input, adminActor, deps)).status, "pending_webmaster");
      assert.equal(remoteCalls, 2);
    }
  });
});

function verifiedSite(domain: string, targetUrl: string, score = 2) {
  return {
    version: 1 as const,
    checkedAt: Date.now(),
    level: "topic" as const,
    targetUrl,
    score,
    publications: [
      { title: "СанПиН для школьной столовой", url: `https://${domain}/school-canteen` },
      { title: "Как пройти проверку в кафе", url: `https://${domain}/inspection` },
    ],
  };
}

test("the default approval path restores the slot and blocks sending a legacy donor without evidence", async () => {
  let restored = false;
  await assert.rejects(approvePlannedSlot(
    { slotId: "legacy", idempotencyKey: "legacy-approval", actor: adminActor },
    {
      getAccountConfig: async () => ({ availableRub: 5000, allowSeoApproveWithinPlan: false }),
      prismaClient: {
        gglPlannedSlot: {
          updateMany: async () => ({ count: 1 }),
          findUnique: async () => ({
            donorSiteId: 1,
            donorDomain: "resttrade.ru",
            targetUrl: "/zhurnal-haccp",
            anchor: "wesetup.ru",
            donorMetricsJson: { trust: 10 },
          }),
        },
      } as never,
      revertSlotToPending: async () => { restored = true; },
      fetchLiveDonorPrice: async () => assert.fail("Live price must follow review"),
    },
  ), (error: unknown) => error instanceof GglOrderError && error.status === 422);
  assert.equal(restored, true);
});

test("Review Focus #3: concurrent approvePlannedSlot rejects second click with 409 and timeout stays approved_sending", async () => {
  let slotStatus = "pending_approval";
  let submitCalls = 0;
  const deps = {
    getAccountConfig: async () => ({ allowSeoApproveWithinPlan: false, availableRub: 8936.06 }),
    claimSlotForSend: async () => {
      if (slotStatus !== "pending_approval") return null;
      slotStatus = "approved_sending";
      return {
        id: "slot_1",
        maxPriceRub: 900,
        donorSiteId: 404,
        donorDomain: "food-safety.ru",
        placementFormat: "note" as const,
        targetUrl: "/zhurnal-generalnyh-uborok",
        anchor: "wesetup.ru",
        briefText: "Заметка про СанПиН",
        campaign: { id: "c_ws", gglCampaignId: 200001, isWesetup: true },
        article: null,
      };
    },
    fetchLiveDonorPrice: async () => 850,
    ensureTargetAnchorInGgl: async () => {},
    uploadArticleIfNeeded: async () => null,
    submitRemoteOrder: async () => {
      submitCalls += 1;
      return { status: "may_have_applied" as const, gglReviewId: null };
    },
    finalizeSlotOrder: async (_slotId: string, nextSlotStatus: string) => {
      slotStatus = nextSlotStatus;
      return "ord_new";
    },
    revertSlotToPending: async () => {
      slotStatus = "pending_approval";
    },
    writeAudit: async () => {},
  };

  const [first, second] = await Promise.allSettled([
    approvePlannedSlot({ slotId: "slot_1", idempotencyKey: "ap-1", actor: adminActor }, deps),
    approvePlannedSlot({ slotId: "slot_1", idempotencyKey: "ap-2", actor: adminActor }, deps),
  ]);

  assert.equal(first.status, "fulfilled");
  assert.equal(second.status, "rejected");
  assert.match(String((second as PromiseRejectedResult).reason), /409|уже отправляется/i);
  assert.equal(submitCalls, 1);
  assert.equal(slotStatus, "approved_sending", "uncertain network write must stay approved_sending until sync");
});

test("Review Focus #3 (timeout throw): mid-flight network timeout keeps GglOrder sending & slot approved_sending", async () => {
  let slotStatus = "pending_approval";
  let finalizedOrderStatus: string | null = null;
  let reverted = false;

  await assert.rejects(
    () =>
      approvePlannedSlot(
        { slotId: "slot_net_err", idempotencyKey: "ap-net-err", actor: adminActor },
        {
          getAccountConfig: async () => ({ allowSeoApproveWithinPlan: false, availableRub: 5000 }),
          claimSlotForSend: async () => {
            slotStatus = "approved_sending";
            return {
              id: "slot_net_err",
              maxPriceRub: 900,
              donorSiteId: 404,
              donorDomain: "food-safety.ru",
              placementFormat: "note" as const,
              targetUrl: "/zhurnal-generalnyh-uborok",
              anchor: "wesetup.ru",
              briefText: "Заметка",
              campaign: { id: "c_ws", gglCampaignId: 200001, isWesetup: true },
              article: null,
            };
          },
          fetchLiveDonorPrice: async () => 800,
          ensureTargetAnchorInGgl: async () => {},
          uploadArticleIfNeeded: async () => null,
          submitRemoteOrder: async () => {
            throw new GglCallError("Socket hang up mid-flight", "error");
          },
          finalizeSlotOrder: async (_slotId, nextSlotStatus, meta) => {
            slotStatus = nextSlotStatus;
            finalizedOrderStatus = meta.orderStatus;
            return "ord_sending_1";
          },
          revertSlotToPending: async () => {
            reverted = true;
            slotStatus = "pending_approval";
          },
          writeAudit: async () => {},
        },
      ),
    GglCallError,
  );

  assert.equal(reverted, false, "must NOT revert slot on ambiguous network timeout");
  assert.equal(slotStatus, "approved_sending");
  assert.equal(finalizedOrderStatus, "sending");
});

test("Review Focus #4: approvePlannedSlot aborts with 0 spend on donor price hike, low balance, or non-wesetup campaign", async () => {
  let submitCalled = false;
  let reverted = false;
  await assert.rejects(
    () =>
      approvePlannedSlot(
        { slotId: "slot_hike", idempotencyKey: "ap-hike", actor: adminActor },
        {
          getAccountConfig: async () => ({ allowSeoApproveWithinPlan: false, availableRub: 8936.06 }),
          claimSlotForSend: async () => ({
            id: "slot_hike",
            maxPriceRub: 900,
            donorSiteId: 404,
            donorDomain: "food-safety.ru",
            placementFormat: "article" as const,
            targetUrl: "/zhurnal-generalnyh-uborok",
            anchor: "журнал генеральных уборок",
            briefText: null,
            campaign: { id: "c_ws", gglCampaignId: 200001, isWesetup: true },
            article: { id: "art_1", gglArticleId: null, title: "T", announcement: "A", bodyHtml: "<p>B</p>" },
          }),
          fetchLiveDonorPrice: async () => 1200, // hiked above 900 ₽!
          ensureTargetAnchorInGgl: async () => {},
          uploadArticleIfNeeded: async () => null,
          submitRemoteOrder: async () => {
            submitCalled = true;
            return { status: "applied" as const, gglReviewId: 1 };
          },
          finalizeSlotOrder: async () => "ord_x",
          revertSlotToPending: async () => {
            reverted = true;
          },
          writeAudit: async () => {},
        },
      ),
    /цена донора выросла.*1200.*900/i,
  );
  assert.equal(submitCalled, false);
  assert.equal(reverted, true, "pre-send guard failure safely returns slot to pending_approval");

  // Low balance check (< livePrice)
  let lowBalSubmitCalled = false;
  let lowBalReverted = false;
  await assert.rejects(
    () =>
      approvePlannedSlot(
        { slotId: "slot_low_bal", idempotencyKey: "ap-low-bal", actor: adminActor },
        {
          getAccountConfig: async () => ({ allowSeoApproveWithinPlan: false, availableRub: 500 }),
          claimSlotForSend: async () => ({
            id: "slot_low_bal",
            maxPriceRub: 900,
            donorSiteId: 404,
            donorDomain: "food-safety.ru",
            placementFormat: "note" as const,
            targetUrl: "/zhurnal-generalnyh-uborok",
            anchor: "wesetup.ru",
            briefText: "ТЗ",
            campaign: { id: "c_ws", gglCampaignId: 200001, isWesetup: true },
            article: null,
          }),
          fetchLiveDonorPrice: async () => 850,
          ensureTargetAnchorInGgl: async () => {},
          uploadArticleIfNeeded: async () => null,
          submitRemoteOrder: async () => {
            lowBalSubmitCalled = true;
            return { status: "applied" as const, gglReviewId: 2 };
          },
          finalizeSlotOrder: async () => "ord_y",
          revertSlotToPending: async () => {
            lowBalReverted = true;
          },
          writeAudit: async () => {},
        },
      ),
    (err: unknown) =>
      err instanceof GglOrderError && err.status === 422 && /недостаточно.*средств|баланс/i.test(err.message),
  );
  assert.equal(lowBalSubmitCalled, false);
  assert.equal(lowBalReverted, true);

  // Non-wesetup campaign check (isWesetup: false)
  let nonWsSubmitCalled = false;
  let nonWsReverted = false;
  await assert.rejects(
    () =>
      approvePlannedSlot(
        { slotId: "slot_yb", idempotencyKey: "ap-yb", actor: adminActor },
        {
          getAccountConfig: async () => ({ allowSeoApproveWithinPlan: false, availableRub: 9000 }),
          claimSlotForSend: async () => ({
            id: "slot_yb",
            maxPriceRub: 900,
            donorSiteId: 404,
            donorDomain: "music-blog.ru",
            placementFormat: "note" as const,
            targetUrl: "https://yesbeat.ru",
            anchor: "yesbeat",
            briefText: null,
            campaign: { id: "c_yb", gglCampaignId: 149699, isWesetup: false },
            article: null,
          }),
          fetchLiveDonorPrice: async () => 500,
          ensureTargetAnchorInGgl: async () => {},
          uploadArticleIfNeeded: async () => null,
          submitRemoteOrder: async () => {
            nonWsSubmitCalled = true;
            return { status: "applied" as const, gglReviewId: 3 };
          },
          finalizeSlotOrder: async () => "ord_z",
          revertSlotToPending: async () => {
            nonWsReverted = true;
          },
          writeAudit: async () => {},
        },
      ),
    GglIsolationError,
  );
  assert.equal(nonWsSubmitCalled, false);
  assert.equal(nonWsReverted, true);
});

test("canApproveGglSpend gates: SEO user blocked on upsertSchedulePlan & createManualGglOrder, and gated by allowSeoApproveWithinPlan on approvePlannedSlot", async () => {
  // 1. SEO user rejected (403) on upsertSchedulePlan even if allowSeoApproveWithinPlan is true
  await assert.rejects(
    () =>
      upsertSchedulePlan(
        {
          name: "План ноябрь",
          campaignId: "c_ws",
          kind: "monthly",
          budgetRub: 5000,
          maxPricePerLinkRub: 1000,
        },
        seoActor,
        {
          getAccountConfig: async () => ({ allowSeoApproveWithinPlan: true, availableRub: 8000 }),
        },
      ),
    (err: unknown) => err instanceof GglOrderError && err.status === 403,
  );

  // 2. SEO user rejected (403) on createManualGglOrder even if allowSeoApproveWithinPlan is true
  await assert.rejects(
    () =>
      createManualGglOrder(
        {
          campaignId: "c_ws",
          donorSiteId: 501,
          donorDomain: "horeca-journal.ru",
          placementFormat: "note",
          maxPriceRub: 900,
          targetUrl: "/zhurnal-haccp",
          anchor: "wesetup.ru",
          idempotencyKey: "manual-seo-1",
        },
        seoActor,
        {
          getAccountConfig: async () => ({ allowSeoApproveWithinPlan: true, availableRub: 8000 }),
        },
      ),
    (err: unknown) => err instanceof GglOrderError && err.status === 403,
  );

  // 3. SEO user rejected (403) on approvePlannedSlot when allowSeoApproveWithinPlan === false
  let claimedWhenForbidden = false;
  await assert.rejects(
    () =>
      approvePlannedSlot(
        { slotId: "slot_seo_1", idempotencyKey: "ap-seo-deny", actor: seoActor },
        {
          getAccountConfig: async () => ({ allowSeoApproveWithinPlan: false, availableRub: 8000 }),
          claimSlotForSend: async () => {
            claimedWhenForbidden = true;
            return null;
          },
        },
      ),
    (err: unknown) => err instanceof GglOrderError && err.status === 403,
  );
  assert.equal(claimedWhenForbidden, false, "must reject 403 before claiming slot");

  // 4. SEO user permitted on approvePlannedSlot when allowSeoApproveWithinPlan === true
  const seoApproved = await approvePlannedSlot(
    { slotId: "slot_seo_1", idempotencyKey: "ap-seo-allow", actor: seoActor },
    {
      getAccountConfig: async () => ({ allowSeoApproveWithinPlan: true, availableRub: 8000 }),
      claimSlotForSend: async () => ({
        id: "slot_seo_1",
        maxPriceRub: 900,
        donorSiteId: 404,
        donorDomain: "food-safety.ru",
        placementFormat: "article" as const,
        targetUrl: "/zhurnal-generalnyh-uborok",
        anchor: "журнал генеральных уборок",
        briefText: "Комментарий вебмастеру",
        campaign: { id: "c_ws", gglCampaignId: 200001, isWesetup: true },
        article: {
          id: "art_seo",
          gglArticleId: null,
          title: "Статья по СанПиН",
          announcement: "Анонс",
          bodyHtml: '<p><a href="https://wesetup.ru/zhurnal-generalnyh-uborok">журнал генеральных уборок</a></p>',
        },
      }),
      fetchLiveDonorPrice: async () => 840,
      ensureTargetAnchorInGgl: async () => {},
      uploadArticleIfNeeded: async () => 9912,
      submitRemoteOrder: async () => ({ status: "applied" as const, gglReviewId: 7001 }),
      finalizeSlotOrder: async () => "ord_seo_ok",
      revertSlotToPending: async () => {},
      writeAudit: async () => {},
    },
  );
  assert.equal(seoApproved.slotStatus, "ordered");
  assert.equal(seoApproved.orderId, "ord_seo_ok");
});

test("materializePlanSlots & prepareUpcomingPlannedSlots stop strictly at pending_approval with zero submitLinkOrder calls", async () => {
  const createdSlots: Array<{ id: string; planId: string; scheduledDate: string; maxPriceRub: number; status: string }> = [];
  const matResult = await materializePlanSlots(new Date("2026-11-05T10:00:00Z"), {
    loadActivePlans: async () => [
      {
        id: "plan_ws",
        campaignId: "c_ws",
        isWesetup: true,
        kind: "monthly",
        budgetRub: 2000,
        maxPricePerLinkRub: 900,
        startsAt: new Date("2026-11-05T00:00:00Z"),
        scheduleDaysOfWeek: [2, 5],
        existingSlots: [],
      },
      {
        id: "plan_foreign",
        campaignId: "c_yb",
        isWesetup: false,
        kind: "monthly",
        budgetRub: 5000,
        maxPricePerLinkRub: 900,
        startsAt: new Date("2026-11-05T00:00:00Z"),
        scheduleDaysOfWeek: [2, 5],
        existingSlots: [],
      },
    ],
    createSlot: async (data) => {
      createdSlots.push({
        id: `slot_${createdSlots.length + 1}`,
        planId: data.planId,
        scheduledDate: data.scheduledDate,
        maxPriceRub: data.maxPriceRub,
        status: data.status,
      });
      return true;
    },
  });

  // 2000 RUB monthly budget with 900 RUB max per link allows 2 slots in 2026-11 + 2 slots in 2026-12 (within 30-day window), strictly for wesetup.ru
  assert.equal(matResult.created, 4);
  assert.equal(createdSlots.filter((s) => s.scheduledDate.startsWith("2026-11")).length, 2);
  assert.equal(createdSlots.filter((s) => s.scheduledDate.startsWith("2026-12")).length, 2);
  assert.ok(createdSlots.every((s) => s.planId === "plan_ws" && s.status === "planned"));

  // Now prepare upcoming slots — verify ZERO submitLinkOrder calls and final status === "pending_approval"
  const finalizedSlotHolder: { payload: Record<string, unknown> | null } = { payload: null };

  const prepResult = await prepareUpcomingPlannedSlots(new Date("2026-11-05T10:00:00Z"), 7, {
    findUpcomingPlannedSlots: async () => [
      {
        id: "slot_prep_1",
        planId: "plan_ws",
        scheduledDate: "2026-11-06",
        maxPriceRub: 900,
        plan: {
          id: "plan_ws",
          campaignId: "c_ws",
          minTfCf: 10,
          minTrust: 4,
          minDailyTraffic: 100,
          allowedFormats: ["article", "note"],
          anchorMixBrandPct: 50,
          campaign: { id: "c_ws", gglCampaignId: 200001, isWesetup: true },
        },
      },
    ],
    claimSlotPreparing: async () => true,
    loadScoringContext: async () => ({
      clusters: [
        {
          snapshotId: "snap_1",
          domain: "haccp-online.ru",
          phrase: "бракеражный журнал",
          trafficSharePct: 17.6,
          channel: "paid" as const,
          mappedTargetUrl: "/zhurnal-brakerazha-gotovoy-produkcii",
        },
      ],
      topvisorRows: [
        {
          phrase: "бракеражный журнал",
          yandexPos: 11,
          googlePos: 14,
          relevantUrl: "https://wesetup.ru/zhurnal-brakerazha-gotovoy-produkcii",
        },
      ],
      existingOrders: [],
      usedDonorDomains: new Set(["already-bought.ru"]),
      candidatePages: [
        {
          url: "/zhurnal-brakerazha-gotovoy-produkcii",
          title: "Бракеражный журнал готовой продукции",
          facts: ["Электронный журнал бракеража по СанПиН в WeSetup"],
          keywords: ["бракеражный журнал"],
        },
      ],
    }),
    searchCatalogDonors: async () => [
      {
        siteId: 444,
        domain: "resttrade.ru",
        priceArticleRub: 400,
        priceNoteRub: 350,
        tf: 39,
        cf: 51,
        trust: 10,
        dailyTraffic: 2600,
        indexedYandex: true,
        indexedGoogle: true,
      },
      {
        siteId: 111,
        domain: "already-bought.ru",
        priceArticleRub: 700,
        priceNoteRub: 600,
        tf: 20,
        cf: 25,
        trust: 8,
        dailyTraffic: 1500,
        indexedYandex: true,
        indexedGoogle: true,
      },
      {
        siteId: 222,
        domain: "horeca-expert.ru",
        priceArticleRub: 850,
        priceNoteRub: 750,
        tf: 18,
        cf: 22,
        trust: 7,
        dailyTraffic: 1200,
        indexedYandex: true,
        indexedGoogle: true,
      },
      {
        siteId: 333,
        domain: "sanpin-news.ru",
        priceArticleRub: 880,
        priceNoteRub: 780,
        tf: 14,
        cf: 19,
        trust: 6,
        dailyTraffic: 900,
        indexedYandex: true,
        indexedGoogle: true,
      },
    ],
    assessDonor: async (domain, targetUrl) =>
      domain === "resttrade.ru" ? null : verifiedSite(domain, targetUrl),
    editorialReview: null,
    generateDraft: async (draftInput) => ({
      title: `Контроль качества блюд на ${draftInput.donorDomain}`,
      announcement: "Разбор бракеража готовой продукции в общепите",
      bodyHtml: `<p>Вести журнал удобно на <a href="https://wesetup.ru${draftInput.targetUrl}">${draftInput.anchor}</a>.</p>`,
      metaTitle: "Бракераж блюд",
      metaDescription: "Инструкция по журналу бракеража",
      metaKeywords: "бракеражный журнал, хассп",
      briefText: "Просьба разместить статью без изменений ссылки.",
    }),
    savePreparedSlot: async (_slotId, payload) => {
      finalizedSlotHolder.payload = payload as unknown as Record<string, unknown>;
    },
    revertPreparingSlot: async () => {},
  });

  assert.equal(prepResult.prepared, 1);
  assert.equal(prepResult.skipped, 0);
  const finalizedSlotPayload = finalizedSlotHolder.payload;
  assert.ok(finalizedSlotPayload);
  assert.equal(finalizedSlotPayload.status, "pending_approval");
  assert.equal(finalizedSlotPayload.donorDomain, "horeca-expert.ru", "already-bought.ru must be excluded");
  assert.equal(finalizedSlotPayload.placementFormat, "article");
  assert.equal(finalizedSlotPayload.estimatedPriceRub, 850);
  assert.equal((finalizedSlotPayload.alternativeDonors as Array<{ domain: string }>)[0]?.domain, "sanpin-news.ru");
});

test("automatic re-review of an overdue legacy slot preserves the landing, anchor and existing draft", async () => {
  const targetUrl = "/sanpin-2-3-2-4-4282-26";
  const previous = {
    id: "legacy-overdue",
    planId: "plan_ws",
    scheduledDate: "2026-11-12",
    maxPriceRub: 2500,
    status: "pending_approval",
    updatedAt: new Date("2026-11-09T00:00:00Z"),
    donorDomain: "resttrade.ru",
    donorMetricsJson: { trust: 10 },
    targetUrl,
    targetKeyword: "санпин для общепита",
    anchor: "wesetup.ru",
    anchorKind: "url_brand",
    articleId: "preserve-draft",
    plan: {
      id: "plan_ws", campaignId: "c_ws", minTfCf: 25, minTrust: 8,
      minDailyTraffic: 1000, allowedFormats: ["article"], anchorMixBrandPct: 60,
      campaign: { id: "c_ws", gglCampaignId: 200001, isWesetup: true },
    },
  };
  let reviewed = false;
  let replyReady = false;
  let shortlisted: EditorialCandidate[] = [];
  const options: PrepareSlotsDeps = {
    prismaClient: {
      gglPlannedSlot: {
        findMany: async ({ where }: { where: { OR: { status: string }[] } }) => {
          assert.ok(where.OR.some((condition) => condition.status === "pending_approval"));
          return [previous];
        },
        updateMany: async ({ where }: { where: { status: string; updatedAt: Date } }) => {
          assert.equal(where.status, "pending_approval");
          assert.equal(where.updatedAt, previous.updatedAt);
          return { count: 1 };
        },
        update: async ({ data }: { data: Record<string, unknown> }) => {
          assert.equal(data.status, "pending_approval");
          assert.equal(data.targetUrl, targetUrl);
          assert.equal(data.anchor, previous.anchor);
          assert.equal(data.donorDomain, "publisher.ru");
          assert.equal(data.article, undefined);
          assert.match(JSON.stringify(data.donorMetricsJson), /Практическая рубрика/);
          reviewed = true;
        },
      },
    } as never,
    loadScoringContext: async () => ({
      clusters: [], topvisorRows: [], existingOrders: [], candidatePages: [],
      usedDonorDomains: new Set(),
    }),
    searchCatalogDonors: async () => [{
      siteId: 91, domain: "publisher.ru", priceArticleRub: 1100, priceNoteRub: null,
      tf: 30, cf: 30, trust: 8, dailyTraffic: 1500, indexedYandex: true, indexedGoogle: true,
    }],
    assessDonor: async (domain: string, landing: string) => verifiedSite(domain, landing),
    revertPreparingSlot: async () => {},
    editorialReview: {
      resume: async () => !shortlisted.length
        ? { status: "new" as const }
        : !replyReady
          ? {
              status: "waiting" as const,
              meta: {
                jobId: "job-1",
                queuedAt: 1,
                candidateDomains: shortlisted.map((c) => c.domain),
              },
            }
          : {
              status: "complete" as const,
              candidates: applyGglEditorialReview(
                '{"recommendations":[{"siteId":91,"verdict":"recommended","reason":"Практическая рубрика для рестораторов"}]}',
                shortlisted,
              )!,
            },
      enqueue: async (_context: unknown, candidates: EditorialCandidate[]) => { shortlisted = candidates; },
      clear: async () => {},
    },
    generateDraft: async () => assert.fail("The existing draft must be preserved"),
  };
  const queued = await prepareUpcomingPlannedSlots(new Date("2026-11-18T00:00:00Z"), 7, options);
  assert.equal(queued.prepared, 0);
  assert.equal(reviewed, false);
  assert.equal(shortlisted[0]?.siteId, 91);
  const waiting = await prepareUpcomingPlannedSlots(new Date("2026-11-18T00:00:00Z"), 7, options);
  assert.equal(waiting.prepared, 0);
  assert.equal(reviewed, false);
  replyReady = true;
  const result = await prepareUpcomingPlannedSlots(new Date("2026-11-18T00:00:00Z"), 7, options);
  assert.equal(result.prepared, 1);
  assert.equal(reviewed, true);
});

test("recycleRejectedSlotOrders swaps next alternative donor and returns slot to pending_approval", async () => {
  const updated: Array<{ slotId: string; donorDomain: string; status: string }> = [];
  const res = await recycleRejectedSlotOrders({
    findRejectedLinkedSlots: async () => [
      {
        slotId: "slot_r1",
        alternativeDonors: [
          {
            siteId: 77,
            domain: "backup-horeca.ru",
            priceRub: 820,
            format: "article",
            metrics: { tf: 15, cf: 20, trust: 6, dailyTraffic: 800 },
          },
        ],
      },
    ],
    applyFallbackDonor: async (slotId, nextDonor) => {
      updated.push({ slotId, donorDomain: nextDonor.domain, status: "pending_approval" });
    },
  });
  assert.deepEqual(res.recycledSlotIds, ["slot_r1"]);
  assert.equal(updated[0].donorDomain, "backup-horeca.ru");
  assert.equal(updated[0].status, "pending_approval");
});

test("recycleRejectedSlotOrders marks slot failed and detaches rejected order when fallback donors are exhausted, freeing committed budget and unblocking mutatePlannedSlot", async () => {
  // 1. DI path: handles mixed candidates (one with fallback donor, one with empty alternativeDonors)
  const appliedFallbacks: string[] = [];
  const markedExhausted: string[] = [];
  const diRes = await recycleRejectedSlotOrders({
    findRejectedLinkedSlots: async () => [
      {
        slotId: "slot_with_alt",
        alternativeDonors: [
          {
            siteId: 77,
            domain: "backup-horeca.ru",
            priceRub: 820,
            format: "article",
            metrics: { tf: 15, cf: 20, trust: 6, dailyTraffic: 800 },
          },
        ],
      },
      {
        slotId: "slot_exhausted",
        alternativeDonors: [],
      },
    ],
    applyFallbackDonor: async (slotId) => {
      appliedFallbacks.push(slotId);
    },
    markExhaustedSlot: async (slotId) => {
      markedExhausted.push(slotId);
    },
  });

  assert.deepEqual(diRes.recycledSlotIds, ["slot_with_alt"]);
  assert.deepEqual(diRes.exhaustedSlotIds, ["slot_exhausted"]);
  assert.deepEqual(appliedFallbacks, ["slot_with_alt"]);
  assert.deepEqual(markedExhausted, ["slot_exhausted"]);

  // 2. Default Prisma path + materializePlanSlots budget release + mutatePlannedSlot unlocked
  let dbSlot: Record<string, unknown> = {
    id: "slot_exhausted_db",
    planId: "plan_1time",
    scheduledDate: "2026-11-04",
    maxPriceRub: 900,
    estimatedPriceRub: 880,
    targetUrl: "/zhurnal-haccp",
    targetKeyword: "журналы хассп",
    donorSiteId: 501,
    donorDomain: "rejected-donor.ru",
    donorMetricsJson: { tf: 15, cf: 19, trust: 6, dailyTraffic: 600 },
    placementFormat: "article",
    anchor: "журналы хассп",
    anchorKind: "exact",
    articleId: null,
    briefText: "ТЗ",
    alternativeDonorsJson: [],
    status: "ordered",
    approvedByUserId: "u_root",
    approvedByName: "Олег",
    approvedAt: new Date("2026-11-04T09:00:00Z"),
    plan: { campaignId: "c_ws", campaign: { id: "c_ws", isWesetup: true } },
    article: null,
  };
  const orderDetachHolder: { detachedSlotId: string | null } = { detachedSlotId: null };

  const defaultRes = await recycleRejectedSlotOrders({
    prismaClient: {
      gglPlannedSlot: {
        findMany: async () => [dbSlot],
        update: async ({ data }: { data: Record<string, unknown> }) => {
          dbSlot = { ...dbSlot, ...data };
          return dbSlot;
        },
      },
      gglOrder: {
        updateMany: async ({ where }: { where: { plannedSlotId?: string; status?: string } }) => {
          if (where.status === "rejected") {
            orderDetachHolder.detachedSlotId = where.plannedSlotId ?? null;
          }
          return { count: 1 };
        },
      },
    } as never,
  });

  assert.deepEqual(defaultRes.recycledSlotIds, []);
  assert.deepEqual(defaultRes.exhaustedSlotIds, ["slot_exhausted_db"]);
  assert.equal(
    orderDetachHolder.detachedSlotId,
    "slot_exhausted_db",
    "rejected order plannedSlotId FK must be detached when alternatives are exhausted",
  );
  assert.equal(dbSlot.status, "failed", "exhausted slot must transition out of ordered to failed");
  assert.equal(dbSlot.approvedByUserId, null);
  assert.match(String(dbSlot.selectionReason ?? ""), /исчерпан|отклонен/i);

  // Freed committed budget allows materializePlanSlots to schedule a replacement slot on a new date
  const replacementSlots: Array<{ scheduledDate: string; maxPriceRub: number }> = [];
  const matRes = await materializePlanSlots(new Date("2026-11-05T08:00:00Z"), {
    loadActivePlans: async () => [
      {
        id: "plan_1time",
        campaignId: "c_ws",
        isWesetup: true,
        kind: "one_time",
        budgetRub: 900,
        maxPricePerLinkRub: 900,
        startsAt: new Date("2026-11-01T00:00:00Z"),
        scheduleDaysOfWeek: [2, 5],
        existingSlots: [
          {
            scheduledDate: String(dbSlot.scheduledDate),
            maxPriceRub: Number(dbSlot.maxPriceRub),
            estimatedPriceRub: Number(dbSlot.estimatedPriceRub),
            status: String(dbSlot.status),
          },
        ],
      },
    ],
    createSlot: async (slotData) => {
      replacementSlots.push({
        scheduledDate: slotData.scheduledDate,
        maxPriceRub: slotData.maxPriceRub,
      });
      return true;
    },
  });
  assert.equal(matRes.created, 1, "freed budget must allow scheduling a replacement slot");
  assert.notEqual(replacementSlots[0]?.scheduledDate, "2026-11-04");

  // Admin / SEO specialist is no longer blocked with 409 on mutatePlannedSlot
  const skippedSlot = await mutatePlannedSlot(
    { slotId: "slot_exhausted_db", action: "skip", actor: seoActor },
    {
      prismaClient: {
        gglPlannedSlot: {
          findUnique: async () => dbSlot,
          update: async ({ data }: { data: Record<string, unknown> }) => {
            dbSlot = { ...dbSlot, ...data };
            return dbSlot;
          },
        },
        gglArticle: {
          update: async () => ({}),
          create: async () => ({}),
        },
      } as never,
      writeAudit: async () => {},
    },
  );
  assert.equal(skippedSlot.status, "skipped");
});

test("mutatePlannedSlot supports skip, swap_donor, and update_article while blocking already ordered slots", async () => {
  const audits: Array<{ action: string; entityId: string }> = [];
  let currentSlot: Record<string, unknown> = {
    id: "slot_m1",
    planId: "plan_ws",
    scheduledDate: "2026-11-10",
    maxPriceRub: 950,
    estimatedPriceRub: 860,
    targetUrl: "/zhurnal-haccp",
    targetKeyword: "журналы хассп",
    donorSiteId: 101,
    donorDomain: "donor-one.ru",
    donorMetricsJson: { tf: 16, cf: 20, trust: 6, dailyTraffic: 700, siteFit: verifiedSite("donor-one.ru", "/zhurnal-haccp") },
    placementFormat: "article",
    anchor: "журналы хассп",
    anchorKind: "exact",
    articleId: "art_m1",
    briefText: "Старое ТЗ",
    alternativeDonorsJson: [
      {
        siteId: 202,
        domain: "donor-two.ru",
        priceRub: 890,
        format: "note",
        metrics: { tf: 14, cf: 18, trust: 5, dailyTraffic: 650, siteFit: verifiedSite("donor-two.ru", "/zhurnal-haccp") },
      },
    ],
    status: "pending_approval",
    plan: { campaignId: "c_ws", campaign: { id: "c_ws", isWesetup: true } },
    article: {
      id: "art_m1",
      gglArticleId: 555,
      title: "Старый заголовок",
      announcement: "Старый анонс",
      bodyHtml: '<p><a href="https://wesetup.ru/zhurnal-haccp">журналы хассп</a></p>',
    },
  };
  const updatedArticleHolder: { data: Record<string, unknown> | null } = { data: null };

  const mockPrisma = {
    gglPlannedSlot: {
      findUnique: async () => currentSlot,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        currentSlot = { ...currentSlot, ...data };
        return currentSlot;
      },
    },
    gglArticle: {
      update: async ({ data }: { data: Record<string, unknown> }) => {
        updatedArticleHolder.data = data;
        return { ...(currentSlot.article as Record<string, unknown>), ...data };
      },
      create: async ({ data }: { data: Record<string, unknown> }) => ({ id: "art_created", ...data }),
    },
  };

  // 1. swap_donor
  const swapped = await mutatePlannedSlot(
    { slotId: "slot_m1", action: "swap_donor", donorSiteId: 202, actor: seoActor },
    {
      prismaClient: mockPrisma as never,
      writeAudit: async (entry) => {
        audits.push({ action: entry.action, entityId: entry.entityId });
      },
    },
  );
  assert.equal(swapped.donorDomain, "donor-two.ru");
  assert.equal(swapped.donorSiteId, 202);
  assert.equal(swapped.estimatedPriceRub, 890);
  const rotatedAlts = swapped.alternativeDonorsJson as Array<{ domain: string }>;
  assert.equal(rotatedAlts[0]?.domain, "donor-one.ru", "previous donor rotated to alternatives");

  // 2. update_article
  const articleEdited = await mutatePlannedSlot(
    {
      slotId: "slot_m1",
      action: "update_article",
      articlePatch: {
        title: "Обновлённый заголовок СанПиН",
        bodyHtml: '<p>Обновлённый текст со ссылкой <a href="https://wesetup.ru/zhurnal-haccp">wesetup.ru</a>.</p>',
        anchor: "wesetup.ru",
        anchorKind: "url_brand",
        briefText: "Новое ТЗ",
      },
      actor: seoActor,
    },
    {
      prismaClient: mockPrisma as never,
      writeAudit: async (entry) => {
        audits.push({ action: entry.action, entityId: entry.entityId });
      },
    },
  );
  assert.equal(articleEdited.anchor, "wesetup.ru");
  assert.equal(articleEdited.briefText, "Новое ТЗ");
  assert.equal(updatedArticleHolder.data?.title, "Обновлённый заголовок СанПиН");
  assert.equal(updatedArticleHolder.data?.gglArticleId, null, "edited article resets remote upload id");

  // 3. skip
  const skipped = await mutatePlannedSlot(
    { slotId: "slot_m1", action: "skip", actor: seoActor },
    {
      prismaClient: mockPrisma as never,
      writeAudit: async (entry) => {
        audits.push({ action: entry.action, entityId: entry.entityId });
      },
    },
  );
  assert.equal(skipped.status, "skipped");
  assert.ok(audits.some((a) => a.action === "ggl.slot.skip"));

  // 3b. assign_target and prepare_now
  const assigned = await mutatePlannedSlot(
    {
      slotId: "slot_m1",
      action: "assign_target",
      targetUrl: "/journals-info/fridge_temperature",
      targetKeyword: "журнал температур холодильников",
      prepareNow: true,
      actor: seoActor,
    },
    {
      prismaClient: mockPrisma as never,
      writeAudit: async (entry) => {
        audits.push({ action: entry.action, entityId: entry.entityId });
      },
    },
  );
  assert.equal(assigned.targetUrl, "/journals-info/fridge_temperature");
  assert.equal(assigned.targetKeyword, "журнал температур холодильников");
  assert.equal(assigned.status, "planned");

  const preparedNow = await mutatePlannedSlot(
    {
      slotId: "slot_m1",
      action: "prepare_now",
      actor: seoActor,
    },
    {
      prismaClient: mockPrisma as never,
      writeAudit: async () => {},
    },
  );
  assert.equal(preparedNow.id, "slot_m1");

  // 4. Blocking mutation when status === "ordered"
  currentSlot.status = "ordered";
  await assert.rejects(
    () =>
      mutatePlannedSlot(
        { slotId: "slot_m1", action: "skip", actor: adminActor },
        { prismaClient: mockPrisma as never, writeAudit: async () => {} },
      ),
    (err: unknown) => err instanceof GglOrderError && err.status === 409,
  );
});

test("plans, slots/[id], slots/[id]/approve, and orders API routes await params, validate input, enforce gates and serialize Decimals", async () => {
  // 1. /api/root/gogetlinks/plans (GET + POST)
  const plansRoute = loadRouteFixture<{
    GET: (req: Request) => Promise<Response>;
    POST: (req: Request) => Promise<Response>;
  }>("src/app/api/root/gogetlinks/plans/route.ts", {
    "@/lib/auth-helpers": {
      requireRoot: async () => ({ user: { id: "u_root", name: "Олег", isRoot: true } }),
    },
    "@/lib/db": {
      db: {
        gglSchedulePlan: {
          findMany: async () => [
            {
              id: "plan_1",
              name: "Ежемесячный план",
              campaignId: "c_ws",
              kind: "monthly",
              budgetRub: 5000,
              maxPricePerLinkRub: 900,
              startsAt: new Date("2026-11-05T00:00:00Z"),
              scheduleDaysOfWeek: [2, 5],
              minTfCf: 10,
              minTrust: 4,
              minDailyTraffic: 100,
              allowedFormats: ["article", "note"],
              anchorMixBrandPct: 50,
              isActive: true,
              createdByUserId: "u_root",
              createdAt: new Date("2026-11-05T00:00:00Z"),
              updatedAt: new Date("2026-11-05T00:00:00Z"),
            },
          ],
        },
        gglPlannedSlot: {
          findMany: async () => [],
        },
      },
    },
    "@/lib/seo/gogetlinks-orders.server": {
      GglOrderError,
      resolveGglActorFromSession: async () => seoActor,
      serializeSchedulePlan: (p: Record<string, unknown>) => p,
      serializePlannedSlot: (s: Record<string, unknown>) => s,
      upsertSchedulePlan: async () => {
        throw new GglOrderError(403, "Недостаточно прав для изменения плана");
      },
      materializePlanSlots: async () => ({ created: 0 }),
    },
  });

  const getPlansRes = await plansRoute.GET(new Request("https://wesetup.ru/api/root/gogetlinks/plans"));
  assert.equal(getPlansRes.status, 200);
  const getPlansJson = await getPlansRes.json();
  assert.equal(getPlansJson.plans.length, 1);
  assert.equal(getPlansJson.plans[0].budgetRub, 5000);

  const forbiddenPlanPost = await plansRoute.POST(
    new Request("https://wesetup.ru/api/root/gogetlinks/plans", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Новый план",
        campaignId: "c_ws",
        kind: "monthly",
        budgetRub: 5000,
        maxPricePerLinkRub: 900,
      }),
    }),
  );
  assert.equal(forbiddenPlanPost.status, 403);

  // 2. /api/root/gogetlinks/slots/[id] (PATCH)
  let capturedPatchSlotId = "";
  const slotMutateRoute = loadRouteFixture<{
    PATCH: (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  }>("src/app/api/root/gogetlinks/slots/[id]/route.ts", {
    "@/lib/auth-helpers": {
      requireRoot: async () => ({ user: { id: "u_seo", name: "Анна", isRoot: false } }),
    },
    "@/lib/seo/gogetlinks-orders.server": {
      GglOrderError,
      resolveGglActorFromSession: async () => seoActor,
      serializePlannedSlot: (s: Record<string, unknown>) => s,
      mutatePlannedSlotWithMeta: async (input: { slotId: string; action: string }) => {
        capturedPatchSlotId = input.slotId;
        return {
          slot: { id: input.slotId, status: input.action === "skip" ? "skipped" : "pending_approval" },
          preparationStatus: null,
        };
      },
    },
  });

  const patchSlotRes = await slotMutateRoute.PATCH(
    new Request("https://wesetup.ru/api/root/gogetlinks/slots/slot_abc", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "skip" }),
    }),
    { params: Promise.resolve({ id: "slot_abc" }) },
  );
  assert.equal(patchSlotRes.status, 200);
  assert.equal(capturedPatchSlotId, "slot_abc");

  // 3. /api/root/gogetlinks/slots/[id]/approve (POST)
  const slotApproveRoute = loadRouteFixture<{
    POST: (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  }>("src/app/api/root/gogetlinks/slots/[id]/approve/route.ts", {
    "@/lib/auth-helpers": {
      requireRoot: async () => ({ user: { id: "u_root", name: "Олег", isRoot: true } }),
    },
    "@/lib/seo/gogetlinks-orders.server": {
      GglOrderError,
      resolveGglActorFromSession: async () => adminActor,
      approvePlannedSlot: async (input: { slotId: string }) => {
        if (input.slotId === "slot_uncertain") return { slotStatus: "approved_sending", orderId: "ord_uncertain" };
        if (input.slotId === "slot_conflict") {
          throw new GglOrderError(409, "Слот уже отправляется или обработан");
        }
        return { slotStatus: "ordered", orderId: "ord_777" };
      },
    },
  });

  const conflictApproveRes = await slotApproveRoute.POST(
    new Request("https://wesetup.ru/api/root/gogetlinks/slots/slot_conflict/approve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idempotencyKey: "ap-conf-1" }),
    }),
    { params: Promise.resolve({ id: "slot_conflict" }) },
  );
  assert.equal(conflictApproveRes.status, 409);

  const okApproveRes = await slotApproveRoute.POST(
    new Request("https://wesetup.ru/api/root/gogetlinks/slots/slot_ok/approve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idempotencyKey: "ap-ok-1" }),
    }),
    { params: Promise.resolve({ id: "slot_ok" }) },
  );
  assert.equal(okApproveRes.status, 200);
  const okApproveJson = await okApproveRes.json();
  assert.equal(okApproveJson.slotStatus, "ordered");
  assert.equal(okApproveJson.orderId, "ord_777");

  const uncertainApproveRes = await slotApproveRoute.POST(new Request("https://wesetup.ru/api/root/gogetlinks/slots/slot_uncertain/approve", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idempotencyKey: "uncertain" }),
  }), { params: Promise.resolve({ id: "slot_uncertain" }) });
  assert.equal(uncertainApproveRes.status, 409, "an unconfirmed send must not trigger the UI success toast");

  // 4. /api/root/gogetlinks/orders (GET + POST)
  const ordersRoute = loadRouteFixture<{
    GET: (req: Request) => Promise<Response>;
    POST: (req: Request) => Promise<Response>;
  }>("src/app/api/root/gogetlinks/orders/route.ts", {
    "@/lib/auth-helpers": {
      requireRoot: async () => ({ user: { id: "u_root", name: "Олег", isRoot: true } }),
    },
    "@/lib/db": {
      db: {
        gglOrder: {
          findMany: async () => [
            {
              id: "ord_1",
              gglReviewId: 6046338,
              campaignId: "c_ws",
              campaign: {
                id: "c_ws",
                gglCampaignId: 200001,
                name: "WeSetup",
                domain: "wesetup.ru",
                isWesetup: true,
                state: "active",
              },
              donorSiteId: 404,
              donorDomain: "food-safety.ru",
              donorDailyTraffic: 1200,
              donorTfCf: "16 / 22",
              donorTrust: 7,
              placementFormat: "article",
              priceRub: createFakeDecimal(845.5),
              targetUrl: "https://wesetup.ru/zhurnal-haccp",
              anchor: "журналы хассп",
              publishedUrl: null,
              articleId: "art_1",
              paidAt: null,
              cancelledAt: null,
              indexedStatus: null,
              status: "pending_webmaster",
              origin: "scheduled_wesetup",
              initiatedByUserId: "u_root",
              initiatedByName: "Олег",
              approvedByUserId: "u_root",
              approvedByName: "Олег",
              approvedAt: new Date("2026-11-05T12:00:00Z"),
              plannedSlotId: "slot_ok",
              createdAt: new Date("2026-11-05T12:00:00Z"),
              updatedAt: new Date("2026-11-05T12:00:00Z"),
            },
          ],
        },
      },
    },
    "@/lib/seo/gogetlinks-orders.server": {
      GglOrderError,
      resolveGglActorFromSession: async () => adminActor,
      createManualGglOrder: async () => ({ orderId: "ord_manual_9", status: "pending_webmaster" }),
    },
  });

  const getOrdersRes = await ordersRoute.GET(new Request("https://wesetup.ru/api/root/gogetlinks/orders"));
  assert.equal(getOrdersRes.status, 200);
  const getOrdersJson = await getOrdersRes.json();
  assert.equal(typeof getOrdersJson.orders[0].priceRub, "number");
  assert.equal(getOrdersJson.orders[0].priceRub, 845.5);

  const createManualRes = await ordersRoute.POST(
    new Request("https://wesetup.ru/api/root/gogetlinks/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        campaignId: "c_ws",
        donorSiteId: 505,
        donorDomain: "horeca-daily.ru",
        placementFormat: "note",
        maxPriceRub: 900,
        targetUrl: "/zhurnal-haccp",
        anchor: "wesetup.ru",
        idempotencyKey: "manual-k-1",
      }),
    }),
  );
  assert.equal(createManualRes.status, 200);
  const createManualJson = await createManualRes.json();
  assert.equal(createManualJson.orderId, "ord_manual_9");
});

test("upsertSchedulePlan, createManualGglOrder & default recycleRejectedSlotOrders enforce isolation, price/balance guards and detach rejected plannedSlotId", async () => {
  const audits: string[] = [];

  // 1. upsertSchedulePlan rejects non-wesetup campaign and succeeds for wesetup.ru
  const planPrisma = {
    gglAccount: {
      findFirst: async () => ({ allowSeoApproveWithinPlan: false, availableRub: createFakeDecimal(5000) }),
    },
    gglCampaign: {
      findFirst: async ({ where }: { where: { OR?: Array<{ id?: string }> } }) => {
        const ref = where.OR?.[0]?.id;
        if (ref === "c_yb") return { id: "c_yb", gglCampaignId: 149699, domain: "yesbeat.ru", isWesetup: false };
        return { id: "c_ws", gglCampaignId: 200001, domain: "wesetup.ru", isWesetup: true };
      },
    },
    gglSchedulePlan: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: "plan_created_1",
        createdAt: new Date("2026-11-05T10:00:00Z"),
        updatedAt: new Date("2026-11-05T10:00:00Z"),
        ...data,
      }),
      findUnique: async () => null,
      update: async () => {
        throw new Error("not expected");
      },
    },
  };

  await assert.rejects(
    () =>
      upsertSchedulePlan(
        { name: "Чужой план", campaignId: "c_yb", kind: "monthly", budgetRub: 5000, maxPricePerLinkRub: 900 },
        adminActor,
        { prismaClient: planPrisma as never, writeAudit: async () => {} },
      ),
    GglIsolationError,
  );

  const createdPlan = await upsertSchedulePlan(
    { name: "Стартовый пакет", campaignId: "c_ws", kind: "one_time", budgetRub: 10000, maxPricePerLinkRub: 1000 },
    adminActor,
    {
      prismaClient: planPrisma as never,
      writeAudit: async (e) => {
        audits.push(e.action);
      },
    },
  );
  assert.equal(createdPlan.id, "plan_created_1");
  assert.ok(audits.includes("ggl.plan.update"));

  // 2. createManualGglOrder enforces wesetup.ru URL, live price cap, and writes manual_wesetup order
  const manualOrders = new Map<string, Record<string, unknown>>();
  const manualPrisma = {
    gglAccount: {
      findFirst: async () => ({
        allowSeoApproveWithinPlan: false,
        availableRub: createFakeDecimal(4000),
        defaultCampaignId: 200001,
      }),
    },
    gglCampaign: {
      findFirst: async () => ({ id: "c_ws", gglCampaignId: 200001, domain: "wesetup.ru", isWesetup: true }),
    },
    gglArticle: {
      findUnique: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => ({ id: "art_man_1", gglArticleId: null, ...data }),
      update: async () => ({}),
    },
    gglOrder: {
      findFirst: async () => null,
      findUnique: async ({ where }: { where: { idempotencyKey: string } }) =>
        (manualOrders.get(where.idempotencyKey) as { id: string; status: string } | undefined) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const rec = { id: "ord_man_1", ...data };
        manualOrders.set(String(data.idempotencyKey), rec);
        return rec;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        for (const rec of manualOrders.values()) {
          if (rec.id === where.id) Object.assign(rec, data);
        }
        return { id: where.id, ...data };
      },
    },
  };

  await assert.rejects(
    () =>
      createManualGglOrder(
        {
          campaignId: "c_ws",
          donorSiteId: 801,
          donorDomain: "horeca.ru",
          placementFormat: "note",
          maxPriceRub: 900,
          targetUrl: "https://yesbeat.ru/music",
          anchor: "yesbeat",
          idempotencyKey: "man-bad-url",
        },
        adminActor,
        { prismaClient: manualPrisma as never, writeAudit: async () => {} },
      ),
    GglIsolationError,
  );

  await assert.rejects(
    () =>
      createManualGglOrder(
        {
          campaignId: "c_ws",
          donorSiteId: 801,
          donorDomain: "horeca.ru",
          placementFormat: "note",
          maxPriceRub: 800,
          targetUrl: "/zhurnal-haccp",
          anchor: "wesetup.ru",
          idempotencyKey: "man-price-hike",
        },
        adminActor,
        {
          prismaClient: manualPrisma as never,
          fetchLiveDonorPrice: async () => 1100,
          writeAudit: async () => {},
        },
      ),
    (err: unknown) => err instanceof GglOrderError && err.status === 422,
  );

  const manualRes = await createManualGglOrder(
    {
      campaignId: "c_ws",
      donorSiteId: 801,
      donorDomain: "horeca.ru",
      placementFormat: "note",
      maxPriceRub: 950,
      targetUrl: "/zhurnal-haccp",
      anchor: "wesetup.ru",
      idempotencyKey: "man-ok-1",
    },
    adminActor,
    {
      prismaClient: manualPrisma as never,
      fetchLiveDonorPrice: async () => 870,
      ensureTargetAnchorInGgl: async () => {},
      uploadArticleIfNeeded: async () => null,
      submitRemoteOrder: async () => ({ status: "applied", gglReviewId: 99100 }),
      writeAudit: async (e) => {
        audits.push(e.action);
      },
    },
  );
  assert.equal(manualRes.orderId, "ord_man_1");
  assert.equal(manualRes.status, "pending_webmaster");
  assert.equal(manualOrders.get("man-ok-1")?.origin, "manual_wesetup");
  assert.ok(audits.includes("ggl.order.manual_create"));

  // 3. Default recycleRejectedSlotOrders detaches plannedSlotId on rejected GglOrder and resets slot to pending_approval
  const recycleHolder: { detachedSlotId: string | null; slotUpdate: Record<string, unknown> | null } = {
    detachedSlotId: null,
    slotUpdate: null,
  };
  const recycleRes = await recycleRejectedSlotOrders({
    prismaClient: {
      gglPlannedSlot: {
        findMany: async () => [
          {
            id: "slot_rej_db",
            targetUrl: "/zhurnal-haccp",
            alternativeDonorsJson: [
              {
                siteId: 909,
                domain: "fallback-sanpin.ru",
                priceRub: 790,
                format: "note",
                metrics: { tf: 14, cf: 18, trust: 5, dailyTraffic: 500, siteFit: verifiedSite("fallback-sanpin.ru", "/zhurnal-haccp") },
              },
            ],
          },
        ],
        update: async ({ data }: { data: Record<string, unknown> }) => {
          recycleHolder.slotUpdate = data;
          return data;
        },
      },
      gglOrder: {
        updateMany: async ({ where }: { where: { plannedSlotId?: string } }) => {
          recycleHolder.detachedSlotId = where.plannedSlotId ?? null;
          return { count: 1 };
        },
      },
    } as never,
  });
  assert.deepEqual(recycleRes.recycledSlotIds, ["slot_rej_db"]);
  assert.equal(recycleHolder.detachedSlotId, "slot_rej_db", "must detach rejected order plannedSlotId unique FK");
  assert.equal(recycleHolder.slotUpdate?.status, "pending_approval");
  assert.equal(recycleHolder.slotUpdate?.donorDomain, "fallback-sanpin.ru");
});

test("AC2: mutatePlannedSlot action upload_article uploads once, persists gglArticleId, is idempotent, and rejects missing article", async () => {
  let uploadCalls = 0;
  let articleUpdateData: Record<string, unknown> | null = null;
  const audits: string[] = [];

  const slotState: Record<string, unknown> = {
    id: "slot_up_1",
    planId: "plan_ws",
    status: "pending_approval",
    plan: { campaignId: "c_ws", campaign: { id: "c_ws", gglCampaignId: 7001, isWesetup: true } },
    article: {
      id: "art_up_1",
      gglArticleId: null as number | null,
      title: "Контроль температуры в холодильниках по СанПиН",
      announcement: "Краткий анонс статьи",
      bodyHtml: "<p>Подробный текст статьи со ссылкой на wesetup.ru.</p>",
      status: "draft",
    },
  };

  const mockPrisma = {
    gglPlannedSlot: {
      findUnique: async () => slotState,
    },
    gglArticle: {
      findFirst: async () => null,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        articleUpdateData = data;
        slotState.article = { ...(slotState.article as Record<string, unknown>), ...data };
        return slotState.article;
      },
    },
  };

  // 1. Uploads article and persists gglArticleId
  const uploadedSlot = await mutatePlannedSlot(
    { slotId: "slot_up_1", action: "upload_article", actor: seoActor },
    {
      prismaClient: mockPrisma as never,
      uploadArticle: async (args) => {
        uploadCalls += 1;
        assert.equal(args.campaignId, "7001");
        assert.equal(args.campaignIdForGuard, "c_ws");
        return { articleId: 91234, bodyHtml: '<p><a href="https://wesetup.ru/journals-info/general_cleaning">WeSetup</a></p>', targetUrl: "https://wesetup.ru/journals-info/general_cleaning" };
      },
      writeAudit: async (entry) => {
        audits.push(entry.action);
      },
    },
  );
  assert.equal(uploadCalls, 1);
  assert.ok(articleUpdateData);
  const updatedRecord = articleUpdateData as Record<string, unknown>;
  assert.equal(updatedRecord.gglArticleId, 91234);
  assert.equal(updatedRecord.status, "uploaded");
  assert.equal(updatedRecord.targetUrl, "https://wesetup.ru/journals-info/general_cleaning");
  assert.match(String(updatedRecord.bodyHtml), /journals-info\/general_cleaning/);
  assert.equal((uploadedSlot as unknown as { article: { gglArticleId: number } }).article.gglArticleId, 91234);
  assert.ok(audits.includes("ggl.article.upload"));

  // 2. Idempotent when gglArticleId is already set
  const idempotentSlot = await mutatePlannedSlot(
    { slotId: "slot_up_1", action: "upload_article", actor: seoActor },
    {
      prismaClient: mockPrisma as never,
      uploadArticle: async () => {
        uploadCalls += 1;
        return { articleId: 99999 };
      },
    },
  );
  assert.equal(uploadCalls, 1, "already-uploaded article must not be re-uploaded");
  assert.equal((idempotentSlot as unknown as { article: { gglArticleId: number } }).article.gglArticleId, 91234);

  // 3. Rejects missing article with 422
  slotState.article = null;
  await assert.rejects(
    () =>
      mutatePlannedSlot(
        { slotId: "slot_up_1", action: "upload_article", actor: seoActor },
        { prismaClient: mockPrisma as never },
      ),
    (err: unknown) => err instanceof GglOrderError && err.status === 422,
  );
});

test("AC3: approvePlannedSlot sends post-order message when messageBody is provided and never fails the order on message error", async () => {
  const baseClaimedSlot = {
    id: "slot_msg_1",
    planId: "plan_ws",
    donorSiteId: 505,
    donorDomain: "donor-msg.ru",
    maxPriceRub: 1200,
    estimatedPriceRub: 900,
    placementFormat: "article" as const,
    targetUrl: "/journals-info/fridge_temperature",
    anchor: "журнал температур",
    briefText: null,
    donorMetrics: { tf: 15, cf: 20, trust: 6, dailyTraffic: 800, siteFit: verifiedSite("donor-msg.ru", "/journals-info/fridge_temperature") },
    campaign: { id: "c_ws", gglCampaignId: 7001, isWesetup: true },
    article: {
      id: "art_msg_1",
      gglArticleId: null,
      title: "Статья о журнале температур",
      announcement: "Анонс статьи",
      bodyHtml: "<p>Текст</p>",
    },
  };

  // 1. Happy path: message sent
  const resSent = await approvePlannedSlot(
    {
      slotId: "slot_msg_1",
      idempotencyKey: "msg-ok-1",
      messageBody: "Здравствуйте! Прошу разместить статью с нашим анкором.",
      actor: adminActor,
    },
    {
      getAccountConfig: async () => ({ allowSeoApproveWithinPlan: false, availableRub: 5000 }),
      claimSlotForSend: async () => baseClaimedSlot,
      fetchLiveDonorPrice: async () => 900,
      ensureTargetAnchorInGgl: async () => {},
      uploadArticleIfNeeded: async () => 88123,
      submitRemoteOrder: async () => ({ status: "accepted", gglReviewId: 77441 }),
      finalizeSlotOrder: async () => "ord_msg_1",
      sendPostOrderMessage: async (msgInput) => {
        assert.equal(msgInput.orderId, "ord_msg_1");
        assert.equal(msgInput.siteId, 505);
        assert.equal(msgInput.gglCampaignId, 7001);
        return { status: "sent", threadId: "thr_msg_1" };
      },
      writeAudit: async () => {},
    },
  );
  assert.equal(resSent.slotStatus, "ordered");
  assert.equal(resSent.orderId, "ord_msg_1");
  assert.equal(resSent.uploadedGglArticleId, 88123);
  assert.deepEqual(resSent.messageResult, { status: "sent", threadId: "thr_msg_1" });

  // 2. Post-order message throws -> order still succeeds!
  const resErr = await approvePlannedSlot(
    {
      slotId: "slot_msg_1",
      idempotencyKey: "msg-err-1",
      messageBody: "Сообщение при сбое ЛС",
      actor: adminActor,
    },
    {
      getAccountConfig: async () => ({ allowSeoApproveWithinPlan: false, availableRub: 5000 }),
      claimSlotForSend: async () => baseClaimedSlot,
      fetchLiveDonorPrice: async () => 900,
      ensureTargetAnchorInGgl: async () => {},
      uploadArticleIfNeeded: async () => 88123,
      submitRemoteOrder: async () => ({ status: "accepted", gglReviewId: 77442 }),
      finalizeSlotOrder: async () => "ord_msg_2",
      sendPostOrderMessage: async () => {
        throw new Error("GGL PM composer crashed");
      },
      writeAudit: async () => {},
    },
  );
  assert.equal(resErr.slotStatus, "ordered");
  assert.equal(resErr.orderId, "ord_msg_2");
  assert.deepEqual(resErr.messageResult, { status: "error", threadId: null });

  const uncertain = await approvePlannedSlot({ slotId: "slot_msg_1", idempotencyKey: "msg-unknown", messageBody: "Не отправлять до подтверждения заказа", actor: adminActor }, {
    getAccountConfig: async () => ({ allowSeoApproveWithinPlan: false, availableRub: 5000 }),
    claimSlotForSend: async () => baseClaimedSlot,
    fetchLiveDonorPrice: async () => 900,
    ensureTargetAnchorInGgl: async () => {},
    uploadArticleIfNeeded: async () => 88123,
    submitRemoteOrder: async () => ({ status: "accepted", gglReviewId: null }),
    finalizeSlotOrder: async (_id, status, meta) => {
      assert.equal(status, "approved_sending"); assert.equal(meta.orderStatus, "sending"); return "ord_unknown";
    },
    sendPostOrderMessage: async () => assert.fail("no message before a confirmed order"),
    writeAudit: async () => {},
  });
  assert.equal(uncertain.slotStatus, "approved_sending");
  assert.equal(uncertain.messageResult, undefined);
});

test("serializePlannedSlot canonicalizes legacy merged siteFit targetUrl in donorMetricsJson and alternativeDonorsJson", () => {
  const legacyTarget = "/zhurnal-generalnyh-uborok";
  const expectedCanonical = "/journals-info/general_cleaning";
  const fit = verifiedSite("donor-legacy.ru", legacyTarget);
  const altFit = verifiedSite("alt-legacy.ru", legacyTarget);
  const serialized = serializePlannedSlot({
    id: "slot_legacy_1",
    planId: "plan_ws",
    scheduledDate: "2026-12-03",
    maxPriceRub: 2500,
    estimatedPriceRub: 1400,
    targetUrl: legacyTarget,
    targetKeyword: "журнал проведения генеральных уборок",
    sourceSnapshotId: null,
    topvisorPosSnapshot: null,
    selectionReason: `Назначено для ${legacyTarget}`,
    donorSiteId: 301,
    donorDomain: "donor-legacy.ru",
    donorMetricsJson: { tf: 30, cf: 40, trust: 9, dailyTraffic: 2000, siteFit: fit },
    placementFormat: "article",
    anchor: "wesetup.ru",
    anchorKind: "url_brand",
    articleId: null,
    briefText: null,
    alternativeDonorsJson: [
      {
        siteId: 302,
        domain: "alt-legacy.ru",
        priceRub: 1500,
        format: "article",
        metrics: { tf: 25, cf: 35, trust: 8, dailyTraffic: 1500, siteFit: altFit },
      },
    ],
    status: "pending_approval",
    approvedByUserId: null,
    approvedByName: null,
    approvedAt: null,
  });

  assert.equal(serialized.targetUrl, expectedCanonical);
  assert.equal(
    (serialized.donorMetricsJson as { siteFit: { targetUrl: string } }).siteFit.targetUrl,
    expectedCanonical,
  );
  assert.equal(
    (serialized.alternativeDonorsJson as Array<{ metrics: { siteFit: { targetUrl: string } } }>)[0]?.metrics.siteFit.targetUrl,
    expectedCanonical,
  );
  assert.equal(isGglSlotReadyForApproval(serialized), true);
});

test("overview refresh retains a verified legacy donor, alternatives and approval totals", async () => {
  const legacyTarget = "/zhurnal-generalnyh-uborok";
  const canonicalTarget = "/journals-info/general_cleaning";
  const article = { id: "article_ws", gglArticleId: 456, title: "WeSetup article", status: "uploaded" };
  const slot = {
    id: "slot_refresh", planId: "plan_ws", scheduledDate: new Date().toISOString().slice(0, 10),
    plan: { id: "plan_ws", name: "WeSetup", kind: "weekly", campaignId: "campaign_ws" },
    maxPriceRub: 2500, estimatedPriceRub: 1400, targetUrl: legacyTarget,
    selectionReason: `Prepared for ${legacyTarget}`, donorSiteId: 301, donorDomain: "rsifund.ru",
    donorMetricsJson: { trust: 9, siteFit: verifiedSite("rsifund.ru", legacyTarget) },
    anchor: "wesetup.ru", articleId: article.id, article,
    alternativeDonorsJson: [{ siteId: 302, domain: "alternative.example", metrics: {
      siteFit: verifiedSite("alternative.example", legacyTarget),
    } }],
    status: "pending_approval", approvedAt: null,
  };
  const noRows = { findMany: async () => [] };
  let authorized = false;
  const route = loadRouteFixture<{ GET: (request: Request) => Promise<Response> }>(
    "src/app/api/root/gogetlinks/overview/route.ts",
    {
      "next/server": { NextResponse: Response },
      "@/lib/auth-helpers": { requireRoot: async () => { authorized = true; } },
      "@/lib/db": { db: {
        gglAccount: { findFirst: async () => null },
        gglCampaign: { ...noRows, count: async () => 0 },
        gglOrder: noRows, gglThread: noRows, gglArticle: noRows, seoCompetitorSnapshot: noRows,
        gglSchedulePlan: { findMany: async () => [{
          id: "plan_ws", isActive: true, budgetRub: 8000, startsAt: new Date("2026-12-01T00:00:00Z"),
        }] },
        gglPlannedSlot: { findMany: async () => {
          assert.equal(authorized, true);
          return [slot, { ...slot, id: "slot_wrong_target", targetUrl: "/zhurnal-haccp" }, {
            ...slot, id: "slot_expired", donorMetricsJson: {
              siteFit: { ...verifiedSite("expired.example", legacyTarget), checkedAt: 0 },
            },
          }];
        } },
      } },
      "@/lib/seo/gogetlinks-sync.server": { decimalToNumber: Number },
      "@/lib/seo/gogetlinks-applications.server": { getCachedWesetupApplicationsCount: async () => 0 },
      "@/lib/seo/gogetlinks-orders.server": { serializePlannedSlot, serializeSchedulePlan },
      "@/lib/seo/gogetlinks-site-fit": { isGglSlotReadyForApproval },
      "@/lib/seo/similarweb-seed": { ensureDefaultSimilarwebSnapshots: async () => {} },
    },
  );
  const response = await route.GET(new Request("https://wesetup.ru/api/root/gogetlinks/overview"));
  assert.equal(response.status, 200);
  const payload = await response.json();
  const refreshed = payload.slots[0];
  assert.equal(refreshed.targetUrl, canonicalTarget);
  assert.equal(refreshed.donorDomain, "rsifund.ru");
  assert.equal(refreshed.donorSiteId, 301);
  assert.equal(refreshed.donorMetricsJson.siteFit.targetUrl, canonicalTarget);
  assert.equal(refreshed.alternativeDonorsJson[0].metrics.siteFit.targetUrl, canonicalTarget);
  assert.deepEqual(refreshed.article, article);
  assert.equal(refreshed.selectionReason, `Prepared for ${canonicalTarget}`);
  assert.equal(isGglSlotReadyForApproval(refreshed), true);
  assert.equal(isGglSlotReadyForApproval(payload.slots[1]), false);
  assert.equal(isGglSlotReadyForApproval(payload.slots[2]), false);
  assert.equal(payload.metrics.counts.pendingApprovalSlots, 1);
  assert.equal(payload.metrics.next7DaysPendingRub, 1400);
  assert.equal(payload.metrics.monthlyPlanBudgetRub, 8000);
  assert.equal(payload.plans[0].startsAt, "2026-12-01T00:00:00.000Z");
  assert.equal(slot.donorMetricsJson.siteFit.targetUrl, legacyTarget, "serialization must not mutate stored evidence");
});
