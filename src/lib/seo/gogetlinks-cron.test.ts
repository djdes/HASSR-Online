import assert from "node:assert/strict";
import test from "node:test";
import { PLATFORM_SECTION_KEYS } from "@/lib/platform-access";
import * as cronRouteModule from "@/app/api/cron/gogetlinks/route";
import {
  notifyDelegatedSeoSpecialists,
  notifyGglWebmasterReplies,
  notifyGglPlacementEvents,
  runGglCronPass,
  setGglCronDefaultDepsForTests,
  wasGglAlertSentRecently,
} from "@/lib/seo/gogetlinks-cron.server";

test("placement Telegram delivery persists per recipient, retries failures, distinguishes acceptance and adopts a sent receipt", async () => {
  let now = new Date("2026-12-04T08:00:00Z");
  let status = "on_check", adminOk = true, seoOk = false, logStatus: string | null = null;
  const claims = new Map<string,{key:string;value:string;updatedAt:Date}>();
  const calls: {chatId:string;kind:string;text:string}[] = [];
  const client = {
    user: {findMany:async()=>[
      {id:"seo",telegramChatId:"seo-chat",isRoot:false,platformSections:["seo"]},
      {id:"duplicate",telegramChatId:"admin-chat",isRoot:false,platformSections:["seo"]},
      {id:"root",telegramChatId:"root-extra",isRoot:true,platformSections:[]},
      {id:"administrator",telegramChatId:"admin-extra",isRoot:false,platformSections:PLATFORM_SECTION_KEYS},
    ]},
    gglOrder: {findMany:async({where}:{where:{campaign:unknown}})=>{
      assert.deepEqual(where.campaign,{isWesetup:true});
      return [{id:"order",gglReviewId:17548775,donorDomain:"donor.example",publishedUrl:"https://donor.example/article",priceRub:1100,status}];
    }},
    platformSetting: {
      findMany:async()=>[...claims.values()].filter(item=>item.value==="pending"),
      findUnique:async({where}:{where:{key:string}})=>claims.get(where.key)??null,
      createMany:async({data:[item]}:{data:{key:string;value:string}[]})=>{
        if(claims.has(item.key))return{count:0}; claims.set(item.key,{...item,updatedAt:now});return{count:1};
      },
      updateMany:async({where}:{where:{key:string;value:string;updatedAt:{lt:Date}}})=>{
        const item=claims.get(where.key);
        if(!item||item.value!==where.value||item.updatedAt>=where.updatedAt.lt)return{count:0};
        item.updatedAt=now;return{count:1};
      },
      update:async({where,data}:{where:{key:string};data:{value:string}})=>{Object.assign(claims.get(where.key)!,data,{updatedAt:now});},
      upsert:async({where}:{where:{key:string}})=>{claims.set(where.key,{key:where.key,value:"sent",updatedAt:now});},
    },
    telegramLog:{findFirst:async()=>logStatus?{status:logStatus,createdAt:now,deliverAfter:null}:null},
  };
  const run=()=>notifyGglPlacementEvents(now,{
    prismaClient:client as never,getAdminChatIds:async()=>["admin-chat","admin-chat"],
    sendTelegram:async(chatId,text,options)=>{
      calls.push({chatId,kind:options!.delivery!.kind!,text});
      assert.match(text,/review=17548775/);assert.match(text,/1 100 ₽/);
      return chatId==="admin-chat"?adminOk:seoOk;
    },
  });
  assert.equal(await run(),1,"a failed SEO recipient does not suppress successful admin delivery");
  assert.equal(await run(),0,"in-flight claim prevents immediate duplicate delivery");
  now=new Date(now.getTime()+11*60000);seoOk=true;
  const concurrent=await Promise.all([run(),run()]);
  assert.equal(concurrent[0]+concurrent[1],1);
  assert.equal(await run(),0,"fresh invocations use persisted claims");
  assert.deepEqual(calls.map(c=>c.chatId),["admin-chat","seo-chat","seo-chat"]);
  assert.match(calls[0].text,/готово к проверке/);
  status="paid";
  assert.equal(await run(),2,"confirmed acceptance is a separate event");
  assert.ok(calls.slice(-2).every(c=>c.kind.endsWith("accepted")&&c.text.includes("Размещение принято")));
  claims.clear();logStatus="sent";
  const before=calls.length;assert.equal(await run(),0);assert.equal(calls.length,before,"existing sent Telegram receipts are adopted after restart");
  assert.ok([...claims.values()].every(c=>c.value==="sent"));
});

