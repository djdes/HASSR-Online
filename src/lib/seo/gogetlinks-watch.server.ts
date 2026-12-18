import crypto from "node:crypto";
import { formatAdminAlert } from "@/lib/admin-alert-format";
import { audit } from "@/lib/audit-helper";
import { db } from "@/lib/db";
import { escapeHtml } from "@/lib/html-escape";
import { notifyPlatformAdmin } from "@/lib/platform-admin";
import { replyToGglThread } from "@/lib/seo/gogetlinks-chat.server";
import {
  analyzeGglPlacement,
  fetchPlacement,
  GglPlacementError,
  inspectPlacementHtml,
  type PlacementCheck,
  type PlacementInspection,
} from "@/lib/seo/gogetlinks-placement.server";
import { runGglPlacementReview } from "@/lib/seo/gogetlinks-placement-review.server";
import { normalizeDomainName } from "@/lib/seo/gogetlinks-planner";
import {
  addGglDonorsToBlacklist,
  type GglSettingStore,
  parseSettingJson,
  platformSettingStore,
  readGglAutoAccept,
  readGglBlacklistDismissals,
  readGglDonorBlacklist,
} from "@/lib/seo/gogetlinks-watch-settings.server";

const DAY_MS = 24 * 60 * 60 * 1000;
const SYSTEM_USER = { id: "system", name: "WeSetup (автоматика)" };
const platformOrgId = (): string => process.env.PLATFORM_ORG_ID?.trim() || "platform";

export type GglWatchNotify = (text: string, opts?: { kind?: string; dedupeKey?: string; email?: boolean }) => Promise<boolean>;
export type GglWatchAudit = (entry: { action: string; entityId: string; details: Record<string, unknown> }) => Promise<void>;

function linksAdminUrl(): string {
  const base = (process.env.NEXTAUTH_URL ?? "https://wesetup.ru").trim().replace(/\/+$/, "");
  return `${base}/root/seo/links`;
}

const defaultAudit: GglWatchAudit = entry => audit({
  orgId: platformOrgId(), action: entry.action, entity: "GglOrder", entityId: entry.entityId, actor: SYSTEM_USER, details: entry.details,
});

const shortHash = (value: string) => crypto.createHash("sha256").update(value).digest("hex").slice(0, 16);

// ── Step 1/2: automatic placement inspection and opt-in auto-accept ───────────

export const GGL_CHECK_LABELS: Record<PlacementCheck["code"], string> = {
  http: "Страница должна отвечать кодом 200",
  indexable: "Страница должна быть открыта для индексации",
  canonical: "Canonical должен указывать на саму страницу",
  source: "Размещение не связано с нашим заказом",
  target: "Ссылка должна вести на целевую страницу WeSetup",
  link: "Ссылка с нашим анкором не найдена или закрыта nofollow",
  content: "Текст статьи короче 1200 символов",
  format: "Формат размещения не совпадает с заказом",
  targetReachable: "Целевая страница WeSetup не открывается",
};

export interface GglOnCheckOrder {
  id: string;
  gglReviewId: number;
  donorDomain: string;
  publishedUrl: string | null;
  /** Confirmed revision requests so far: every new on_check after one is a new review round. */
  revisionRounds: number;
}

interface AutoInspectState {
  round: string;
  status: "pending" | "done";
  attempts: number;
  outcome?: "accepted" | "ready" | "needs_attention" | "accept_failed";
  at: string;
}

export interface AutoInspectDeps {
  store?: GglSettingStore;
  findOnCheckOrders?: () => Promise<GglOnCheckOrder[]>;
  analyze?: (orderId: string) => Promise<PlacementInspection>;
  isAutoAcceptEnabled?: () => Promise<boolean>;
  accept?: (orderId: string, idempotencyKey: string) => Promise<{ status: string }>;
  notifyAdmins?: GglWatchNotify;
  writeAudit?: GglWatchAudit;
  batchSize?: number;
}

