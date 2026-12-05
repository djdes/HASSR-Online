import { BRAND_COLORS as C, BRAND_CONTENT_TOP, BRAND_PAGE, PT, type TextStyle } from "@/lib/brand-docs/pdf-kit";

import type { ProposalContent } from "./content";
import type { ProposalDesign } from "./design";
import {
  bottomDisclaimer,
  fitProposalSheet,
  ladderTiles,
  senderBlock,
  type PdfSheet,
  type ProposalPdfRender,
  type SheetFrame,
  type SheetQr,
} from "./pdf-sheet";
import type { ProposalFaqSheet } from "./sheets";

/**
 * КП «Вопросы и ответы» (2026-12-05, утверждённый эскиз): заголовок «6 вопросов
 * перед подключением», карточки вопросов по две в ряд с номерами, «Сколько
 * стоит?» таблицей (или лесенкой плиток для сети), «Как начать?» маршрутом
 * по горизонтали; внизу — подпись и QR 24 мм. Тексты — из `content.sheet`.
 */

const X = BRAND_PAGE.side;
const W = BRAND_PAGE.contentW;
const R = X + W;
const QR_SIZE = 24;
const CARD_GAP_X = 4.5;

export function renderFaqPdf(content: ProposalContent): ProposalPdfRender {
  const sheet = content.sheet;
  if (sheet?.kind !== "faq") throw new Error("renderFaqPdf: лист не «Вопросы и ответы»");
  const d = content.design;
  return fitProposalSheet({
    content,
    title: `Коммерческое предложение WeSetup — ${d.planName}`,
    // Запас — перед вступлением, перед карточками, перед ценой и перед «Как начать?».
    gaps: 4,
    maxExtra: 14,
    compose: (p, extra) => composeFaq(p, sheet, d, extra),
  });
}

function composeFaq(p: PdfSheet, sh: ProposalFaqSheet, d: ProposalDesign, extra: number): SheetFrame {
  const zone = bottomZone(p, d);

  const metaSt = p.style(9.5, "regular", C.muted);
  let y = BRAND_CONTENT_TOP + p.ascent(metaSt);
  p.text(sh.date, R, y, metaSt, "right", "flow-date");
  y = p.para(sh.kicker, X, y, W - p.width(sh.date, metaSt) - 6, metaSt, 1.3, "flow-kicker");
  const titleSt = p.style(22, "semibold");
  y = p.para(sh.title, X, p.below(y, metaSt, 5.2, titleSt), W, titleSt, 1.15, "flow-title");
  const subSt = p.style(15, "semibold", C.indigoDeep);
  y = p.para(sh.subtitle, X, p.below(y, titleSt, 2, subSt), W, subSt, 1.2, "flow-subtitle");
  let prev: TextStyle = subSt;
  if (sh.addressee) {
    const addrSt = p.style(9.5, "regular", C.muted);
    y = p.para(sh.addressee, X, p.below(y, prev, 2.1, addrSt), W, addrSt, 1.35, "flow-addressee");
    prev = addrSt;
  }
  const introSt = p.style(10.5, "regular", C.ink2);
  y = p.para(sh.intro, X, p.below(y, prev, 5.3, introSt) + extra, W, introSt, 1.5, "flow-intro");

  // Вопросы — карточки по две в ряд; высота ряда — по большему ответу.
  const cw = (W - CARD_GAP_X) / 2;
  let rowTop = y + p.descent(introSt) + p.gap(5) + extra;
  let edge = rowTop;
  for (let i = 0; i < sh.questions.length; i += 2) {
    const pair = sh.questions.slice(i, i + 2);
    const top = rowTop;
    const bottom = Math.max(...pair.map((item, k) => p.measure((dry) => card(dry, item, i + k + 1, X + k * (cw + CARD_GAP_X), top, cw))));
    pair.forEach((item, k) => {
      const cx = X + k * (cw + CARD_GAP_X);
      p.fill(cx, top, cw, bottom - top, C.tint, 3, "flow-card");
      card(p, item, i + k + 1, cx, top, cw);
    });
    edge = bottom;
    rowTop = bottom + p.gap(3.5);
  }

  // Сколько стоит.
  const headSt = p.style(11.5, "semibold");
  let hb = p.para(sh.price.title, X, edge + p.gap(5.4) + extra + p.ascent(headSt), W, headSt, 1.2, "flow-price-title");
  edge = hb + p.descent(headSt);
  if (sh.price.ladder) {
    const capSt = p.style(9, "regular", C.muted);
    const capLast = p.para(sh.price.ladder.caption, X, edge + p.gap(2.4) + p.ascent(capSt), W, capSt, 1.3, "flow-ladder-caption");
    edge = ladderTiles(p, sh.price.ladder, capLast + p.descent(capSt) + p.gap(2.4));
  } else if (sh.price.table) {
    edge = priceTable(p, sh.price.table, edge + p.gap(3.2));
  }
  let base = edge;
  let last: TextStyle | null = null;
  for (const [value, st, what] of [
    [sh.price.network, p.style(10, "semibold"), "flow-price-network"],
    [[sh.price.note, sh.validUntil].filter(Boolean).join(" "), p.style(8, "regular", C.muted), "flow-price-note"],
    [sh.discountNote, p.style(8, "regular", C.indigoDeep), "flow-price-discount"],
    [sh.extras, p.style(8, "regular", C.muted), "flow-extras"],
  ] as const) {
    if (!value) continue;
    base = p.para(value, X, last ? p.below(base, last, 1, st) : base + p.gap(3.2) + p.ascent(st), W, st, 1.35, what);
    last = st;
  }
  edge = last ? base + p.descent(last) : base;

  // Как начать — маршрут по горизонтали.
  hb = p.para(sh.steps.title, X, edge + p.gap(5.2) + extra + p.ascent(headSt), W, headSt, 1.2, "flow-steps-title");
  route(p, sh.steps.items, hb + p.descent(headSt) + p.gap(3.5) + 1.48);

  return { bottom: p.bottomOf("flow-"), limit: zone.top - p.gap(6), qr: zone.qr };
}