test("webmaster replies use Telegram once, including an inbound message already saved by manual sync", async () => {
  const now = new Date("2026-11-19T14:00:00Z");
  const claims = new Map<string, { value: string; updatedAt: Date }>();
  const calls: string[] = [];
  let deliver = false;
  const client = {
    gglMessage: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        assert.equal(where.direction, "inbound");
        assert.equal(where.deliveryStatus, "synced");
        assert.deepEqual(where.thread, { campaign: { isWesetup: true } });
        return [{ id: "msg_1", thread: { donorDomain: "viarum.ru" } }];
      },
    },
    platformSetting: {
      createMany: async ({ data: [{ key, value }] }: { data: { key: string; value: string }[] }) => {
        if (claims.has(key)) return { count: 0 };
        claims.set(key, { value, updatedAt: now });
        return { count: 1 };
      },
      updateMany: async () => ({ count: 0 }),
      deleteMany: async ({ where }: { where: { key: string } }) => { claims.delete(where.key); },
      update: async ({ where, data }: { where: { key: string }; data: { value: string } }) => {
        claims.set(where.key, { value: data.value, updatedAt: now });
      },
    },
    telegramLog: { findFirst: async () => null },
  };
  const notify = async (audience: string, text: string, options?: { email?: boolean; dedupeKey?: string }) => {
    assert.match(text, /viarum\.ru/);
    assert.match(text, /\/root\/seo\/links/);
    assert.equal(options?.email, false);
    assert.equal(options?.dedupeKey, "msg_1");
    calls.push(audience);
    return deliver;
  };
  const run = () => notifyGglWebmasterReplies(now, {
    client: client as never,
    notifyAdmins: (text, options) => notify("admins", text, options),
    notifySeo: (text, options) => notify("seo", text, options),
  });
  assert.equal(await run(), 0);
  assert.equal(claims.size, 0, "failed deliveries remain eligible");
  deliver = true;
  const overlap = await Promise.all([run(), run()]);
  assert.equal(overlap[0] + overlap[1], 1);
  assert.equal(await run(), 0);
  assert.deepEqual(calls, ["admins", "seo", "admins", "seo"]);
});

test("runGglCronPass routes operational alerts to admins + seo specialists, and low-balance alerts ONLY to platform admins", async () => {
  const adminAlerts: string[] = [];
  const seoSpecialistAlerts: string[] = [];
  const callSequence: string[] = [];

  const result = await runGglCronPass({
    hasConfiguredAccount: async () => true,
    syncCabinet: async () => {
      callSequence.push("syncCabinet");
      return {
        syncedAt: "2026-11-05T10:00:00Z",
        balanceRub: 1200,
        availableRub: 1200,
        blockedRub: 0,
        campaignsCount: 1,
        ordersCount: 3,
        newUnreadThreadIds: ["th_1"],
        newOnCheckOrderIds: ["ord_2"],
        newReplacementOrderIds: [],
      };
    },
    recycleRejected: async () => {
      callSequence.push("recycleRejected");
      return { recycledSlotIds: [] };
    },
    notifyNewReplies: async () => {
      callSequence.push("notifyNewReplies");
      return 0;
    },
    materializeSlots: async () => {
      callSequence.push("materializeSlots");
      return { created: 2 };
    },
    prepareSlots: async () => {
      callSequence.push("prepareSlots");
      return { prepared: 1, skipped: 0 };
    },
    getPendingSlotsSummary: async () => ({
      dueTodayCount: 1,
      next7DaysSumRub: 2700,
      dateKey: "2026-11-05",
    }),
    wasAlertSentRecently: async () => false,
    notifyAdmins: async (text) => {
      adminAlerts.push(text);
      return true;
    },
    notifyDelegatedSeoUsers: async (text) => {
      seoSpecialistAlerts.push(text);
      return true;
    },
  });

  assert.deepEqual(callSequence, [
    "syncCabinet",
    "notifyNewReplies",
    "recycleRejected",
    "materializeSlots",
    "prepareSlots",
  ]);
  assert.equal(result.skipped, false);
  assert.equal(result.synced, true);
  assert.equal(result.operationalAlertsSent, 1);
  assert.equal(result.lowBalanceAlertSent, true);
  assert.equal(seoSpecialistAlerts.length, 1, "seo specialist gets operational alert only");
  assert.doesNotMatch(seoSpecialistAlerts[0], /пополните баланс/i);
  assert.equal(
    adminAlerts.length,
    2,
    "platform admins get both operational alert and financial low-balance warning",
  );
  assert.match(adminAlerts[1], /1\s?200[\s\S]*2\s?700/i);
  assert.match(adminAlerts[1], /пополните баланс/i);
});