async function defaultFindOnCheckOrders(): Promise<GglOnCheckOrder[]> {
  const orders = await db.gglOrder.findMany({
    where: { status: "on_check", gglReviewId: { not: null }, campaign: { isWesetup: true } },
    select: { id: true, gglReviewId: true, donorDomain: true, publishedUrl: true },
    orderBy: { updatedAt: "asc" },
  });
  if (!orders.length) return [];
  const revisions = await db.auditLog.findMany({
    where: { entity: "GglOrder", action: "ggl.order.request_revision", entityId: { in: orders.map(order => order.id) } },
    select: { entityId: true },
  });
  const counts = new Map<string, number>();
  for (const row of revisions) if (row.entityId) counts.set(row.entityId, (counts.get(row.entityId) ?? 0) + 1);
  return orders.map(order => ({ ...order, gglReviewId: order.gglReviewId!, revisionRounds: counts.get(order.id) ?? 0 }));
}

export function placementProblemReasons(report: PlacementInspection): string[] {
  const reasons = report.checks.filter(check => check.status !== "pass").map(check =>
    check.status === "fail" ? GGL_CHECK_LABELS[check.code] : `Не удалось подтвердить: ${GGL_CHECK_LABELS[check.code].toLowerCase()}`);
  if (report.ai.status === "failed") reasons.push("ИИ-проверка текста не завершилась");
  if (report.ai.status === "complete" && report.ai.verdict !== "accept") {
    reasons.push(`ИИ: ${report.ai.verdict === "revise" ? "нужна доработка" : "нужна ручная проверка"}${report.ai.summary ? ` — ${report.ai.summary}` : ""}`);
    for (const reason of report.ai.reasons ?? []) reasons.push(reason);
  }
  return reasons.slice(0, 10);
}

function placementAttentionAlert(order: GglOnCheckOrder, reasons: string[], title: string): string {
  return formatAdminAlert({
    icon: "⚠️",
    title,
    subtitle: `GoGetLinks · обзор #${order.gglReviewId}`,
    fields: [
      ["🌐", "Площадка", escapeHtml(order.donorDomain)],
      order.publishedUrl ? ["📄", "Публикация", `<a href="${escapeHtml(order.publishedUrl)}">открыть статью</a>`] : null,
    ],
    lines: reasons.map(reason => `• ${escapeHtml(reason.slice(0, 400))}`),
    note: "Проверьте размещение вручную: примите его или верните на доработку.",
    action: { label: "Открыть проверку размещения", url: `${linksAdminUrl()}?review=${order.gglReviewId}` },
  });
}

/**
 * Runs the existing placement inspection + AI review once per on_check round. The report and
 * AI verdict are cached by `inspectGglPlacement` / `analyzeGglPlacement`, so the review dialog
 * shows them without another fetch. With `ggl:auto-accept-placements = on` a placement whose
 * technical checks pass AND whose AI verdict is "accept" is accepted through the shared review
 * path; otherwise admins get the reasons with a link to the review dialog.
 * Returns the number of admin alerts sent.
 */
