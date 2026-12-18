/**
 * «Отдача» купленных ссылок GoGetLinks: сводка по целевым страницам
 * (сколько ссылок, сколько потрачено, как сдвинулись позиции Topvisor).
 *
 * Чистый модуль без БД и сети — сервер собирает входные данные в
 * `gogetlinks-roi.server.ts`. Если позицию нельзя надёжно сопоставить,
 * возвращаем `null` («нет данных»), а не подставляем числа.
 */
import { normalizeWesetupPath, parseSafePosition } from "@/lib/seo/gogetlinks-planner";

/** Ссылок на страницу, после которых отсутствие роста позиций — повод проверить контент. */
export const ROI_NOT_HELPING_MIN_LINKS = 3;

const INACTIVE_ORDER_STATUSES = new Set(["rejected", "failed", "cancelled"]);

export type RoiEngine = "yandex" | "google";

export interface RoiOrderInput {
  id: string;
  gglReviewId: number | null;
  donorDomain: string;
  targetUrl: string;
  anchor: string;
  priceRub: number;
  status: string;
  publishedUrl: string | null;
  /** ISO-дата оплаты, если есть. */
  paidAt: string | null;
  /** ISO-дата создания заявки. */
  createdAt: string;
  /** Ключевая фраза слота планировщика, по которому куплена ссылка. */
  slotTargetKeyword?: string | null;
  /** `GglPlannedSlot.topvisorPosSnapshot` — `{ yandexPos, googlePos }` на момент подготовки слота. */
  slotPosSnapshot?: unknown;
  /** Ключевая фраза статьи (`GglArticle.targetKeyword`). */
  articleTargetKeyword?: string | null;
}

/** Совместимо с `PositionRow` из `@/lib/topvisor`. */
export interface RoiPositionRow {
  phrase: string;
  byDate: Record<string, { position: number | null; url: string | null }>;
}

export interface RoiEnginePositions {
  before: number | null;
  beforeSource: "snapshot" | "history" | null;
  /** YYYY-MM-DD для истории Topvisor; для снимка — дата подготовки неизвестна, берём дату заказа. */
  beforeDate: string | null;
  now: number | null;
  nowDate: string | null;
  /** Рост позиции = положительное число (из 17-го в 8-е — это +9). */
  delta: number | null;
}

export interface RoiPageOrder {
  id: string;
  gglReviewId: number | null;
  donorDomain: string;
  anchor: string;
  priceRub: number;
  status: string;
  publishedUrl: string | null;
  placedAt: string;
  counted: boolean;
}

export interface RoiPage {
  /** Нормализованный путь wesetup.ru (`/zhurnal-haccp`) или исходный URL для чужих доменов. */
  pageKey: string;
  targetUrl: string;
  isWesetupPage: boolean;
  linksCount: number;
  spendRub: number;
  costPerLinkRub: number | null;
  firstPlacedAt: string | null;
  lastPlacedAt: string | null;
  matchedPhrases: string[];
  positions: Record<RoiEngine, RoiEnginePositions>;
  /** Поисковик, по которому считается основная дельта (Яндекс, если по нему есть данные). */
  primaryEngine: RoiEngine | null;
  primaryDelta: number | null;
  /** ≥3 ссылок, а позиции не выросли. */
  linksNotHelping: boolean;
  orders: RoiPageOrder[];
}

export interface RoiReport {
  pages: RoiPage[];
  totals: {
    pages: number;
    linksCount: number;
    spendRub: number;
    notHelpingPages: number;
  };
}

export function isCountedRoiLink(order: Pick<RoiOrderInput, "status" | "publishedUrl">): boolean {
  if (INACTIVE_ORDER_STATUSES.has(order.status)) return false;
  if (order.status === "paid") return true;
  return Boolean(order.publishedUrl && order.publishedUrl.trim());
}

export function roiPageKey(targetUrl: string): { key: string; isWesetupPage: boolean } {
  const path = normalizeWesetupPath(targetUrl);
  if (path) return { key: path, isWesetupPage: true };
  return { key: String(targetUrl ?? "").trim().toLowerCase(), isWesetupPage: false };
}

export function normalizeRoiPhrase(raw: string | null | undefined): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\s+/g, " ");
}