test("runGglCronPass enforces overlap guard (already_running) and resets flag in finally after failure", async () => {
  let releaseFirstSync!: () => void;
  const firstSyncGate = new Promise<void>((resolve) => {
    releaseFirstSync = resolve;
  });
  let firstEnteredSync!: () => void;
  const enteredPromise = new Promise<void>((resolve) => {
    firstEnteredSync = resolve;
  });

  const firstRunPromise = runGglCronPass({
    hasConfiguredAccount: async () => true,
    syncCabinet: async () => {
      firstEnteredSync();
      await firstSyncGate;
      return {
        syncedAt: "2026-11-05T10:10:00Z",
        balanceRub: 5000,
        availableRub: 5000,
        blockedRub: 0,
        campaignsCount: 1,
        ordersCount: 1,
        newUnreadThreadIds: [],
        newOnCheckOrderIds: [],
        newReplacementOrderIds: [],
      };
    },
    recycleRejected: async () => ({ recycledSlotIds: [], exhaustedSlotIds: [] }),
    materializeSlots: async () => ({ created: 0 }),
    prepareSlots: async () => ({ prepared: 0, skipped: 0 }),
    getPendingSlotsSummary: async () => ({
      dueTodayCount: 0,
      next7DaysSumRub: 0,
      dateKey: "2026-11-05",
    }),
    wasAlertSentRecently: async () => false,
    notifyAdmins: async () => true,
    notifyDelegatedSeoUsers: async () => true,
  });

  await enteredPromise;

  const overlappingResult = await runGglCronPass({
    hasConfiguredAccount: async () => {
      throw new Error("should not reach hasConfiguredAccount while active");
    },
  });

  assert.deepEqual(overlappingResult, {
    skipped: true,
    reason: "already_running",
    operationalAlertsSent: 0,
    lowBalanceAlertSent: false,
  });

  releaseFirstSync();
  const firstResult = await firstRunPromise;
  assert.equal(firstResult.skipped, false);

  await assert.rejects(
    () =>
      runGglCronPass({
        hasConfiguredAccount: async () => true,
        syncCabinet: async () => {
          throw new Error("transient QRATOR timeout");
        },
      }),
    /transient QRATOR timeout/,
  );

  const recoveryResult = await runGglCronPass({
    hasConfiguredAccount: async () => true,
    syncCabinet: async () => ({
      syncedAt: "2026-11-05T10:20:00Z",
      balanceRub: 5000,
      availableRub: 5000,
      blockedRub: 0,
      campaignsCount: 1,
      ordersCount: 1,
      newUnreadThreadIds: [],
      newOnCheckOrderIds: [],
      newReplacementOrderIds: [],
    }),
    recycleRejected: async () => ({ recycledSlotIds: [], exhaustedSlotIds: [] }),
    materializeSlots: async () => ({ created: 0 }),
    prepareSlots: async () => ({ prepared: 0, skipped: 0 }),
    getPendingSlotsSummary: async () => ({
      dueTodayCount: 0,
      next7DaysSumRub: 0,
      dateKey: "2026-11-05",
    }),
    wasAlertSentRecently: async () => false,
    notifyAdmins: async () => true,
    notifyDelegatedSeoUsers: async () => true,
  });

  assert.equal(recoveryResult.skipped, false);
  assert.equal(recoveryResult.synced, true);
});

test("runGglCronPass skips cleanly with reason no_account when no GglAccount is configured", async () => {
  let syncCalled = false;

  const result = await runGglCronPass({
    hasConfiguredAccount: async () => false,
    syncCabinet: async () => {
      syncCalled = true;
      throw new Error("must not sync without account");
    },
  });

  assert.equal(syncCalled, false);
  assert.deepEqual(result, {
    skipped: true,
    reason: "no_account",
    operationalAlertsSent: 0,
    lowBalanceAlertSent: false,
  });
});