export async function autoInspectGglPlacements(now: Date = new Date(), deps: AutoInspectDeps = {}): Promise<number> {
  const store = deps.store ?? platformSettingStore();
  const analyze = deps.analyze ?? analyzeGglPlacement;
  const notifyAdmins = deps.notifyAdmins ?? notifyPlatformAdmin;
  const writeAudit = deps.writeAudit ?? defaultAudit;
  const accept = deps.accept ?? ((orderId: string, idempotencyKey: string) =>
    runGglPlacementReview({ orderId, action: "accept", idempotencyKey, user: SYSTEM_USER, mayAccept: true }));
  const isAutoAcceptEnabled = deps.isAutoAcceptEnabled ?? (() => readGglAutoAccept(store));
  const batchSize = deps.batchSize ?? 3;

  let autoAcceptCached: Promise<boolean> | null = null;
  const autoAcceptOn = () => (autoAcceptCached ??= isAutoAcceptEnabled().catch(() => false));
  const orders = await (deps.findOnCheckOrders ?? defaultFindOnCheckOrders)();
  let processed = 0, alerts = 0;
  for (const order of orders) {
    if (!order.publishedUrl) continue;
    const key = `ggl:auto-inspect:${order.id}`;
    const round = `${order.gglReviewId}:${order.revisionRounds}:${order.publishedUrl}`;
    const state = parseSettingJson<AutoInspectState>(await store.get(key));
    // A placement found ready before auto-accept was switched on gets one fresh check and is accepted.
    if (state?.round === round && state.status === "done" && !(state.outcome === "ready" && (await autoAcceptOn()))) continue;
    if (processed >= batchSize) break;
    processed++;
    const attempts = state?.round === round ? state.attempts : 0;
    const save = (next: Omit<AutoInspectState, "round" | "at">) => store.set(key, JSON.stringify({ ...next, round, at: now.toISOString() }));
    const alert = async (reasons: string[], title: string) => {
      const sent = await notifyAdmins(placementAttentionAlert(order, reasons, title), {
        kind: "ggl-placement-auto-check", dedupeKey: `auto-check:${order.id}:${shortHash(round)}`, email: false,
      }).catch(() => false);
      if (sent) alerts++;
    };

    let report: PlacementInspection;
    try {
      report = await analyze(order.id);
    } catch (error) {
      // A deterministic refusal (no publication, wrong donor, unsafe address) will not heal by itself.
      if (error instanceof GglPlacementError || attempts + 1 >= 3) {
        await alert([`Автопроверка не смогла открыть публикацию (${error instanceof GglPlacementError ? error.code : "ошибка сети"})`], "Размещение требует ручной проверки");
        await save({ status: "done", attempts: attempts + 1, outcome: "needs_attention" });
      } else {
        await save({ status: "pending", attempts: attempts + 1 });
      }
      continue;
    }
    if (report.ai.status === "waiting" || report.ai.status === "none") {
      await save({ status: "pending", attempts });
      continue;
    }

    const aiApproves = report.ai.status === "complete" && report.ai.verdict === "accept";
    if (!(report.canAccept && aiApproves)) {
      await alert(placementProblemReasons(report), "Размещение не прошло автопроверку");
      await save({ status: "done", attempts, outcome: "needs_attention" });
      continue;
    }
    if (!(await autoAcceptOn())) {
      // Ready-for-review alerts already go out from notifyGglPlacementEvents.
      await save({ status: "done", attempts, outcome: "ready" });
      continue;
    }
    try {
      const accepted = await accept(order.id, `ggl-auto-accept:${order.id}:${shortHash(round)}`);
      await writeAudit({
        action: "ggl.order.auto_accept",
        entityId: order.id,
        details: { gglReviewId: order.gglReviewId, donorDomain: order.donorDomain, publishedUrl: order.publishedUrl, inspectionId: report.id, aiSummary: report.ai.summary ?? null, orderStatus: accepted.status },
      });
      await save({ status: "done", attempts, outcome: "accepted" });
    } catch (error) {
      await alert([`Автоприёмка не выполнена: ${error instanceof Error ? error.message : "неизвестная ошибка"}`], "Размещение не принято автоматически");
      await save({ status: "done", attempts, outcome: "accept_failed" });
    }
  }
  return alerts;
}

// ── Step 3/4: monthly recheck of live links + donor blacklist ─────────────────

export type GglLinkProblem = "gone" | "nofollow" | "noindex" | "error";

export const GGL_LINK_PROBLEM_LABELS: Record<GglLinkProblem, string> = {
  gone: "ссылка пропала со страницы",
  nofollow: "ссылка закрыта nofollow",
  noindex: "страница закрыта от индексации",
  error: "страница не открывается",
};

export interface GglPaidOrder {
  id: string;
  gglReviewId: number | null;
  donorDomain: string;
  publishedUrl: string;
  targetUrl: string;
  anchor: string;
}

interface LinkRecheckState {
  checkedAt: string;
  failures: number;
  problem: GglLinkProblem | null;
  alerted: boolean;
}

export const GGL_LINK_RECHECK_INTERVAL_MS = 30 * DAY_MS;
/** A failing link is re-confirmed daily instead of waiting another month. */
export const GGL_LINK_RETRY_INTERVAL_MS = DAY_MS;
const PROBLEM_THRESHOLD: Record<GglLinkProblem, number> = { gone: 2, nofollow: 2, noindex: 2, error: 3 };

export interface LinkRecheckDeps {
  store?: GglSettingStore;
  findPaidOrders?: () => Promise<GglPaidOrder[]>;
  checkLink?: (order: GglPaidOrder) => Promise<GglLinkProblem | null>;
  notifyAdmins?: GglWatchNotify;
  findRejectedOrders?: () => Promise<Array<{ donorDomain: string; cancelledAt: Date | null }>>;
  batchSize?: number;
}

