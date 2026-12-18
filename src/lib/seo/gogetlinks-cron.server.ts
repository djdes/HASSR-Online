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
import {
  isGglAutomationOn,
  type GglAutomationId,
  type GglAutomationRun,
  type GglAutomationSettings,
} from "@/lib/seo/gogetlinks-automation";
import { readGglAutomationSettings, recordGglAutomationRuns } from "@/lib/seo/gogetlinks-automation.server";
import { type GglSyncSummary, syncGglCabinet } from "@/lib/seo/gogetlinks-sync.server";
import {
  autoInspectGglPlacements,
  recheckLiveGglLinks,
  remindOverdueGglWebmasters,
} from "@/lib/seo/gogetlinks-watch.server";
import { generateGglWebmasterReplyDraft } from "@/lib/seo/gogetlinks-webmaster-reply-draft.server";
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
  /** Inline-кнопки под сообщением в Telegram. */
  reply_markup?: GglInlineKeyboard;
}

export type GglInlineButton = { text: string; callback_data: string } | { text: string; url: string };
export type GglInlineKeyboard = { inline_keyboard: GglInlineButton[][] };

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
  /** Per-slot «ready for approval» Telegram messages with the approve button. */
  notifySlotApprovals?: (now: Date, dateKey: string) => Promise<number>;
  /** Daily 10:00 MSK digest stats; disabled with a custom `syncCabinet` unless provided. */
  loadDailyDigest?: (window: GglDigestWindow) => Promise<GglDailyDigestStats>;
  /** Reopens the WeSetup campaign if GoGetLinks closed it for inactivity. */
  reopenCampaign?: () => Promise<"open" | "reopened" | "failed">;
  /** Autopilot purchases within the owner's limits (off unless enabled in the planner). */
  runAutopilot?: (now: Date) => Promise<unknown>;
  /** Placement watch steps; each returns the number of admin alerts it sent. */
  autoInspectPlacements?: (now: Date) => Promise<number>;
  recheckLiveLinks?: (now: Date) => Promise<number>;
  remindWebmasters?: (now: Date) => Promise<number>;
  /** On/off switches from the «Автоматика» tab; all on with a custom `syncCabinet` unless provided. */
  readAutomation?: () => Promise<GglAutomationSettings>;
  /** Stores per-step results for the «Автоматика» tab. */
  recordAutomationRuns?: (now: Date, steps: Partial<Record<GglAutomationId, GglAutomationRun>>) => Promise<void>;
}

export interface GglCronResult {
  skipped: boolean;
  reason?: string;
  synced?: boolean;
  preparedSlots?: number;
  unpreparedSlots?: number;
  operationalAlertsSent: number;
  lowBalanceAlertSent: boolean;
  dailyDigestSent?: boolean;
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
    /** AI reply draft; null/throw → the alert goes out without the «send draft» button. */
    generateDraft?: (messageId: string) => Promise<{ threadId: string; body: string } | null>;
  } = {},
): Promise<number> {
  const client = deps.client ?? db;
  const notifyAdmins = deps.notifyAdmins ?? notifyPlatformAdmin;
  const notifySeo = deps.notifySeo ?? notifyDelegatedSeoSpecialists;
  const generateDraft = deps.generateDraft;
  // Each AI draft may wait ~45 s; cap per pass so the 10-minute cron stays bounded.
  let draftBudget = 2;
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
      const draft = generateDraft && draftBudget-- > 0 ? await generateDraft(message.id).catch(() => null) : null;
      let draftStored = false;
      if (draft) {
        const draftKey = `ggl:reply-draft:${message.id}`;
        const value = JSON.stringify({ threadId: draft.threadId, body: draft.body });
        draftStored = await client.platformSetting
          .upsert({ where: { key: draftKey }, create: { key: draftKey, value }, update: { value } })
          .then(() => true, () => false);
      }
      const text = formatAdminAlert({
        icon: "💬",
        title: "Новый ответ вебмастера",
        subtitle: "GoGetLinks",
        fields: [domain ? ["🌐", "Площадка", escapeHtml(domain)] : null],
        lines: draft && draftStored ? ["<b>Черновик ответа:</b>", `<blockquote>${escapeHtml(draft.body)}</blockquote>`] : undefined,
        action: { label: "Открыть чаты", url: resolveLinksAdminUrl() },
      });
      const replyMarkup: GglInlineKeyboard = {
        inline_keyboard: [
          ...(draft && draftStored ? [[{ text: "✉️ Отправить черновик", callback_data: `ggl:reply:${message.id}` }]] : []),
          [{ text: "Открыть чат", url: resolveLinksAdminUrl() }],
        ],
      };
      const options = { kind: REPLY_ALERT_KIND, dedupeKey: message.id, email: false, reply_markup: replyMarkup };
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
    const openUrl = `${resolveLinksAdminUrl()}?review=${order.gglReviewId}`;
    // «Принять» — только администраторам (как в веб-маршруте), и только пока размещение на проверке.
    const reply_markup: GglInlineKeyboard = { inline_keyboard: [
      ...(!paid && target.prefix === "admin" ? [[{ text: "✅ Принять", callback_data: `ggl:accept:${order.id}` }]] : []),
      [{ text: paid ? "Открыть закупку" : "Открыть проверку размещения", url: openUrl }],
    ] };
    try {
      const ok = await (deps.sendTelegram ?? sendTelegramMessage)(target.chatId,text,{ userId: target.userId, delivery: { kind, dedupeKey }, reply_markup });
      if (ok) { await client.platformSetting.update({ where: { key: claimKey }, data: { value: "sent" } }); delivered++; }
    } catch (error) { console.error("[ggl-placement-alert] delivery failed:",error instanceof Error ? error.message : "unknown"); }
  }
  return delivered;
}

