import crypto from "node:crypto";
import { formatAdminAlert } from "@/lib/admin-alert-format";
import { db } from "@/lib/db";
import { renderEmailLayout, sendRawEmail } from "@/lib/email";
import { escapeHtml } from "@/lib/html-escape";
import { isPlatformAdministrator } from "@/lib/platform-access";
import {
  getPlatformAdminEmails,
  getPlatformAdminRecipientChatIds,
  notifyPlatformAdmin,
} from "@/lib/platform-admin";
import { adminNotificationEmail, mergeAdminEmails } from "@/lib/platform-admin-mail";
import {
  materializePlanSlots,
  prepareUpcomingPlannedSlots,
  recycleRejectedSlotOrders,
} from "@/lib/seo/gogetlinks-orders.server";
import { isGglSlotReadyForApproval } from "@/lib/seo/gogetlinks-site-fit";
import { reopenClosedGglCampaign } from "@/lib/seo/gogetlinks-client.server";
import { runGglAutopilot } from "@/lib/seo/gogetlinks-autopilot.server";
import { type GglSyncSummary, syncGglCabinet } from "@/lib/seo/gogetlinks-sync.server";
import {
  autoInspectGglPlacements,
  recheckLiveGglLinks,
  remindOverdueGglWebmasters,
} from "@/lib/seo/gogetlinks-watch.server";
import { sendTelegramMessage } from "@/lib/telegram";

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const REPLY_CLAIM_LEASE_MS = 10 * 60 * 1000;
const REPLY_ALERT_KIND = "ggl-webmaster-reply";
const DELIVERED_LOG_STATUSES = ["queued", "sent", "rate_limited", "deferred"];

let activeCronRun = false;
let defaultDepsOverride: GglCronDeps | null = null;

export interface PendingSlotsSummary {
  dueTodayCount: number;
  next7DaysSumRub: number;
  dateKey: string;
}

export interface GglCronAlertOptions {
  kind?: string;
  dedupeKey?: string;
  email?: boolean;
}

export interface GglCronDeps {
  now?: Date;
  hasConfiguredAccount?: () => Promise<boolean>;
  syncCabinet?: () => Promise<GglSyncSummary>;
  recycleRejected?: () => Promise<{
    recycledSlotIds: string[];
    exhaustedSlotIds?: string[];
  }>;
  materializeSlots?: (now: Date) => Promise<{ created: number }>;
  prepareSlots?: (now: Date) => Promise<{ prepared: number; skipped: number }>;
  getPendingSlotsSummary?: (now: Date) => Promise<PendingSlotsSummary>;
  wasAlertSentRecently?: (kind: string, dedupeKey: string, now: Date) => Promise<boolean>;
  notifyAdmins?: (text: string, opts?: GglCronAlertOptions) => Promise<boolean>;
  notifyDelegatedSeoUsers?: (text: string, opts?: GglCronAlertOptions) => Promise<boolean>;
  notifyNewReplies?: (now: Date) => Promise<number>;
  notifyPlacements?: (now: Date) => Promise<number>;
  /** Reopens the WeSetup campaign if GoGetLinks closed it for inactivity. */
  reopenCampaign?: () => Promise<"open" | "reopened" | "failed">;
  /** Autopilot purchases within the owner's limits (off unless enabled in the planner). */
  runAutopilot?: (now: Date) => Promise<unknown>;
  /** Placement watch steps; each returns the number of admin alerts it sent. */
  autoInspectPlacements?: (now: Date) => Promise<number>;
  recheckLiveLinks?: (now: Date) => Promise<number>;
  remindWebmasters?: (now: Date) => Promise<number>;
}

export interface GglCronResult {
  skipped: boolean;
  reason?: string;
  synced?: boolean;
  preparedSlots?: number;
  unpreparedSlots?: number;
  operationalAlertsSent: number;
  lowBalanceAlertSent: boolean;
}

export function setGglCronDefaultDepsForTests(deps: GglCronDeps | null): void {
  defaultDepsOverride = deps;
}