/** Classifies one live placement with the same parser as the acceptance check. */
export async function checkGglLiveLink(order: GglPaidOrder): Promise<GglLinkProblem | null> {
  let page: Awaited<ReturnType<typeof fetchPlacement>>;
  try { page = await fetchPlacement(order.publishedUrl, order.donorDomain); } catch { return "error"; }
  if (page.status !== 200) return "error";
  const analysis = inspectPlacementHtml({ html: page.body, url: page.url, status: page.status, headers: page.headers, target: order.targetUrl, anchor: order.anchor, source: "order" });
  return classifyGglLiveLink(analysis, order.targetUrl);
}

export function classifyGglLiveLink(analysis: Pick<ReturnType<typeof inspectPlacementHtml>, "checks" | "links">, targetUrl: string): GglLinkProblem | null {
  const indexable = analysis.checks.find(check => check.code === "indexable");
  if (indexable?.status === "fail") return "noindex";
  const visible = analysis.links.filter(link => link.url === targetUrl && !link.hidden);
  if (!visible.length) return "gone";
  if (/nofollow|none(?:\s|,|$)/i.test(indexable?.actual ?? "")) return "nofollow";
  if (visible.every(link => link.rel.some(rel => ["nofollow", "sponsored", "ugc"].includes(rel)))) return "nofollow";
  return null;
}

async function defaultFindPaidOrders(): Promise<GglPaidOrder[]> {
  const rows = await db.gglOrder.findMany({
    where: { status: "paid", publishedUrl: { not: null }, campaign: { isWesetup: true } },
    select: { id: true, gglReviewId: true, donorDomain: true, publishedUrl: true, targetUrl: true, anchor: true },
    orderBy: { paidAt: "asc" },
  });
  return rows.flatMap(row => row.publishedUrl ? [{ ...row, publishedUrl: row.publishedUrl }] : []);
}

async function defaultFindRejectedOrders() {
  return db.gglOrder.findMany({
    where: { status: "rejected", campaign: { isWesetup: true } },
    select: { donorDomain: true, cancelledAt: true },
  });
}

/**
 * Adds donors whose webmasters rejected our orders at least twice. Rejections older than an
 * admin's manual removal do not count, so removing a donor from the list sticks.
 */
export async function blacklistRepeatedlyRejectedDonors(now: Date = new Date(), deps: Pick<LinkRecheckDeps, "store" | "findRejectedOrders"> = {}): Promise<string[]> {
  const store = deps.store ?? platformSettingStore();
  const [rejected, dismissed, listed] = await Promise.all([
    (deps.findRejectedOrders ?? defaultFindRejectedOrders)(),
    readGglBlacklistDismissals(store),
    readGglDonorBlacklist(store),
  ]);
  const listedDomains = new Set(listed.map(entry => entry.domain));
  const counts = new Map<string, number>();
  for (const order of rejected) {
    const domain = normalizeDomainName(order.donorDomain);
    if (!domain || listedDomains.has(domain)) continue;
    const dismissedAt = dismissed[domain] ? Date.parse(dismissed[domain]) : NaN;
    if (Number.isFinite(dismissedAt) && (!order.cancelledAt || order.cancelledAt.getTime() <= dismissedAt)) continue;
    counts.set(domain, (counts.get(domain) ?? 0) + 1);
  }
  const entries = [...counts].filter(([, count]) => count >= 2).map(([domain, count]) => ({ domain, reason: `Вебмастер отклонил наши заказы: ${count}` }));
  return entries.length ? addGglDonorsToBlacklist(entries, now, store) : [];
}

/**
 * Rechecks a small batch of paid placements: each live link at most once per 30 days, a
 * failing one daily until confirmed. Confirmed problems (gone / nofollow / noindex twice in a
 * row, page errors three times) alert admins once per streak and blacklist the donor.
 * Returns the number of admin alerts sent.
 */
