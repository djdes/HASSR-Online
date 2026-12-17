import { db } from "@/lib/db";
import { decimalToNumber } from "@/lib/seo/gogetlinks-sync.server";
import { buildRoiReport, type RoiOrderInput, type RoiReport } from "@/lib/seo/gogetlinks-roi";
import { getPositionsHistory, isTopvisorConfigured, type PositionMatrix } from "@/lib/topvisor";

/** Как у /api/root/topvisor/positions: дальше история Topvisor не запрашивается. */
const MAX_HISTORY_DAYS = 180;
/** Запас до первой ссылки, чтобы найти позицию «до». */
const HISTORY_LEAD_DAYS = 30;

export type RoiTopvisorStatus = "ok" | "partial" | "not_configured" | "error";

export interface RoiResponse extends RoiReport {
  topvisor: {
    status: RoiTopvisorStatus;
    dateFrom: string | null;
    dateTo: string | null;
  };
  generatedAt: string;
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Собирает «Отдачу» ссылок: заказы wesetup.ru из БД + история позиций
 * Topvisor (только чтение). GoGetLinks не вызывается.
 */
export async function loadGglRoiReport(now = new Date()): Promise<RoiResponse> {
  const ordersRaw = await db.gglOrder.findMany({
    where: { campaign: { isWesetup: true } },
    select: {
      id: true,
      gglReviewId: true,
      donorDomain: true,
      targetUrl: true,
      anchor: true,
      priceRub: true,
      status: true,
      publishedUrl: true,
      paidAt: true,
      createdAt: true,
      plannedSlot: { select: { targetKeyword: true, topvisorPosSnapshot: true } },
      article: { select: { targetKeyword: true } },
    },
    orderBy: [{ createdAt: "asc" }],
  });

  const orders: RoiOrderInput[] = ordersRaw.map((o) => ({
    id: o.id,
    gglReviewId: o.gglReviewId,
    donorDomain: o.donorDomain,
    targetUrl: o.targetUrl,
    anchor: o.anchor,
    priceRub: decimalToNumber(o.priceRub),
    status: o.status,
    publishedUrl: o.publishedUrl,
    paidAt: o.paidAt ? o.paidAt.toISOString() : null,
    createdAt: o.createdAt.toISOString(),
    slotTargetKeyword: o.plannedSlot?.targetKeyword ?? null,
    slotPosSnapshot: o.plannedSlot?.topvisorPosSnapshot ?? null,
    articleTargetKeyword: o.article?.targetKeyword ?? null,
  }));

  let yandex: PositionMatrix | null = null;
  let google: PositionMatrix | null = null;
  let status: RoiTopvisorStatus = "not_configured";
  let dateFrom: string | null = null;
  let dateTo: string | null = null;

  if (isTopvisorConfigured() && orders.length > 0) {
    const earliest = orders.reduce<Date>((min, o) => {
      const d = new Date(o.paidAt ?? o.createdAt);
      return d < min ? d : min;
    }, now);
    const minFrom = new Date(now.getTime() - MAX_HISTORY_DAYS * 86_400_000);
    const wanted = new Date(earliest.getTime() - HISTORY_LEAD_DAYS * 86_400_000);
    dateFrom = isoDay(wanted < minFrom ? minFrom : wanted);
    dateTo = isoDay(now);

    const [yRes, gRes] = await Promise.allSettled([
      getPositionsHistory({ regionIndex: 1, dateFrom, dateTo }),
      getPositionsHistory({ regionIndex: 2, dateFrom, dateTo }),
    ]);
    yandex = yRes.status === "fulfilled" ? yRes.value : null;
    google = gRes.status === "fulfilled" ? gRes.value : null;
    status = yandex && google ? "ok" : yandex || google ? "partial" : "error";
  }

  const report = buildRoiReport({
    orders,
    yandexRows: yandex?.rows ?? null,
    googleRows: google?.rows ?? null,
  });

  return {
    ...report,
    topvisor: { status, dateFrom, dateTo },
    generatedAt: now.toISOString(),
  };
}