/** Карточка вопроса: номер в кружке, вопрос, ответ. Возвращает низ карточки. */
function card(p: PdfSheet, item: { q: string; a: string }, number: number, cx: number, top: number, cw: number): number {
  const pad = Math.max(2.6, p.gap(4.4));
  const qSt = p.style(10.5, "semibold");
  const aSt = p.style(9.3, "regular", C.ink2);
  const numSt = p.style(8, "semibold", C.white);
  const r = 2.2 * (qSt.size / 10.5);
  const ncx = cx + pad + r;
  const ncy = top + pad + r;
  p.circle(ncx, ncy, r, C.indigo, "flow-card-number");
  p.text(String(number), ncx, ncy + numSt.size * PT * 0.35, numSt, "center", "flow-card-number");
  const qx = ncx + r + 2.1;
  const qLast = p.para(item.q, qx, ncy + qSt.size * PT * 0.35, cx + cw - pad - qx, qSt, 1.25, "flow-card-q");
  const aLast = p.para(item.a, cx + pad, p.below(qLast, qSt, 2.5, aSt), cw - 2 * pad, aSt, 1.4, "flow-card-a");
  return aLast + p.descent(aSt) + p.gap(3.4);
}

/** «Как платить / В месяц / Экономия / К оплате» тонкими линиями; выгодная строка — индиго. Возвращает низ. */
function priceTable(p: PdfSheet, table: NonNullable<ProposalFaqSheet["price"]["table"]>, top: number): number {
  const cols = [X, X + 92, X + 124, R];
  const headSt = p.style(7.5, "regular", C.muted);
  const hb = top + p.ascent(headSt);
  table.columns.forEach((label, index) => {
    const x = index === 0 ? X : index === 3 ? R : cols[index] - 2;
    p.text(label, x, hb, headSt, index === 0 ? "left" : "right", "flow-table-head");
  });
  let y = hb + p.descent(headSt) + p.gap(1.2);
  p.hline(X, y, R, C.ink, 0.3, "flow-table-line");
  const cell = p.style(9.5);
  for (const row of table.rows) {
    const weight = row.best ? "semibold" : "regular";
    const base = y + p.gap(2.8) + p.ascent(cell);
    p.text(row.label, X, base, p.style(9.5, weight), "left", "flow-table-cell");
    p.text(row.monthly, cols[1] - 2, base, p.style(9.5, weight, row.best ? C.indigoDeep : C.ink), "right", "flow-table-cell");
    p.text(row.saving, cols[2] - 2, base, p.style(9.5, weight, row.best ? C.indigoDeep : C.faint), "right", "flow-table-cell");
    p.text(row.total, R, base, p.style(9.5, "semibold"), "right", "flow-table-cell");
    y = base + p.descent(cell) + p.gap(1.8);
    p.hline(X, y, R, C.border, 0.25, "flow-table-line");
  }
  return y;
}

/** Четыре шага по горизонтали: точечная линия, кольца (первое залито), «Шаг N», заголовок и пояснение. */
function route(p: PdfSheet, items: ProposalFaqSheet["steps"]["items"], ry: number): void {
  const sw = W / items.length;
  p.dotted(X + 4, ry, R - sw + 1.5, "flow-route");
  items.forEach((item, index) => {
    const sx = X + index * sw;
    p.node(sx + 1.5, ry, index === 0, "flow-route-node");
    const labelSt = p.style(7.5, "regular", index === 0 ? C.indigo : C.muted);
    const lb = ry + 1.48 + p.gap(2.4) + p.ascent(labelSt);
    p.text(`Шаг ${index + 1}`, sx, lb, labelSt, "left", "flow-step-label");
    const titleSt = p.style(9.5, "semibold");
    const tb = p.para(item.title, sx, p.below(lb, labelSt, 1.35, titleSt), sw - 4, titleSt, 1.2, "flow-step-title");
    const textSt = p.style(8.5, "regular", C.muted);
    p.para(item.text, sx, p.below(tb, titleSt, 1.25, textSt), sw - 4, textSt, 1.3, "flow-step-text");
  });
}

/** Нижняя зона: линия, подпись с «С уважением,», QR 24 мм с подписью; строка «не является офертой» — у самого низа. */
function bottomZone(p: PdfSheet, d: ProposalDesign): { top: number; qr: SheetQr } {
  const discTop = bottomDisclaimer(p, d.disclaimer);
  const height = p.measure((dry) => zoneContent(dry, d, 0).bottom);
  const top = discTop - p.gap(3) - height;
  p.zone(top);
  return { top, qr: zoneContent(p, d, top).qr };
}

function zoneContent(p: PdfSheet, d: ProposalDesign, top: number): { bottom: number; qr: SheetQr } {
  p.hline(X, top, R, C.border2, 0.25, "zone-line");
  const qx = R - QR_SIZE;
  const qy = top + p.gap(4.5);
  const qr = p.qr(d.contact.qrUrl, qx, qy, QR_SIZE);
  const capSt = p.style(8, "regular", C.muted);
  const capBase = qy + QR_SIZE + p.gap(1.6) + p.ascent(capSt);
  p.text(d.contact.qrCaption, R, capBase, capSt, "right", "qr-caption");
  const senderBottom = senderBlock(p, d, X, top + p.gap(5), qx - 8 - X, "С уважением,");
  return { bottom: Math.max(senderBottom, capBase + p.descent(capSt)), qr };
}