export async function recheckLiveGglLinks(now: Date = new Date(), deps: LinkRecheckDeps = {}): Promise<number> {
  const store = deps.store ?? platformSettingStore();
  const checkLink = deps.checkLink ?? checkGglLiveLink;
  const notifyAdmins = deps.notifyAdmins ?? notifyPlatformAdmin;
  const batchSize = deps.batchSize ?? 5;

  await blacklistRepeatedlyRejectedDonors(now, deps).catch((error: unknown) => {
    console.error("[ggl-watch] rejected donor blacklist failed:", error instanceof Error ? error.message : "unknown");
  });

  const states = new Map((await store.list("ggl:link-recheck:")).map(item => [item.key.slice("ggl:link-recheck:".length), parseSettingJson<LinkRecheckState>(item.value)]));
  const due = (await (deps.findPaidOrders ?? defaultFindPaidOrders)()).filter(order => {
    const state = states.get(order.id);
    if (!state?.checkedAt) return true;
    const interval = state.failures > 0 && !state.alerted ? GGL_LINK_RETRY_INTERVAL_MS : GGL_LINK_RECHECK_INTERVAL_MS;
    return now.getTime() - Date.parse(state.checkedAt) >= interval;
  }).slice(0, batchSize);

  const results = await Promise.all(due.map(async order => {
    const previous = states.get(order.id);
    const problem = await checkLink(order).catch((): GglLinkProblem => "error");
    const failures = problem ? (previous?.failures ?? 0) + 1 : 0;
    let alerted = problem ? previous?.alerted === true : false;
    let sent = false;
    if (problem && !alerted && failures >= PROBLEM_THRESHOLD[problem]) {
      const label = GGL_LINK_PROBLEM_LABELS[problem];
      await addGglDonorsToBlacklist([{ domain: order.donorDomain, reason: `Проверка ссылки: ${label}` }], now, store).catch(() => []);
      sent = await notifyAdmins(formatAdminAlert({
        icon: "🚨",
        title: "Купленная ссылка потеряна",
        subtitle: order.gglReviewId ? `GoGetLinks · обзор #${order.gglReviewId}` : "GoGetLinks",
        fields: [
          ["🌐", "Площадка", escapeHtml(order.donorDomain)],
          ["❗", "Проблема", `${label} (проверок подряд: ${failures})`],
          ["📄", "Публикация", `<a href="${escapeHtml(order.publishedUrl)}">открыть статью</a>`],
        ],
        note: "Донор добавлен в чёрный список: новые слоты его не используют. Напишите вебмастеру или оформите претензию в GoGetLinks.",
        action: { label: "Открыть закупку ссылок", url: order.gglReviewId ? `${linksAdminUrl()}?review=${order.gglReviewId}` : linksAdminUrl() },
      }), { kind: "ggl-link-lost", dedupeKey: `link-lost:${order.id}:${problem}` }).catch(() => false);
      alerted = true;
    }
    const state: LinkRecheckState = { checkedAt: now.toISOString(), failures, problem, alerted };
    await store.set(`ggl:link-recheck:${order.id}`, JSON.stringify(state));
    return sent;
  }));
  return results.filter(Boolean).length;
}

// ── Step 5: overdue reminders to webmasters ───────────────────────────────────

export interface GglWaitingOrder {
  id: string;
  gglReviewId: number | null;
  donorDomain: string;
  status: string;
  waitingSince: Date;
  threadId: string | null;
}

interface ReminderState {
  remindedAt?: string;
  reminderFailures?: number;
  escalatedAt?: string;
}

export interface WebmasterReminderDeps {
  store?: GglSettingStore;
  findWaitingOrders?: () => Promise<GglWaitingOrder[]>;
  sendReminder?: (input: { threadId: string; body: string; idempotencyKey: string }) => Promise<void>;
  notifyAdmins?: GglWatchNotify;
  reminderDays?: number;
  escalateDays?: number;
  batchSize?: number;
}

export const GGL_WAITING_STATUSES = ["pending_webmaster", "in_progress"] as const;

export function buildGglReminderText(order: Pick<GglWaitingOrder, "gglReviewId" | "donorDomain">): string {
  return [
    "Здравствуйте!",
    `Подскажите, пожалуйста, как продвигается размещение по нашей заявке${order.gglReviewId ? ` #${order.gglReviewId}` : ""} на ${order.donorDomain}?`,
    "Если нужны уточнения по тексту или ссылке — напишите, с радостью поможем. Спасибо!",
  ].join("\n");
}