export function parseRoiPosSnapshot(raw: unknown): Record<RoiEngine, number | null> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { yandex: null, google: null };
  }
  const rec = raw as Record<string, unknown>;
  const pick = (value: unknown) =>
    typeof value === "number" || typeof value === "string" ? parseSafePosition(value) : null;
  return { yandex: pick(rec.yandexPos), google: pick(rec.googlePos) };
}

/**
 * Дельта позиции: `before - now`. Положительная — страница поднялась.
 * Если любой конец неизвестен (не в выдаче / нет данных) — `null`.
 */
export function computePositionDelta(before: number | null, now: number | null): number | null {
  if (before === null || now === null) return null;
  if (!Number.isFinite(before) || !Number.isFinite(now) || before <= 0 || now <= 0) return null;
  return before - now;
}

function dayOf(iso: string): string {
  return iso.slice(0, 10);
}

/**
 * Лучшая (минимальная) позиция по фразам страницы.
 * Ячейка считается относящейся к странице, если Topvisor вернул на неё
 * релевантный URL этой страницы или фраза совпадает с ключом слота/статьи.
 * Для каждой фразы берём самую свежую дату с позицией в окне
 * (`after < date <= until`).
 */
export function bestPagePosition(
  rows: readonly RoiPositionRow[],
  pagePath: string,
  phrases: ReadonlySet<string>,
  window: { after?: string | null; until?: string | null },
): { position: number | null; date: string | null } {
  let bestPos: number | null = null;
  let bestDate: string | null = null;
  for (const row of rows) {
    const phraseMatches = phrases.has(normalizeRoiPhrase(row.phrase));
    const dates = Object.keys(row.byDate).sort().reverse();
    for (const date of dates) {
      if (window.until && date > window.until) continue;
      if (window.after && date <= window.after) break;
      const cell = row.byDate[date];
      if (!cell || cell.position === null) continue;
      const urlMatches = normalizeWesetupPath(cell.url) === pagePath;
      if (!urlMatches && !phraseMatches) continue;
      const pos = parseSafePosition(cell.position);
      if (pos === null) continue;
      if (bestPos === null || pos < bestPos) {
        bestPos = pos;
        bestDate = date;
      } else if (pos === bestPos && bestDate !== null && date > bestDate) {
        bestDate = date;
      }
      break; // только самая свежая дата этой фразы в окне
    }
  }
  return { position: bestPos, date: bestDate };
}

function previousDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function computeEnginePositions(input: {
  engine: RoiEngine;
  rows: readonly RoiPositionRow[] | null;
  pagePath: string | null;
  phrases: ReadonlySet<string>;
  countedOrders: readonly RoiOrderInput[];
  firstPlacedDay: string | null;
}): RoiEnginePositions {
  const empty: RoiEnginePositions = {
    before: null,
    beforeSource: null,
    beforeDate: null,
    now: null,
    nowDate: null,
    delta: null,
  };
  if (!input.firstPlacedDay) return empty;

  // 1. «До»: снимок планировщика с самого раннего заказа, где он есть.
  let before: number | null = null;
  let beforeSource: RoiEnginePositions["beforeSource"] = null;
  let beforeDate: string | null = null;
  const ordered = [...input.countedOrders].sort((a, b) =>
    placedAtOf(a).localeCompare(placedAtOf(b)),
  );
  for (const order of ordered) {
    const snap = parseRoiPosSnapshot(order.slotPosSnapshot)[input.engine];
    if (snap !== null) {
      before = snap;
      beforeSource = "snapshot";
      beforeDate = dayOf(placedAtOf(order));
      break;
    }
  }

  // 2. Иначе — история Topvisor строго до дня первой ссылки.
  if (before === null && input.rows && input.pagePath) {
    const hist = bestPagePosition(input.rows, input.pagePath, input.phrases, {
      until: previousDay(input.firstPlacedDay),
    });
    if (hist.position !== null) {
      before = hist.position;
      beforeSource = "history";
      beforeDate = hist.date;
    }
  }

  // «Сейчас»: свежий съём, но только после первой ссылки — иначе сравнивать не с чем.
  let now: number | null = null;
  let nowDate: string | null = null;
  if (input.rows && input.pagePath) {
    const current = bestPagePosition(input.rows, input.pagePath, input.phrases, {
      after: input.firstPlacedDay,
    });
    now = current.position;
    nowDate = current.date;
  }

  return {
    before,
    beforeSource,
    beforeDate,
    now,
    nowDate,
    delta: computePositionDelta(before, now),
  };
}