test("24h deduplication suppresses repeated due-today and low-balance alerts, while edge-triggered alerts stay fire-and-forget safe", async () => {
  const adminAlerts: string[] = [];
  const seoAlerts: string[] = [];

  const throttledResult = await runGglCronPass({
    hasConfiguredAccount: async () => true,
    syncCabinet: async () => ({
      syncedAt: "2026-11-05T12:00:00Z",
      balanceRub: 900,
      availableRub: 900,
      blockedRub: 0,
      campaignsCount: 1,
      ordersCount: 4,
      newUnreadThreadIds: [],
      newOnCheckOrderIds: [],
      newReplacementOrderIds: [],
    }),
    recycleRejected: async () => ({ recycledSlotIds: [], exhaustedSlotIds: [] }),
    materializeSlots: async () => ({ created: 0 }),
    prepareSlots: async () => ({ prepared: 0, skipped: 0 }),
    getPendingSlotsSummary: async () => ({
      dueTodayCount: 2,
      next7DaysSumRub: 3000,
      dateKey: "2026-11-05",
    }),
    wasAlertSentRecently: async () => true,
    notifyAdmins: async (text) => {
      adminAlerts.push(text);
      return true;
    },
    notifyDelegatedSeoUsers: async (text) => {
      seoAlerts.push(text);
      return true;
    },
  });

  assert.equal(throttledResult.skipped, false);
  assert.equal(throttledResult.operationalAlertsSent, 0);
  assert.equal(throttledResult.lowBalanceAlertSent, false);
  assert.equal(adminAlerts.length, 0);
  assert.equal(seoAlerts.length, 0);

  // Even if notifyAdmins / notifyDelegatedSeoUsers throw on an edge-triggered replacement/recycle alert,
  // runGglCronPass catches notification failures and still completes cleanly.
  const resilientResult = await runGglCronPass({
    hasConfiguredAccount: async () => true,
    syncCabinet: async () => ({
      syncedAt: "2026-11-05T12:10:00Z",
      balanceRub: 900,
      availableRub: 900,
      blockedRub: 0,
      campaignsCount: 1,
      ordersCount: 4,
      newUnreadThreadIds: [],
      newOnCheckOrderIds: [],
      newReplacementOrderIds: ["ord_rep_1"],
    }),
    recycleRejected: async () => ({
      recycledSlotIds: ["slot_rec_1"],
      exhaustedSlotIds: ["slot_exh_1"],
    }),
    materializeSlots: async () => ({ created: 1 }),
    prepareSlots: async () => ({ prepared: 1, skipped: 0 }),
    getPendingSlotsSummary: async () => ({
      dueTodayCount: 2,
      next7DaysSumRub: 3000,
      dateKey: "2026-11-05",
    }),
    wasAlertSentRecently: async (kind) => kind === "ggl-due-slots",
    notifyAdmins: async () => {
      throw new Error("SMTP connection refused");
    },
    notifyDelegatedSeoUsers: async () => {
      throw new Error("Telegram 502 Bad Gateway");
    },
  });

  assert.equal(resilientResult.skipped, false);
  assert.equal(resilientResult.synced, true);
  assert.equal(resilientResult.operationalAlertsSent, 0);
  assert.equal(resilientResult.lowBalanceAlertSent, false);

  // Verify default TelegramLog 24h query shape
  let capturedWhere: unknown = null;
  const fixedNow = new Date("2026-11-05T15:00:00.000Z");
  const recentlySent = await wasGglAlertSentRecently("ggl-low-balance", "low-balance", fixedNow, {
    telegramLog: {
      findFirst: (async (args: { where?: unknown }) => {
        capturedWhere = args.where ?? null;
        return { id: "tg_log_1" };
      }) as unknown as typeof import("@/lib/db").db.telegramLog.findFirst,
    },
  });

  assert.equal(recentlySent, true);
  assert.ok(capturedWhere);
  const whereRecord = capturedWhere as {
    kind: { in: string[] };
    dedupeKey: string;
    status: { in: string[] };
    createdAt: { gte: Date };
  };
  assert.equal(whereRecord.dedupeKey, "low-balance");
  assert.ok(whereRecord.kind.in.includes("admin:ggl-low-balance"));
  assert.ok(whereRecord.status.in.includes("sent"));
  assert.ok(!whereRecord.status.in.includes("failed"));
  assert.equal(
    whereRecord.createdAt.gte.toISOString(),
    new Date(fixedNow.getTime() - 24 * 60 * 60 * 1000).toISOString(),
  );
});