async function defaultFindWaitingOrders(): Promise<GglWaitingOrder[]> {
  const orders = await db.gglOrder.findMany({
    where: { status: { in: [...GGL_WAITING_STATUSES] }, campaign: { isWesetup: true } },
    select: {
      id: true, gglReviewId: true, donorDomain: true, status: true, approvedAt: true, createdAt: true,
      threads: { select: { id: true }, orderBy: { lastMessageAt: "desc" }, take: 1 },
    },
  });
  if (!orders.length) return [];
  // A revision request restarts the webmaster's clock.
  const revisions = await db.auditLog.findMany({
    where: { entity: "GglOrder", action: "ggl.order.request_revision", entityId: { in: orders.map(order => order.id) } },
    select: { entityId: true, createdAt: true },
  });
  const lastRevision = new Map<string, number>();
  for (const row of revisions) if (row.entityId) lastRevision.set(row.entityId, Math.max(lastRevision.get(row.entityId) ?? 0, row.createdAt.getTime()));
  return orders.map(order => ({
    id: order.id, gglReviewId: order.gglReviewId, donorDomain: order.donorDomain, status: order.status,
    waitingSince: new Date(Math.max((order.approvedAt ?? order.createdAt).getTime(), lastRevision.get(order.id) ?? 0)),
    threadId: order.threads[0]?.id ?? null,
  }));
}

/**
 * Sends ONE polite reminder through the webmaster chat when an order has waited for the
 * webmaster longer than `reminderDays` (GoGetLinks deadlines are not stored, so 7 days), and
 * after `escalateDays` (14) suggests to admins to cancel it. Never cancels anything itself.
 * Returns the number of admin alerts sent.
 */
export async function remindOverdueGglWebmasters(now: Date = new Date(), deps: WebmasterReminderDeps = {}): Promise<number> {
  const store = deps.store ?? platformSettingStore();
  const notifyAdmins = deps.notifyAdmins ?? notifyPlatformAdmin;
  const sendReminder = deps.sendReminder ?? (async (input: { threadId: string; body: string; idempotencyKey: string }) => {
    await replyToGglThread({ ...input, user: SYSTEM_USER });
  });
  const reminderMs = (deps.reminderDays ?? 7) * DAY_MS;
  const escalateMs = (deps.escalateDays ?? 14) * DAY_MS;
  const batchSize = deps.batchSize ?? 3;

  let reminders = 0, alerts = 0;
  for (const order of await (deps.findWaitingOrders ?? defaultFindWaitingOrders)()) {
    const waitedMs = now.getTime() - order.waitingSince.getTime();
    if (waitedMs < reminderMs) continue;
    const key = `ggl:webmaster-reminder:${order.id}`;
    const raw = await store.get(key);
    const state = parseSettingJson<ReminderState>(raw) ?? {};
    let next: ReminderState = { ...state };

    if (!state.remindedAt && order.threadId && (state.reminderFailures ?? 0) < 3 && reminders < batchSize) {
      reminders++;
      try {
        await sendReminder({ threadId: order.threadId, body: buildGglReminderText(order), idempotencyKey: `ggl-reminder:${order.id}` });
        next = { ...next, remindedAt: now.toISOString() };
      } catch (error) {
        console.error("[ggl-watch] webmaster reminder failed:", error instanceof Error ? error.message : "unknown");
        next = { ...next, reminderFailures: (state.reminderFailures ?? 0) + 1 };
      }
    }

    if (waitedMs >= escalateMs && !state.escalatedAt) {
      const days = Math.floor(waitedMs / DAY_MS);
      const sent = await notifyAdmins(formatAdminAlert({
        icon: "⏰",
        title: "Вебмастер не выполняет заказ",
        subtitle: order.gglReviewId ? `GoGetLinks · обзор #${order.gglReviewId}` : "GoGetLinks",
        fields: [
          ["🌐", "Площадка", escapeHtml(order.donorDomain)],
          ["📅", "Ждём", `${days} дн.`],
          ["💬", "Напоминание", next.remindedAt ? "отправлено" : "не отправлено (нет чата)"],
        ],
        note: "Предлагаем отменить заказ в GoGetLinks и выбрать другого донора. Автоматически ничего не отменяется.",
        action: { label: "Открыть закупку ссылок", url: order.gglReviewId ? `${linksAdminUrl()}?review=${order.gglReviewId}` : linksAdminUrl() },
      }), { kind: "ggl-webmaster-overdue", dedupeKey: `overdue:${order.id}` }).catch(() => false);
      if (sent) { alerts++; next = { ...next, escalatedAt: now.toISOString() }; }
    }

    const serialized = JSON.stringify(next);
    if (serialized !== (raw ?? "{}")) await store.set(key, serialized);
  }
  return alerts;
}