function placedAtOf(order: Pick<RoiOrderInput, "paidAt" | "createdAt">): string {
  return order.paidAt ?? order.createdAt;
}

export function buildRoiReport(input: {
  orders: readonly RoiOrderInput[];
  /** `null` — Topvisor не настроен или не ответил. */
  yandexRows: readonly RoiPositionRow[] | null;
  googleRows: readonly RoiPositionRow[] | null;
}): RoiReport {
  const groups = new Map<
    string,
    { targetUrl: string; isWesetupPage: boolean; orders: RoiOrderInput[] }
  >();
  for (const order of input.orders) {
    if (!order.targetUrl || !order.targetUrl.trim()) continue;
    const { key, isWesetupPage } = roiPageKey(order.targetUrl);
    if (!key) continue;
    const group = groups.get(key) ?? { targetUrl: order.targetUrl.trim(), isWesetupPage, orders: [] };
    group.orders.push(order);
    groups.set(key, group);
  }

  const pages: RoiPage[] = [];
  for (const [pageKey, group] of groups) {
    const counted = group.orders.filter(isCountedRoiLink);
    if (counted.length === 0) continue;

    const spendRub = Math.round(counted.reduce((sum, o) => sum + (Number.isFinite(o.priceRub) ? o.priceRub : 0), 0) * 100) / 100;
    const placedDates = counted.map(placedAtOf).sort();
    const firstPlacedAt = placedDates[0] ?? null;
    const lastPlacedAt = placedDates[placedDates.length - 1] ?? null;

    const phraseSet = new Set<string>();
    const phraseLabels: string[] = [];
    for (const order of group.orders) {
      for (const raw of [order.slotTargetKeyword, order.articleTargetKeyword]) {
        const norm = normalizeRoiPhrase(raw);
        if (norm && !phraseSet.has(norm)) {
          phraseSet.add(norm);
          phraseLabels.push(String(raw).trim());
        }
      }
    }

    const pagePath = group.isWesetupPage ? pageKey : null;
    const firstPlacedDay = firstPlacedAt ? dayOf(firstPlacedAt) : null;
    const positions: Record<RoiEngine, RoiEnginePositions> = {
      yandex: computeEnginePositions({
        engine: "yandex",
        rows: input.yandexRows,
        pagePath,
        phrases: phraseSet,
        countedOrders: counted,
        firstPlacedDay,
      }),
      google: computeEnginePositions({
        engine: "google",
        rows: input.googleRows,
        pagePath,
        phrases: phraseSet,
        countedOrders: counted,
        firstPlacedDay,
      }),
    };

    const primaryEngine: RoiEngine | null =
      positions.yandex.delta !== null ? "yandex" : positions.google.delta !== null ? "google" : null;
    const primaryDelta = primaryEngine ? positions[primaryEngine].delta : null;

    const orders: RoiPageOrder[] = [...group.orders]
      .sort((a, b) => placedAtOf(b).localeCompare(placedAtOf(a)))
      .map((o) => ({
        id: o.id,
        gglReviewId: o.gglReviewId,
        donorDomain: o.donorDomain,
        anchor: o.anchor,
        priceRub: o.priceRub,
        status: o.status,
        publishedUrl: o.publishedUrl,
        placedAt: placedAtOf(o),
        counted: isCountedRoiLink(o),
      }));

    pages.push({
      pageKey,
      targetUrl: group.targetUrl,
      isWesetupPage: group.isWesetupPage,
      linksCount: counted.length,
      spendRub,
      costPerLinkRub: counted.length > 0 ? Math.round((spendRub / counted.length) * 100) / 100 : null,
      firstPlacedAt,
      lastPlacedAt,
      matchedPhrases: phraseLabels,
      positions,
      primaryEngine,
      primaryDelta,
      linksNotHelping:
        counted.length >= ROI_NOT_HELPING_MIN_LINKS && primaryDelta !== null && primaryDelta <= 0,
      orders,
    });
  }

  pages.sort((a, b) => b.spendRub - a.spendRub || b.linksCount - a.linksCount || a.pageKey.localeCompare(b.pageKey));

  return {
    pages,
    totals: {
      pages: pages.length,
      linksCount: pages.reduce((s, p) => s + p.linksCount, 0),
      spendRub: Math.round(pages.reduce((s, p) => s + p.spendRub, 0) * 100) / 100,
      notHelpingPages: pages.filter((p) => p.linksNotHelping).length,
    },
  };
}