function formatDateKeyRu(dateKey: string): string {
  const [y, m, d] = dateKey.split("-");
  return d && m && y ? `${d}.${m}.${y}` : dateKey;
}

/**
 * One Telegram message per ready `pending_approval` slot due by `dateKey`, with
 * «✅ Подтвердить закупку». Only platform administrators can approve, so only they get it.
 * Deduped per slot by `ggl:slot-approval-alert:<slotId>`; a failed delivery releases the claim.
 * Nothing is bought here — the purchase happens only when a person presses the button.
 */
export async function notifyGglSlotsReadyForApproval(now: Date, dateKey: string, deps: {
  client?: Pick<typeof db, "gglPlannedSlot" | "platformSetting">;
  notifyAdmins?: GglCronDeps["notifyAdmins"];
} = {}): Promise<number> {
  const client = deps.client ?? db;
  const notifyAdmins = deps.notifyAdmins ?? notifyPlatformAdmin;
  const slots = await client.gglPlannedSlot.findMany({
    where: { status: "pending_approval", scheduledDate: { lte: dateKey }, plan: { isActive: true, campaign: { isWesetup: true } } },
    select: {
      id: true, status: true, donorSiteId: true, donorDomain: true, targetUrl: true, anchor: true,
      donorMetricsJson: true, scheduledDate: true, estimatedPriceRub: true, maxPriceRub: true,
    },
    orderBy: { scheduledDate: "asc" },
  });
  let sent = 0;
  for (const slot of slots) {
    if (!isGglSlotReadyForApproval(slot)) continue;
    const key = `ggl:slot-approval-alert:${slot.id}`;
    const created = await client.platformSetting.createMany({ data: [{ key, value: "pending" }], skipDuplicates: true });
    if (!created.count) {
      const reclaimed = await client.platformSetting.updateMany({
        where: { key, value: "pending", updatedAt: { lt: new Date(now.getTime() - REPLY_CLAIM_LEASE_MS) } },
        data: { value: "pending", updatedAt: now },
      });
      if (!reclaimed.count) continue;
    }
    const openUrl = `${resolveLinksAdminUrl()}?slot=${slot.id}`;
    const text = formatAdminAlert({
      icon: "🛒",
      title: "Слот готов к подтверждению",
      subtitle: "GoGetLinks · закупка по плану",
      fields: [
        ["🌐", "Донор", escapeHtml(slot.donorDomain ?? "—")],
        ["📄", "Страница", escapeHtml(slot.targetUrl ?? "—")],
        ["🔤", "Анкор", escapeHtml(slot.anchor ?? "—")],
        ["💰", "Цена", `${formatRub(slot.estimatedPriceRub ?? slot.maxPriceRub)} ₽`],
        ["📅", "Дата", formatDateKeyRu(slot.scheduledDate)],
      ],
      note: "Заявка уйдёт в GoGetLinks только после нажатия «Подтвердить закупку».",
    });
    const reply_markup: GglInlineKeyboard = { inline_keyboard: [
      [{ text: "✅ Подтвердить закупку", callback_data: `ggl:approve:${slot.id}` }],
      [{ text: "👀 Открыть", url: openUrl }],
    ] };
    const ok = await notifyAdmins(text, { kind: "ggl-slot-approval", dedupeKey: slot.id, email: false, reply_markup })
      .catch((error: unknown) => { console.error("[gogetlinks-cron] slot approval alert failed:", error); return false; });
    if (!ok) {
      await client.platformSetting.deleteMany({ where: { key, value: "pending" } });
      continue;
    }
    await client.platformSetting.update({ where: { key }, data: { value: "sent" } });
    sent += 1;
  }
  return sent;
}