test("notifyDelegatedSeoSpecialists excludes isRoot and full-section platform admins so admins never get duplicate messages", async () => {
  let capturedUserWhere: unknown = null;
  const telegramSends: Array<{ chatId: string; userId: string | null | undefined }> = [];
  const emailSends: string[] = [];

  const delivered = await notifyDelegatedSeoSpecialists(
    "<b>GoGetLinks · Новые события</b>\nПроверка фильтрации адресатов",
    { kind: "ggl-operational", dedupeKey: "ops:test" },
    {
      prismaClient: {
        user: {
          findMany: (async (args?: { where?: unknown }) => {
            capturedUserWhere = args?.where ?? null;
            return [
              // 1. Superadmin (should be excluded even if DB returned it)
              {
                id: "u_root",
                email: "owner@wesetup.ru",
                contactEmail: null,
                telegramChatId: "1001",
                isRoot: true,
                platformSections: ["seo"],
              },
              // 2. Full-section platform admin preset (already notified by notifyPlatformAdmin!)
              {
                id: "u_full_admin",
                email: "admin@wesetup.ru",
                contactEmail: null,
                telegramChatId: "1002",
                isRoot: false,
                platformSections: [...PLATFORM_SECTION_KEYS],
              },
              // 3. Delegated SEO user sharing env admin Telegram chat (chat skipped, distinct email sent)
              {
                id: "u_seo_shared_chat",
                email: "seo-lead@wesetup.ru",
                contactEmail: null,
                telegramChatId: "9999",
                isRoot: false,
                platformSections: ["seo", "content"],
              },
              // 4. Delegated SEO specialist with own Telegram & synthetic .local login + real contactEmail
              {
                id: "u_seo_specialist",
                email: "staff-seo@org.local",
                contactEmail: "specialist@wesetup.ru",
                telegramChatId: "2001",
                isRoot: false,
                platformSections: ["seo"],
              },
            ];
          }) as unknown as typeof import("@/lib/db").db.user.findMany,
        },
      },
      getAdminChatIds: async () => ["1001", "1002", "9999"],
      getAdminEmails: async () => ["owner@wesetup.ru", "admin@wesetup.ru"],
      sendTelegram: async (chatId, _body, opts) => {
        telegramSends.push({ chatId, userId: opts?.userId });
        return true;
      },
      sendEmail: async (to) => {
        emailSends.push(to);
        return true;
      },
    },
  );

  assert.equal(delivered, true);
  assert.deepEqual(capturedUserWhere, {
    isActive: true,
    archivedAt: null,
    isRoot: false,
    platformSections: { has: "seo" },
  });
  assert.deepEqual(telegramSends, [{ chatId: "2001", userId: "u_seo_specialist" }]);
  assert.deepEqual(emailSends, ["seo-lead@wesetup.ru", "specialist@wesetup.ru"]);
});

test("/api/cron/gogetlinks GET and POST enforce checkCronSecret (401) and return 200 JSON when authorized", async () => {
  const allowedRouteExports = new Set(["runtime", "dynamic", "maxDuration", "GET", "POST"]);
  for (const key of Object.keys(cronRouteModule)) {
    assert.ok(allowedRouteExports.has(key), `unexpected export "${key}" in cron route.ts`);
  }

  const prevSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "ggl-cron-test-secret-42";
  setGglCronDefaultDepsForTests({
    hasConfiguredAccount: async () => false,
  });

  try {
    const unauthGet = await cronRouteModule.GET(
      new Request("http://127.0.0.1:3002/api/cron/gogetlinks"),
    );
    assert.equal(unauthGet.status, 401);

    const unauthPost = await cronRouteModule.POST(
      new Request("http://127.0.0.1:3002/api/cron/gogetlinks", {
        method: "POST",
        headers: { authorization: "Bearer wrong-token" },
      }),
    );
    assert.equal(unauthPost.status, 401);

    const authGet = await cronRouteModule.GET(
      new Request("http://127.0.0.1:3002/api/cron/gogetlinks?secret=ggl-cron-test-secret-42"),
    );
    assert.equal(authGet.status, 200);
    const getBody = (await authGet.json()) as Record<string, unknown>;
    assert.equal(getBody.ok, true);
    assert.equal(getBody.skipped, true);
    assert.equal(getBody.reason, "no_account");

    const authPost = await cronRouteModule.POST(
      new Request("http://127.0.0.1:3002/api/cron/gogetlinks", {
        method: "POST",
        headers: { authorization: "Bearer ggl-cron-test-secret-42" },
      }),
    );
    assert.equal(authPost.status, 200);
    const postBody = (await authPost.json()) as Record<string, unknown>;
    assert.equal(postBody.ok, true);
    assert.equal(postBody.skipped, true);
    assert.equal(postBody.reason, "no_account");
  } finally {
    setGglCronDefaultDepsForTests(null);
    if (prevSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = prevSecret;
    }
  }
});