function formatRub(amount: number): string {
  const rounded = Math.round(Number.isFinite(amount) ? amount : 0);
  return rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

function toUtcMidnightMs(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function formatUtcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function resolveLinksAdminUrl(): string {
  const base = (process.env.NEXTAUTH_URL ?? "https://wesetup.ru").trim().replace(/\/+$/, "");
  return `${base}/root/seo/links`;
}

/**
 * Checks `TelegramLog` over a rolling 24-hour window so recurring GoGetLinks alerts
 * (low wallet balance and due-today `pending_approval` slots) do not spam every 10 minutes.
 * Matches bare `kind`, `admin:<kind>`, and `seo:<kind>`. Failed deliveries are not treated
 * as sent so the next cron tick can retry.
 */
export async function wasGglAlertSentRecently(
  kind: string,
  dedupeKey: string,
  now: Date = new Date(),
  prismaClient: { telegramLog: Pick<typeof db.telegramLog, "findFirst"> } = db,
): Promise<boolean> {
  const recent = await prismaClient.telegramLog.findFirst({
    where: {
      kind: { in: [kind, `admin:${kind}`, `seo:${kind}`] },
      dedupeKey,
      status: { in: DELIVERED_LOG_STATUSES },
      createdAt: { gte: new Date(now.getTime() - TWENTY_FOUR_HOURS_MS) },
    },
    select: { id: true },
  });
  return Boolean(recent);
}

export async function notifyGglWebmasterReplies(
  now: Date,
  deps: {
    client?: Pick<typeof db, "gglMessage" | "platformSetting" | "telegramLog">;
    notifyAdmins?: GglCronDeps["notifyAdmins"];
    notifySeo?: GglCronDeps["notifyDelegatedSeoUsers"];
  } = {},
): Promise<number> {
  const client = deps.client ?? db;
  const notifyAdmins = deps.notifyAdmins ?? notifyPlatformAdmin;
  const notifySeo = deps.notifySeo ?? notifyDelegatedSeoSpecialists;
  const from = new Date(now.getTime() - TWENTY_FOUR_HOURS_MS);
  const messages = await client.gglMessage.findMany({
    where: {
      direction: "inbound", deliveryStatus: "synced", gglMessageId: { not: null },
      sentAt: { gte: from }, createdAt: { gte: from },
      thread: { campaign: { isWesetup: true } },
    },
    select: { id: true, thread: { select: { donorDomain: true } } },
    orderBy: { createdAt: "asc" },
  });
  let notified = 0;
  for (const message of messages) {
    const key = `ggl:reply-alert:${message.id}`;
    const created = await client.platformSetting.createMany({
      data: [{ key, value: "pending" }],
      skipDuplicates: true,
    });
    if (!created.count) {
      const reclaimed = await client.platformSetting.updateMany({
        where: { key, value: "pending", updatedAt: { lt: new Date(now.getTime() - REPLY_CLAIM_LEASE_MS) } },
        data: { value: "pending", updatedAt: now },
      });
      if (!reclaimed.count) continue;
    }
    const recorded = () => wasGglAlertSentRecently(REPLY_ALERT_KIND, message.id, new Date(), client);
    if (!await recorded()) {
      const domain = message.thread.donorDomain;
      const text = formatAdminAlert({
        icon: "💬",
        title: "Новый ответ вебмастера",
        subtitle: "GoGetLinks",
        fields: [domain ? ["🌐", "Площадка", escapeHtml(domain)] : null],
        action: { label: "Открыть чаты", url: resolveLinksAdminUrl() },
      });
      const options = { kind: REPLY_ALERT_KIND, dedupeKey: message.id, email: false };
      const results = await Promise.allSettled([notifyAdmins(text, options), notifySeo(text, options)]);
      if (!results.some(result => result.status === "fulfilled" && result.value) && !await recorded()) {
        await client.platformSetting.deleteMany({ where: { key, value: "pending" } });
        continue;
      }
      notified += 1;
    }
    await client.platformSetting.update({ where: { key }, data: { value: "sent" } });
  }
  return notified;
}

/** Durable per-review/per-recipient delivery; a sync consuming a delta cannot lose the alert. */
export async function notifyGglPlacementEvents(now: Date = new Date(), deps: {
  prismaClient?: Pick<typeof db,"gglOrder" | "user" | "platformSetting" | "telegramLog">;
  getAdminChatIds?: () => Promise<string[]>;
  sendTelegram?: typeof sendTelegramMessage;
} = {}): Promise<number> {
  const client = deps.prismaClient ?? db;
  const adminIds = [...new Set((await (deps.getAdminChatIds ?? getPlatformAdminRecipientChatIds)()).map(id=>id.trim()).filter(Boolean))];
  const users = await client.user.findMany({ where: { isActive: true, archivedAt: null, platformSections: { has: "seo" } }, select: { id: true, telegramChatId: true, isRoot: true, platformSections: true } });
  const targets = adminIds.map(chatId=>({ chatId, userId: null as string | null, prefix: "admin" }));
  const seen = new Set(adminIds);
  for (const user of users) {
    const chatId = user.telegramChatId?.trim();
    if (!chatId || seen.has(chatId) || user.isRoot || isPlatformAdministrator(user)) continue;
    seen.add(chatId); targets.push({ chatId, userId: user.id, prefix: "seo" });
  }
  if (!targets.length) return 0;
  const pending = await client.platformSetting.findMany({ where: { key: { startsWith: "ggl:placement-alert:" }, value: "pending" }, select: { key: true } });
  const pendingPaidIds = pending.flatMap(item=>{const match=/^ggl:placement-alert:(\d+):paid:/.exec(item.key);return match?[Number(match[1])]:[];});
  const orders = await client.gglOrder.findMany({ where: { campaign: { isWesetup: true }, gglReviewId: { not: null }, OR: [{ status: "on_check" },{ status: "paid", paidAt: { gte: new Date(now.getTime()-TWENTY_FOUR_HOURS_MS) } },{ status: "paid", gglReviewId: { in: pendingPaidIds } }] }, select: { id: true, gglReviewId: true, donorDomain: true, publishedUrl: true, priceRub: true, status: true } });
  let delivered = 0;
  for (const order of orders) for (const target of targets) {
    const kind = `${target.prefix}:ggl-placement-${order.status === "paid" ? "accepted" : "ready"}`;
    const dedupeKey = `review:${order.gglReviewId}:${order.status}`;
    const claimKey = `ggl:placement-alert:${order.gglReviewId}:${order.status}:${crypto.createHash("sha256").update(target.chatId).digest("hex").slice(0,20)}`;
    const saved = await client.platformSetting.findUnique({ where: { key: claimKey } });
    if (saved?.value === "sent") continue;
    const log = await client.telegramLog.findFirst({ where: { chatId: target.chatId, kind, dedupeKey }, orderBy: { createdAt: "desc" }, select: { status: true, createdAt: true, deliverAfter: true } });
    if (log?.status === "sent") {
      await client.platformSetting.upsert({ where: { key: claimKey }, create: { key: claimKey, value: "sent" }, update: { value: "sent" } }); continue;
    }
    if (log && ["queued","deferred","rate_limited"].includes(log.status) && now.getTime() < (log.deliverAfter?.getTime() ?? log.createdAt.getTime())+REPLY_CLAIM_LEASE_MS) continue;
    const claim = saved ? await client.platformSetting.updateMany({ where: { key: claimKey, value: "pending", updatedAt: { lt: new Date(now.getTime()-REPLY_CLAIM_LEASE_MS) } }, data: { value: "pending", updatedAt: now } }) : await client.platformSetting.createMany({ data: [{ key: claimKey, value: "pending" }], skipDuplicates: true });
    if (!claim.count) continue;
    const paid = order.status === "paid";
    const text = formatAdminAlert({
      icon: paid ? "✅" : "🔍",
      title: paid ? "Размещение принято" : "Размещение готово к проверке",
      subtitle: `GoGetLinks · обзор #${order.gglReviewId}`,
      fields: [
        ["🌐", "Площадка", escapeHtml(order.donorDomain)],
        ["💰", "Цена", `${formatRub(Number(order.priceRub))} ₽`],
        order.publishedUrl ? ["📄", "Публикация", `<a href="${escapeHtml(order.publishedUrl)}">открыть статью</a>`] : null,
      ],
      note: paid ? "Приёмка подтверждена в GoGetLinks." : "Вебмастер передал размещение. Проверьте ссылку и текст перед приёмкой.",
      action: { label: paid ? "Открыть закупку" : "Открыть проверку размещения", url: `${resolveLinksAdminUrl()}?review=${order.gglReviewId}` },
    });
    try {
      const ok = await (deps.sendTelegram ?? sendTelegramMessage)(target.chatId,text,{ userId: target.userId, delivery: { kind, dedupeKey } });
      if (ok) { await client.platformSetting.update({ where: { key: claimKey }, data: { value: "sent" } }); delivered++; }
    } catch (error) { console.error("[ggl-placement-alert] delivery failed:",error instanceof Error ? error.message : "unknown"); }
  }
  return delivered;
}

/**
 * Sends an operational SEO alert to active, non-archived users who have `"seo"` in
 * `platformSections`, strictly excluding platform superadmins (`isRoot === true`),
 * full-section `"admin"` preset users (`isPlatformAdministrator`), and any Telegram chat
 * or email already covered by `notifyPlatformAdmin` so nobody gets double-notified.
 */
export async function notifyDelegatedSeoSpecialists(
  text: string,
  opts?: GglCronAlertOptions,
  deps?: {
    prismaClient?: { user: Pick<typeof db.user, "findMany"> };
    getAdminChatIds?: () => Promise<string[]>;
    getAdminEmails?: () => Promise<string[]>;
    sendTelegram?: (
      chatId: string,
      body: string,
      sendOpts?: { userId?: string | null; delivery?: { kind?: string; dedupeKey?: string } },
    ) => Promise<boolean>;
    sendEmail?: (to: string, subject: string, html: string) => Promise<boolean>;
  },
): Promise<boolean> {
  const client = deps?.prismaClient ?? db;
  const getAdminChatIds = deps?.getAdminChatIds ?? getPlatformAdminRecipientChatIds;
  const getAdminEmails = deps?.getAdminEmails ?? getPlatformAdminEmails;
  const sendTelegram =
    deps?.sendTelegram ??
    ((chatId, body, sendOpts) =>
      sendTelegramMessage(chatId, body, {
        userId: sendOpts?.userId ?? null,
        delivery: sendOpts?.delivery,
      }));
  const sendEmail = deps?.sendEmail ?? ((to, subject, html) => sendRawEmail(to, subject, html));

  const rows = await client.user.findMany({
    where: {
      isActive: true,
      archivedAt: null,
      isRoot: false,
      platformSections: { has: "seo" },
    },
    select: {
      id: true,
      email: true,
      contactEmail: true,
      telegramChatId: true,
      isRoot: true,
      platformSections: true,
    },
    orderBy: { createdAt: "asc" },
  });

  const delegatedUsers = rows.filter(
    (row) =>
      !row.isRoot &&
      row.platformSections.includes("seo") &&
      !isPlatformAdministrator(row),
  );

  if (delegatedUsers.length === 0) {
    return false;
  }

  const [adminChatIds, adminEmails] = await Promise.all([
    getAdminChatIds().catch(() => [] as string[]),
    getAdminEmails().catch(() => [] as string[]),
  ]);

  const adminChatSet = new Set(adminChatIds.map((id) => id.trim()).filter(Boolean));
  const seenChatIds = new Set<string>();
  const telegramTargets: Array<{ userId: string; chatId: string }> = [];

  for (const user of delegatedUsers) {
    const chatId = user.telegramChatId?.trim();
    if (!chatId || adminChatSet.has(chatId) || seenChatIds.has(chatId)) continue;
    seenChatIds.add(chatId);
    telegramTargets.push({ userId: user.id, chatId });
  }

  const seoKind = opts?.kind ? `seo:${opts.kind}` : "seo";
  const telegramResultsPromise = Promise.all(
    telegramTargets.map(async (target) => {
      try {
        return await sendTelegram(target.chatId, text, {
          userId: target.userId,
          delivery: { kind: seoKind, dedupeKey: opts?.dedupeKey },
        });
      } catch (error) {
        console.error("[gogetlinks-cron] delegated SEO telegram send failed:", error);
        return false;
      }
    }),
  );

  let emailResultsPromise: Promise<boolean[]> = Promise.resolve([]);
  if (opts?.email !== false) {
    const adminEmailSet = new Set(adminEmails.map((e) => e.trim().toLowerCase()).filter(Boolean));
    const seoEmails = mergeAdminEmails([
      delegatedUsers.map((u) => u.contactEmail?.trim() || u.email),
    ]).filter((email) => !adminEmailSet.has(email.toLowerCase()));

    if (seoEmails.length > 0) {
      const mail = adminNotificationEmail(text);
      const html = renderEmailLayout(
        escapeHtml(mail.title),
        mail.bodyHtml
          ? `<div style="color:#3f3f46;font-size:14px;line-height:1.6">${mail.bodyHtml}</div>`
          : "",
        null,
        {
          preheader: mail.title,
          footerHtml: `<p style="margin:6px 0 0;font-size:12px;color:#a1a1aa;text-align:center">Операционное уведомление SEO-раздела платформы WeSetup.</p>`,
        },
      );
      emailResultsPromise = Promise.all(
        seoEmails.map(async (to) => {
          try {
            return await sendEmail(to, mail.subject, html);
          } catch (error) {
            console.error("[gogetlinks-cron] delegated SEO email send failed:", error);
            return false;
          }
        }),
      );
    }
  }

  const [telegramResults, emailResults] = await Promise.all([
    telegramResultsPromise,
    emailResultsPromise,
  ]);

  return telegramResults.some(Boolean) || emailResults.some(Boolean);
}

async function defaultHasConfiguredAccount(): Promise<boolean> {
  const account = await db.gglAccount.findFirst({
    orderBy: { createdAt: "asc" },
    select: { id: true, email: true, passwordEnc: true },
  });
  return Boolean(account && account.email.trim() && account.passwordEnc.trim());
}

async function defaultGetPendingSlotsSummary(now: Date): Promise<PendingSlotsSummary> {
  const todayMs = toUtcMidnightMs(now);
  const dateKey = formatUtcDateKey(todayMs);
  const next7EndKey = formatUtcDateKey(todayMs + 7 * 86_400_000);

  const slots = await db.gglPlannedSlot.findMany({
    where: {
      status: "pending_approval",
      scheduledDate: { lte: next7EndKey },
      plan: {
        isActive: true,
        campaign: { isWesetup: true },
      },
    },
    select: {
      status: true,
      donorSiteId: true,
      targetUrl: true,
      anchor: true,
      donorMetricsJson: true,
      scheduledDate: true,
      estimatedPriceRub: true,
      maxPriceRub: true,
    },
  });

  let dueTodayCount = 0;
  let next7DaysSumRub = 0;
  for (const slot of slots) {
    if (!isGglSlotReadyForApproval(slot)) continue;
    if (slot.scheduledDate <= dateKey) {
      dueTodayCount += 1;
    }
    next7DaysSumRub += slot.estimatedPriceRub ?? slot.maxPriceRub;
  }

  return { dueTodayCount, next7DaysSumRub, dateKey };
}

function buildOperationalAlertMessage(args: {
  onCheckCount: number;
  replacementCount: number;
  recycledCount: number;
  exhaustedCount: number;
  dueTodayCount: number;
}): string {
  return formatAdminAlert({
    icon: "🔗",
    title: "Новые задачи по ссылкам wesetup.ru",
    subtitle: "GoGetLinks",
    fields: [
      args.onCheckCount > 0 && ["🔍", "Размещений на проверке", String(args.onCheckCount)],
      args.replacementCount > 0 && ["♻️", "Заявок «На замену»", String(args.replacementCount)],
      args.recycledCount > 0 && ["↪️", "Слотов переведено на резервного донора", String(args.recycledCount)],
      args.exhaustedCount > 0 && ["🚫", "Слотов без резервных доноров (бюджет освобождён)", String(args.exhaustedCount)],
      args.dueTodayCount > 0 && ["📅", "Слотов к подтверждению сегодня", String(args.dueTodayCount)],
    ],
    action: { label: "Открыть закупку ссылок", url: resolveLinksAdminUrl() },
  });
}

function buildLowBalanceAlertMessage(availableRub: number, next7DaysSumRub: number): string {
  const deficitRub = Math.max(0, Math.round(next7DaysSumRub - availableRub));
  return formatAdminAlert({
    icon: "🪫",
    title: "Пополните баланс GoGetLinks",
    subtitle: "Не хватит на подготовленные слоты ближайших 7 дней",
    fields: [
      ["💰", "Доступно", `${formatRub(availableRub)} ₽`],
      ["📅", "Нужно на 7 дней", `${formatRub(next7DaysSumRub)} ₽`],
      ["❗", "Не хватает", `${formatRub(deficitRub)} ₽`],
    ],
    note: "Пополните баланс в кабинете GoGetLinks и проверьте план.",
    action: { label: "Открыть закупку ссылок", url: resolveLinksAdminUrl() },
  });
}

/**
 * Executes a single 10-minute GoGetLinks background pass:
 *   1. Overlap guard (`already_running`) + account presence check (`no_account`).
 *   2. Sequential `syncGglCabinet()` -> `recycleRejectedSlotOrders()` ->
 *      `materializePlanSlots()` -> `prepareUpcomingPlannedSlots()`.
 *      SAFETY INVARIANT: Never approves slots or spends money.
 *   3. Tiered fire-and-forget notifications with 24h `TelegramLog` deduplication:
 *      - Operational alerts -> `notifyPlatformAdmin` + delegated `"seo"` users.
 *      - Financial low-balance alert -> `notifyPlatformAdmin` ONLY.
 */
async function reopenWesetupCampaignIfClosed(): Promise<"open" | "reopened" | "failed"> {
  const campaign = await db.gglCampaign.findFirst({ where: { isWesetup: true }, select: { id: true, gglCampaignId: true, state: true } });
  if (!campaign?.gglCampaignId || campaign.state !== "closed") return "open";
  const result = await reopenClosedGglCampaign(campaign.gglCampaignId);
  if (result !== "failed") await db.gglCampaign.update({ where: { id: campaign.id }, data: { state: "active" } });
  return result;
}

export async function runGglCronPass(deps?: GglCronDeps): Promise<GglCronResult> {
  if (activeCronRun) {
    return {
      skipped: true,
      reason: "already_running",
      operationalAlertsSent: 0,
      lowBalanceAlertSent: false,
    };
  }

  activeCronRun = true;
  try {
    const resolved = deps ?? defaultDepsOverride ?? undefined;
    const now = resolved?.now ?? new Date();

    const hasConfiguredAccount = resolved?.hasConfiguredAccount ?? defaultHasConfiguredAccount;
    if (!(await hasConfiguredAccount())) {
      return {
        skipped: true,
        reason: "no_account",
        operationalAlertsSent: 0,
        lowBalanceAlertSent: false,
      };
    }

    const syncCabinet = resolved?.syncCabinet ?? (() => syncGglCabinet({ now }));
    const recycleRejected = resolved?.recycleRejected ?? (() => recycleRejectedSlotOrders());
    const materializeSlots = resolved?.materializeSlots ?? ((runNow) => materializePlanSlots(runNow));
    const prepareSlots =
      resolved?.prepareSlots ?? ((runNow) => prepareUpcomingPlannedSlots(runNow, 7));
    const getPendingSlotsSummary =
      resolved?.getPendingSlotsSummary ?? defaultGetPendingSlotsSummary;
    const wasAlertSentRecently =
      resolved?.wasAlertSentRecently ??
      ((kind, dedupeKey, checkNow) => wasGglAlertSentRecently(kind, dedupeKey, checkNow));
    const notifyAdmins =
      resolved?.notifyAdmins ?? ((text, opts) => notifyPlatformAdmin(text, opts));
    const notifyDelegatedSeoUsers =
      resolved?.notifyDelegatedSeoUsers ??
      ((text, opts) => notifyDelegatedSeoSpecialists(text, opts));

    // Step 1-4: Strict sequential pipeline, zero automated spend
    const syncSummary = await syncCabinet();
    const notifyNewReplies = resolved?.notifyNewReplies ??
      (resolved?.syncCabinet ? undefined : notifyGglWebmasterReplies);
    let operationalAlertsSent = await notifyNewReplies?.(now).catch((error: unknown) => {
      console.error("[gogetlinks-cron] webmaster reply notifications failed:", error);
      return 0;
    }) ?? 0;
    const notifyPlacements = resolved?.notifyPlacements ?? (resolved?.syncCabinet ? undefined : notifyGglPlacementEvents);
    operationalAlertsSent += await notifyPlacements?.(now).catch((error: unknown)=>{ console.error("[gogetlinks-cron] placement notifications failed:",error); return 0; }) ?? 0;
    const reopenCampaign = resolved?.reopenCampaign ?? (resolved?.syncCabinet ? undefined : reopenWesetupCampaignIfClosed);
    const campaignState = await reopenCampaign?.().catch((error: unknown) => {
      console.error("[gogetlinks-cron] campaign reopen failed:", error);
      return "failed" as const;
    });
    if (campaignState === "reopened" || campaignState === "failed") {
      const dedupeKey = `campaign-${campaignState}-${formatUtcDateKey(toUtcMidnightMs(now))}`;
      if (!(await wasAlertSentRecently("ggl-campaign-closed", dedupeKey, now).catch(() => false))) {
        const text = campaignState === "reopened"
          ? formatAdminAlert({
              icon: "🔓",
              title: "Кампания WeSetup открыта снова",
              subtitle: "GoGetLinks",
              lines: ["GoGetLinks закрыл кампанию WeSetup за 30 дней без активности. Мы открыли её автоматически — загрузка статей и заявки работают."],
            })
          : formatAdminAlert({
              icon: "🔒",
              title: "Кампания WeSetup закрыта",
              subtitle: "GoGetLinks",
              lines: ["GoGetLinks закрыл кампанию за 30 дней без активности, автоматически открыть не удалось."],
              note: "Откройте её: «Мои кампании» → «Закрытые» → отметьте WeSetup → «Открыть кампанию». Пока кампания закрыта, статьи и заявки не отправляются.",
            });
        operationalAlertsSent += (await notifyAdmins(text, { kind: "ggl-campaign-closed", dedupeKey }).catch(() => false)) ? 1 : 0;
      }
    }
    const recycled = await recycleRejected();
    await materializeSlots(now);
    const preparation = await prepareSlots(now);
    const runAutopilot = resolved?.runAutopilot ?? (resolved?.syncCabinet ? undefined : runGglAutopilot);
    await runAutopilot?.(now).catch((error: unknown) => {
      console.error("[gogetlinks-cron] autopilot failed:", error);
    });

    // Step 5: Evaluate operational & financial alerts (fire-and-forget safe)
    let lowBalanceAlertSent = false;

    const safeCheckRecent = async (kind: string, dedupeKey: string): Promise<boolean> => {
      try {
        return await wasAlertSentRecently(kind, dedupeKey, now);
      } catch (error) {
        console.error("[gogetlinks-cron] failed checking recent TelegramLog alert:", error);
        return false;
      }
    };

    const pendingSummary = await getPendingSlotsSummary(now).catch((error: unknown) => {
      console.error("[gogetlinks-cron] failed loading pending slots summary:", error);
      return {
        dueTodayCount: 0,
        next7DaysSumRub: 0,
        dateKey: formatUtcDateKey(toUtcMidnightMs(now)),
      };
    });

    const dueSlotsDedupeKey = `due-slots:${pendingSummary.dateKey}`;
    const includeDueToday =
      pendingSummary.dueTodayCount > 0 &&
      !(await safeCheckRecent("ggl-due-slots", dueSlotsDedupeKey));

    // Per-placement alerts own ready events durably, including partial delivery failures.
    const onCheckCount = notifyPlacements ? 0 : syncSummary.newOnCheckOrderIds.length;
    const replacementCount = syncSummary.newReplacementOrderIds.length;
    const recycledCount = recycled.recycledSlotIds.length;
    const exhaustedCount = recycled.exhaustedSlotIds?.length ?? 0;

    const hasOperationalEvents =
      onCheckCount > 0 ||
      replacementCount > 0 ||
      recycledCount > 0 ||
      exhaustedCount > 0 ||
      includeDueToday;

    if (hasOperationalEvents) {
      const opKind = includeDueToday ? "ggl-due-slots" : "ggl-operational";
      const opDedupeKey = includeDueToday
        ? dueSlotsDedupeKey
        : `ops:${syncSummary.syncedAt}:c${onCheckCount}:r${replacementCount}:f${recycledCount}:x${exhaustedCount}`;
      const opText = buildOperationalAlertMessage({
        onCheckCount,
        replacementCount,
        recycledCount,
        exhaustedCount,
        dueTodayCount: includeDueToday ? pendingSummary.dueTodayCount : 0,
      });

      const [adminOpOk, seoOpOk] = await Promise.all([
        notifyAdmins(opText, { kind: opKind, dedupeKey: opDedupeKey }).catch((error: unknown) => {
          console.error("[gogetlinks-cron] admin operational alert failed:", error);
          return false;
        }),
        notifyDelegatedSeoUsers(opText, { kind: opKind, dedupeKey: opDedupeKey }).catch(
          (error: unknown) => {
            console.error("[gogetlinks-cron] delegated SEO operational alert failed:", error);
            return false;
          },
        ),
      ]);

      if (adminOpOk || seoOpOk) {
        operationalAlertsSent += 1;
      }
    }

    if (pendingSummary.next7DaysSumRub > syncSummary.availableRub) {
      const lowBalanceDedupeKey = "low-balance";
      const alreadyWarned = await safeCheckRecent("ggl-low-balance", lowBalanceDedupeKey);
      if (!alreadyWarned) {
        const lowBalanceText = buildLowBalanceAlertMessage(
          syncSummary.availableRub,
          pendingSummary.next7DaysSumRub,
        );
        lowBalanceAlertSent = await notifyAdmins(lowBalanceText, {
          kind: "ggl-low-balance",
          dedupeKey: lowBalanceDedupeKey,
        }).catch((error: unknown) => {
          console.error("[gogetlinks-cron] admin low-balance alert failed:", error);
          return false;
        });
      }
    }

    // Placement watch: independent, failure-isolated, disabled with an injected test sync.
    const watchSteps: Array<[string, ((runNow: Date) => Promise<number>) | undefined]> = [
      ["placement auto-inspection", resolved?.autoInspectPlacements ?? (resolved?.syncCabinet ? undefined : autoInspectGglPlacements)],
      ["live link recheck", resolved?.recheckLiveLinks ?? (resolved?.syncCabinet ? undefined : recheckLiveGglLinks)],
      ["webmaster reminders", resolved?.remindWebmasters ?? (resolved?.syncCabinet ? undefined : remindOverdueGglWebmasters)],
    ];
    const watchResults = await Promise.all(watchSteps.map(async ([label, step]) => {
      try { return (await step?.(now)) ?? 0; }
      catch (error) { console.error(`[gogetlinks-cron] ${label} failed:`, error instanceof Error ? error.message : "unknown"); return 0; }
    }));
    operationalAlertsSent += watchResults.reduce((sum, count) => sum + count, 0);

    return {
      skipped: false,
      synced: true,
      preparedSlots: preparation.prepared,
      unpreparedSlots: preparation.skipped,
      operationalAlertsSent,
      lowBalanceAlertSent,
    };
  } finally {
    activeCronRun = false;
  }
}