const MSK_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAILY_DIGEST_HOUR_MSK = 10;

export interface GglDigestWindow {
  /** Moscow calendar date of the digest, `YYYY-MM-DD`. */
  dateKey: string;
  /** Start/end (UTC instants) of the previous Moscow day. */
  yesterdayFrom: Date;
  yesterdayTo: Date;
}

export interface GglDailyDigestStats {
  purchasesCount: number;
  purchasesSumRub: number;
  acceptedCount: number;
  onCheckCount: number;
  unansweredThreads: number;
  failedSlots: number;
}

/** Digest window once 10:00 Moscow time has passed, otherwise null. */
export function resolveGglDigestWindow(now: Date): GglDigestWindow | null {
  const msk = new Date(now.getTime() + MSK_OFFSET_MS);
  if (msk.getUTCHours() < DAILY_DIGEST_HOUR_MSK) return null;
  const dayStartMs = Date.UTC(msk.getUTCFullYear(), msk.getUTCMonth(), msk.getUTCDate()) - MSK_OFFSET_MS;
  return {
    dateKey: msk.toISOString().slice(0, 10),
    yesterdayFrom: new Date(dayStartMs - 86_400_000),
    yesterdayTo: new Date(dayStartMs),
  };
}

async function defaultLoadDailyDigest(window: GglDigestWindow): Promise<GglDailyDigestStats> {
  const campaign = { isWesetup: true };
  const yesterday = { gte: window.yesterdayFrom, lt: window.yesterdayTo };
  const [purchases, acceptedCount, onCheckCount, unansweredThreads, failedSlots] = await Promise.all([
    db.gglOrder.aggregate({
      where: { campaign, createdAt: yesterday, status: { notIn: ["cancelled", "rejected", "failed", "draft"] } },
      _count: { _all: true },
      _sum: { priceRub: true },
    }),
    db.gglOrder.count({ where: { campaign, paidAt: yesterday } }),
    db.gglOrder.count({ where: { campaign, status: "on_check" } }),
    db.gglThread.count({ where: { campaign, needsReply: true } }),
    db.gglPlannedSlot.count({ where: { status: "failed", updatedAt: { gte: window.yesterdayFrom }, plan: { campaign } } }),
  ]);
  return {
    purchasesCount: purchases._count._all,
    purchasesSumRub: Number(purchases._sum.priceRub ?? 0),
    acceptedCount,
    onCheckCount,
    unansweredThreads,
    failedSlots,
  };
}