test("runGglCronPass reopens a campaign GoGetLinks closed for inactivity and tells admins once per day", async () => {
  const alerts: Array<{ text: string; kind?: string }> = [];
  const sent = new Set<string>();
  const run = (state: "open" | "reopened" | "failed") => runGglCronPass({
    hasConfiguredAccount: async () => true,
    syncCabinet: async () => ({ syncedAt: "2026-12-07T10:00:00Z", balanceRub: 9000, availableRub: 9000, blockedRub: 0, campaignsCount: 1, ordersCount: 0, newUnreadThreadIds: [], newOnCheckOrderIds: [], newReplacementOrderIds: [] }),
    reopenCampaign: async () => state,
    recycleRejected: async () => ({ recycledSlotIds: [] }),
    materializeSlots: async () => ({ created: 0 }),
    prepareSlots: async () => ({ prepared: 0, skipped: 0 }),
    getPendingSlotsSummary: async () => ({ dueTodayCount: 0, next7DaysSumRub: 0, dateKey: "2026-12-07" }),
    wasAlertSentRecently: async (kind, key) => sent.has(`${kind}:${key}`),
    notifyAdmins: async (text, opts) => { alerts.push({ text, kind: opts?.kind }); sent.add(`${opts?.kind}:${opts?.dedupeKey}`); return true; },
    notifyDelegatedSeoUsers: async () => true,
    now: new Date("2026-12-07T10:00:00Z"),
  });
  await run("open");
  assert.equal(alerts.length, 0);
  await run("reopened");
  await run("reopened");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, "ggl-campaign-closed");
  assert.match(alerts[0].text, /открыли её автоматически/);
  await run("failed");
  assert.match(alerts[1].text, /Открыть кампанию/);
});

test("runGglCronPass skips switched-off steps, stops everything on pause and records step runs", async () => {
  const base = (calls: string[]) => ({
    now: new Date("2026-12-18T12:00:00Z"),
    hasConfiguredAccount: async () => true,
    syncCabinet: async () => {
      calls.push("sync");
      return {
        syncedAt: "2026-12-18T12:00:00Z", balanceRub: 9000, availableRub: 9000, blockedRub: 0,
        campaignsCount: 1, ordersCount: 0, newUnreadThreadIds: [], newOnCheckOrderIds: [], newReplacementOrderIds: [],
      };
    },
    recycleRejected: async () => { calls.push("recycle"); return { recycledSlotIds: [] }; },
    materializeSlots: async () => { calls.push("materialize"); return { created: 0 }; },
    prepareSlots: async () => { calls.push("prepare"); return { prepared: 2, skipped: 0 }; },
    runAutopilot: async () => { calls.push("autopilot"); return { scheduled: 1, bought: 0, skipped: 0 }; },
    autoInspectPlacements: async () => { calls.push("inspect"); return 0; },
    getPendingSlotsSummary: async () => ({ dueTodayCount: 0, next7DaysSumRub: 0, dateKey: "2026-12-18" }),
    wasAlertSentRecently: async () => false,
    notifyAdmins: async () => true,
    notifyDelegatedSeoUsers: async () => true,
  });

  const offCalls: string[] = [];
  let recorded: Record<string, { ok: boolean; note?: string | null }> = {};
  await runGglCronPass({
    ...base(offCalls),
    readAutomation: async () => ({ paused: false, off: ["prepare", "inspect"], updatedAt: null, updatedByName: null }),
    recordAutomationRuns: async (_now, steps) => { recorded = steps; },
  });
  assert.deepEqual(offCalls, ["sync", "recycle", "autopilot"]);
  assert.equal(recorded.autopilot?.ok, true);
  assert.match(recorded.autopilot?.note ?? "", /запланировано: 1/);
  assert.equal(recorded.prepare, undefined);

  const pausedCalls: string[] = [];
  await runGglCronPass({
    ...base(pausedCalls),
    readAutomation: async () => ({ paused: true, off: [], updatedAt: null, updatedByName: null }),
    recordAutomationRuns: async () => {},
  });
  assert.deepEqual(pausedCalls, ["sync"], "pause leaves only the read-only cabinet sync");

  const brokenCalls: string[] = [];
  await runGglCronPass({
    ...base(brokenCalls),
    readAutomation: async () => { throw new Error("db down"); },
    recordAutomationRuns: async () => {},
  });
  assert.deepEqual(brokenCalls, ["sync"], "unreadable switches fail closed");
});
