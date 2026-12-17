import { db } from "@/lib/db";
import { decimalToNumber } from "@/lib/seo/gogetlinks-sync.server";
import {
  articleBodyFingerprint,
  computeSlotPreflight,
  type SlotPreflight,
} from "@/lib/seo/gogetlinks-preflight";

const ACTIVE_DONOR_ORDER_STATUSES = ["sending", "pending_webmaster", "in_progress", "on_check", "needs_replacement"];
const DEAD_ORDER_STATUSES = new Set(["rejected", "failed", "cancelled"]);
export const GGL_DONOR_BLACKLIST_KEY = "ggl:donor-blacklist";

type PreflightClient = Pick<typeof db, "gglPlannedSlot" | "gglOrder" | "gglAccount" | "gglCampaign" | "platformSetting">;

/** Domains from the blacklist setting; tolerant of a missing or malformed value. */
export async function readGglDonorBlacklist(client: Pick<typeof db, "platformSetting"> = db): Promise<Set<string>> {
  const row = await client.platformSetting.findUnique({ where: { key: GGL_DONOR_BLACKLIST_KEY } }).catch(() => null);
  if (!row?.value) return new Set();
  try {
    const parsed: unknown = JSON.parse(row.value);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed
        .map((item) => (typeof item === "string" ? item : item && typeof item === "object" && "domain" in item ? String(item.domain) : ""))
        .map((domain) => domain.trim().toLowerCase().replace(/^www\./, ""))
        .filter(Boolean),
    );
  } catch {
    return new Set();
  }
}

/**
 * Preflight for every pending_approval slot of WeSetup plans (or the given ids).
 * One round of queries for the whole list, so the overview stays cheap.
 */
export async function loadGglSlotPreflights(
  opts: { slotIds?: string[] } = {},
  client: PreflightClient = db,
): Promise<Map<string, SlotPreflight>> {
  const slots = await client.gglPlannedSlot.findMany({
    where: {
      status: "pending_approval",
      plan: { campaign: { isWesetup: true } },
      ...(opts.slotIds ? { id: { in: opts.slotIds } } : {}),
    },
    select: {
      id: true,
      status: true,
      donorSiteId: true,
      donorDomain: true,
      targetUrl: true,
      anchor: true,
      placementFormat: true,
      maxPriceRub: true,
      estimatedPriceRub: true,
      donorMetricsJson: true,
      articleId: true,
      article: { select: { id: true, bodyHtml: true, gglArticleId: true } },
      plan: { select: { campaign: { select: { id: true, state: true } } } },
    },
  });
  const result = new Map<string, SlotPreflight>();
  if (!slots.length) return result;

  const [account, orders, blacklist] = await Promise.all([
    client.gglAccount.findFirst({ orderBy: { createdAt: "asc" }, select: { availableRub: true } }),
    client.gglOrder.findMany({
      where: { campaign: { isWesetup: true } },
      select: {
        status: true,
        donorDomain: true,
        plannedSlotId: true,
        articleId: true,
        article: { select: { bodyHtml: true, gglArticleId: true } },
      },
    }),
    readGglDonorBlacklist(client),
  ]);

  const usedBodies = new Map<string, string>();
  const usedGglIds = new Map<number, string>();
  const usedArticleIds = new Map<string, string>();
  const busyDonors = new Set<string>();
  for (const order of orders) {
    if (ACTIVE_DONOR_ORDER_STATUSES.includes(order.status)) busyDonors.add(order.donorDomain.toLowerCase());
    if (DEAD_ORDER_STATUSES.has(order.status)) continue;
    if (order.articleId) usedArticleIds.set(order.articleId, order.donorDomain);
    if (order.article?.bodyHtml) usedBodies.set(articleBodyFingerprint(order.article.bodyHtml), order.donorDomain);
    if (order.article?.gglArticleId) usedGglIds.set(order.article.gglArticleId, order.donorDomain);
  }
  const ownOrderSlots = new Set(orders.flatMap((o) => (o.plannedSlotId ? [o.plannedSlotId] : [])));

  for (const slot of slots) {
    const article = slot.article;
    const usedOn = article
      ? usedArticleIds.get(article.id) ??
        (article.gglArticleId ? usedGglIds.get(article.gglArticleId) : undefined) ??
        usedBodies.get(articleBodyFingerprint(article.bodyHtml))
      : undefined;
    const domain = slot.donorDomain?.toLowerCase().replace(/^www\./, "") ?? null;
    result.set(
      slot.id,
      computeSlotPreflight({
        slot,
        article: article ? { bodyHtml: article.bodyHtml } : null,
        availableRub: account ? decimalToNumber(account.availableRub) : null,
        campaignState: slot.plan.campaign.state,
        publishedElsewhere: usedOn && !ownOrderSlots.has(slot.id) ? { donorDomain: usedOn } : null,
        donorBusy: Boolean(slot.donorDomain && busyDonors.has(slot.donorDomain.toLowerCase())),
        donorBlacklisted: Boolean(domain && blacklist.has(domain)),
      }),
    );
  }
  return result;
}