export function buildGglDailyDigestMessage(args: GglDailyDigestStats & {
  dateKey: string;
  dueTodayCount: number;
  availableRub: number;
  next7DaysSumRub: number;
}): string {
  const short = Math.max(0, Math.round(args.next7DaysSumRub - args.availableRub));
  return formatAdminAlert({
    icon: "🗓",
    title: "Сводка по ссылкам wesetup.ru",
    subtitle: `GoGetLinks · ${formatDateKeyRu(args.dateKey)}`,
    fields: [
      ["🛒", "Куплено вчера", `${args.purchasesCount} на ${formatRub(args.purchasesSumRub)} ₽`],
      ["✅", "Принято размещений вчера", String(args.acceptedCount)],
      ["🔍", "На проверке", String(args.onCheckCount)],
      ["📅", "Ждут подтверждения сегодня", String(args.dueTodayCount)],
      ["💬", "Без ответа вебмастерам", String(args.unansweredThreads)],
      ["💰", "Баланс", `${formatRub(args.availableRub)} ₽`],
      ["📆", "Нужно на 7 дней", `${formatRub(args.next7DaysSumRub)} ₽${short > 0 ? ` (не хватает ${formatRub(short)} ₽)` : ""}`],
      args.failedSlots > 0 && ["⚠️", "Ошибки закупки (слоты)", String(args.failedSlots)],
    ],
    note: "Что работает само и как это выключить — вкладка «Автоматика».",
    action: { label: "Открыть закупку ссылок", url: resolveLinksAdminUrl() },
  });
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
      sendOpts?: { userId?: string | null; delivery?: { kind?: string; dedupeKey?: string }; reply_markup?: GglInlineKeyboard },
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
        ...(sendOpts?.reply_markup ? { reply_markup: sendOpts.reply_markup } : {}),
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
          ...(opts?.reply_markup ? { reply_markup: opts.reply_markup } : {}),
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

    // Switches from the «Автоматика» tab. If they cannot be read, every automatic step stays off.
    const readAutomation = resolved?.readAutomation ?? (resolved?.syncCabinet ? undefined : () => readGglAutomationSettings());
    const automation: GglAutomationSettings = readAutomation
      ? await readAutomation().catch((error: unknown) => {
          console.error("[gogetlinks-cron] automation settings unreadable, pausing steps:", error);
          return { paused: true, off: [], updatedAt: null, updatedByName: null };
        })
      : { paused: false, off: [], updatedAt: null, updatedByName: null };
    const on = (id: GglAutomationId) => isGglAutomationOn(automation, id);
    const runs: Partial<Record<GglAutomationId, GglAutomationRun>> = {};
    const mark = (id: GglAutomationId, ok: boolean, note?: string | null) => {
      runs[id] = { at: now.toISOString(), ok, note: note ?? null };
    };
    const errorNote = (error: unknown) => (error instanceof Error ? error.message.slice(0, 200) : "ошибка");

    const syncCabinet = resolved?.syncCabinet ?? (() => syncGglCabinet({ now }));
    const recycleRejectedStep = resolved?.recycleRejected ?? (() => recycleRejectedSlotOrders());
    const recycleRejected = async () => {
      if (!on("recycle")) return { recycledSlotIds: [] as string[], exhaustedSlotIds: [] as string[] };
      try {
        const result = await recycleRejectedStep();
        mark("recycle", true, `заменено доноров: ${result.recycledSlotIds.length}`);
        return result;
      } catch (error) {
        mark("recycle", false, errorNote(error));
        throw error;
      }
    };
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
      (resolved?.syncCabinet ? undefined : (runNow: Date) => notifyGglWebmasterReplies(runNow, { generateDraft: generateGglWebmasterReplyDraft }));
    let operationalAlertsSent = 0;
    if (notifyNewReplies && on("replies")) {
      operationalAlertsSent += await notifyNewReplies(now).then((count) => {
        mark("replies", true, `уведомлений: ${count}`);
        return count;
      }).catch((error: unknown) => {
        console.error("[gogetlinks-cron] webmaster reply notifications failed:", error);
        mark("replies", false, errorNote(error));
        return 0;
      });
    }
    const notifyPlacementsStep = resolved?.notifyPlacements ?? (resolved?.syncCabinet ? undefined : notifyGglPlacementEvents);
    const notifyPlacements = notifyPlacementsStep && on("placements") ? notifyPlacementsStep : undefined;
    operationalAlertsSent += await notifyPlacements?.(now).then((count) => {
      mark("placements", true, `уведомлений: ${count}`);
      return count;
    }).catch((error: unknown) => {
      console.error("[gogetlinks-cron] placement notifications failed:", error);
      mark("placements", false, errorNote(error));
      return 0;
    }) ?? 0;
    const reopenCampaignStep = resolved?.reopenCampaign ?? (resolved?.syncCabinet ? undefined : reopenWesetupCampaignIfClosed);
    const reopenCampaign = reopenCampaignStep && on("reopen") ? reopenCampaignStep : undefined;
    const campaignState = await reopenCampaign?.().catch((error: unknown) => {
      console.error("[gogetlinks-cron] campaign reopen failed:", error);
      return "failed" as const;
    });
    if (campaignState) {
      mark(
        "reopen",
        campaignState !== "failed",
        campaignState === "reopened" ? "кампания открыта снова" : campaignState === "open" ? "кампания открыта" : "не удалось открыть",
      );
    }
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
    let preparation = { prepared: 0, skipped: 0 };
    if (on("prepare")) {
      try {
        await materializeSlots(now);
        preparation = await prepareSlots(now);
        mark("prepare", true, `подготовлено: ${preparation.prepared}, не удалось: ${preparation.skipped}`);
      } catch (error) {
        mark("prepare", false, errorNote(error));
        throw error;
      }
    }
    const runAutopilotStep = resolved?.runAutopilot ?? (resolved?.syncCabinet ? undefined : runGglAutopilot);
    if (runAutopilotStep && on("autopilot")) {
      await runAutopilotStep(now).then((result) => {
        const summary = result as { scheduled?: number; bought?: number; skipped?: number } | undefined;
        mark("autopilot", true, summary
          ? `запланировано: ${summary.scheduled ?? 0}, куплено: ${summary.bought ?? 0}, пропущено: ${summary.skipped ?? 0}`
          : null);
      }).catch((error: unknown) => {
        console.error("[gogetlinks-cron] autopilot failed:", error);
        mark("autopilot", false, errorNote(error));
      });
    }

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
    const watchSteps: Array<[GglAutomationId, string, ((runNow: Date) => Promise<number>) | undefined]> = [
      ["inspect", "placement auto-inspection", resolved?.autoInspectPlacements ?? (resolved?.syncCabinet ? undefined : autoInspectGglPlacements)],
      ["recheck", "live link recheck", resolved?.recheckLiveLinks ?? (resolved?.syncCabinet ? undefined : recheckLiveGglLinks)],
      ["remind", "webmaster reminders", resolved?.remindWebmasters ?? (resolved?.syncCabinet ? undefined : remindOverdueGglWebmasters)],
    ];
    const watchResults = await Promise.all(watchSteps.map(async ([id, label, step]) => {
      if (!step || !on(id)) return 0;
      try {
        const count = await step(now);
        mark(id, true, `уведомлений: ${count}`);
        return count;
      } catch (error) {
        console.error(`[gogetlinks-cron] ${label} failed:`, error instanceof Error ? error.message : "unknown");
        mark(id, false, errorNote(error));
        return 0;
      }
    }));
    operationalAlertsSent += watchResults.reduce((sum, count) => sum + count, 0);
    // Per-slot approve buttons (admins only); custom test syncs opt in explicitly.
    const notifySlotApprovalsStep = resolved?.notifySlotApprovals ??
      (resolved?.syncCabinet ? undefined : (runNow: Date, dateKey: string) => notifyGglSlotsReadyForApproval(runNow, dateKey));
    const notifySlotApprovals = notifySlotApprovalsStep && on("approval_buttons") ? notifySlotApprovalsStep : undefined;
    operationalAlertsSent += await notifySlotApprovals?.(now, pendingSummary.dateKey).then((count) => {
      mark("approval_buttons", true, `сообщений: ${count}`);
      return count;
    }).catch((error: unknown) => {
      console.error("[gogetlinks-cron] slot approval notifications failed:", error);
      mark("approval_buttons", false, errorNote(error));
      return 0;
    }) ?? 0;

    // Daily 10:00 MSK digest, once per Moscow date.
    let dailyDigestSent = false;
    const loadDailyDigestStep = resolved?.loadDailyDigest ?? (resolved?.syncCabinet ? undefined : defaultLoadDailyDigest);
    const loadDailyDigest = loadDailyDigestStep && on("digest") ? loadDailyDigestStep : undefined;
    const digestWindow = loadDailyDigest ? resolveGglDigestWindow(now) : null;
    if (loadDailyDigest && digestWindow && !(await safeCheckRecent("ggl-daily-digest", digestWindow.dateKey))) {
      try {
        const stats = await loadDailyDigest(digestWindow);
        const digestText = buildGglDailyDigestMessage({
          ...stats,
          dateKey: digestWindow.dateKey,
          dueTodayCount: pendingSummary.dueTodayCount,
          availableRub: syncSummary.availableRub,
          next7DaysSumRub: pendingSummary.next7DaysSumRub,
        });
        const digestOpts = { kind: "ggl-daily-digest", dedupeKey: digestWindow.dateKey, email: false };
        const [adminOk, seoOk] = await Promise.all([
          notifyAdmins(digestText, digestOpts).catch(() => false),
          notifyDelegatedSeoUsers(digestText, digestOpts).catch(() => false),
        ]);
        dailyDigestSent = adminOk || seoOk;
        mark("digest", dailyDigestSent, dailyDigestSent ? "сводка отправлена" : "не удалось отправить");
      } catch (error) {
        console.error("[gogetlinks-cron] daily digest failed:", error);
        mark("digest", false, errorNote(error));
      }
    }

    const recordAutomationRuns = resolved?.recordAutomationRuns ??
      (resolved?.syncCabinet ? undefined : (runNow: Date, steps: typeof runs) => recordGglAutomationRuns(runNow, steps));
    await recordAutomationRuns?.(now, runs).catch((error: unknown) => {
      console.error("[gogetlinks-cron] failed to record automation runs:", error);
    });

    return {
      skipped: false,
      synced: true,
      preparedSlots: preparation.prepared,
      unpreparedSlots: preparation.skipped,
      operationalAlertsSent,
      lowBalanceAlertSent,
      dailyDigestSent,
    };
  } finally {
    activeCronRun = false;
  }
}
