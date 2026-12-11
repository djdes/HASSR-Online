import {
  BRAND_COLORS as C,
  BRAND_CONTENT_BOTTOM,
  BRAND_CONTENT_TOP,
  BRAND_PAGE,
  PT,
  brandAsset,
  brandSeller,
  createBrandPdf,
  footerCard,
  letterhead,
  type RGB,
  type TextStyle,
} from "@/lib/brand-docs/pdf-kit";

import type { ProposalContent } from "./content";
import {
  MARGIN_BOTTOM,
  MARGIN_TOP,
  PAGE_H,
  PdfSheet,
  ProposalOverflowError,
  SHEET_MIN_SCALE,
  bottomDisclaimer,
  type ProposalPdfRender,
  type SheetQr,
} from "./pdf-sheet";
import {
  SETUP_SALES_EMAIL,
  SETUP_SALES_PHONE,
  SETUP_TRUST_NOTE,
  type ProposalBriefSheet,
  type SetupIcon,
  type SetupIconItem,
  type ProposalColdSheet,
  type ProposalFullSheet,
  type SetupPrices,
  type SetupSigner,
} from "./sheets-setup";
import type { ProposalEmailSheet } from "./sheets-email";

/**
 * КП «Подробная» (два листа), «Краткое» и «Холодная рассылка» (по листу) —
 * 2026-12-10, в стиле «Письма»: бланк в две строки вровень со знаком (краткое
 * наименование; ИНН, телефон, сайт), дата и «Коммерческое предложение» слева,
 * адресат справа, разделы с чертой индиго, пункты с иконками, цены плитками в
 * строку (зачёркнутая цена прайса и разница в процентах), подпись руководителя
 * с фото в кружке, факсимиле и QR. Тексты — `sheets-setup.ts`.
 *
 * Вёрстка — та же, что у остальных листов (`PdfSheet`): сухой проход мерит,
 * не влезло — ступень плотности меньше, влезло с запасом — запас уходит в
 * промежутки между разделами. Ступень общая для всех листов документа.
 */

const X = BRAND_PAGE.side;
const W = BRAND_PAGE.contentW;
const R = X + W;
/** Отступ текста от краёв набора (как у «Письма»). */
const INDENT = 6;
const LX = X + INDENT;
const LW = W - 2 * INDENT;
const ADDRESS_W = 80;
const QR_SIZE = 25;
const PHOTO_R = 11;
const STRIKE: RGB = [194, 65, 65];
/** Печать «ХАССП» в плашке «Разработан при консультации…»: ширина, мм; картинка 120 × 132. */
const SEAL_W = 13;
const TRUST_BORDER: RGB = [223, 227, 255];

type PageFrame = { bottom: number; limit: number; qr: SheetQr | null };
type PageSpec = {
  gaps: number;
  maxExtra: number;
  compose: (p: PdfSheet, extra: number) => PageFrame;
};

// ───────────────────────────── подгонка и бланк ─────────────────────────────

/** Продавец для бланка: краткое наименование и телефон КП (2026-12-11: шапка в две строки, как знак слева). */
function setupSeller(content: ProposalContent) {
  const seller = content.design.seller;
  return brandSeller({
    ...seller,
    nameShort: seller.nameShort?.trim() || seller.nameFull,
    phone: setupPhone(content),
    email: SETUP_SALES_EMAIL,
    site: "wesetup.ru",
  });
}

/** Телефон КП: выбранный в окне (партнёра или отдельный) или телефоны компании. */
function setupPhone(content: ProposalContent): string {
  return content.design.contact.phone?.trim() || SETUP_SALES_PHONE;
}

/** Подвал справа: телефоны (почта и сайт — в шапке). */
function footerLine(content: ProposalContent): string {
  return setupPhone(content).split(/\s*,\s*/).join("  ·  ");
}

function fitSetupPdf(content: ProposalContent, title: string, pages: PageSpec[]): ProposalPdfRender {
  const measure = createBrandPdf({ title });
  const dry = (index: number, scale: number, extra: number) => pages[index].compose(new PdfSheet(measure, { draw: false, scale }), extra);
  const fits = (scale: number) =>
    pages.every((_, index) => {
      const frame = dry(index, scale, 0);
      return frame.bottom <= frame.limit;
    });

  let scale: number | null = null;
  if (fits(1)) scale = 1;
  else if (fits(SHEET_MIN_SCALE)) {
    let lo = SHEET_MIN_SCALE;
    let hi = 1;
    while (hi - lo > 0.01) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    scale = Math.max(SHEET_MIN_SCALE, Math.floor(lo * 100) / 100);
  }
  if (scale === null) throw new ProposalOverflowError(content.sphere);
  const at = scale;

  const extras = pages.map((page, index) => {
    if (page.gaps <= 0) return 0;
    const base = dry(index, at, 0);
    const extra = Math.max(0, Math.min(page.maxExtra, (base.limit - base.bottom) / page.gaps));
    if (extra <= 0) return 0;
    const spread = dry(index, at, extra);
    return spread.bottom > spread.limit + 1e-6 ? 0 : extra;
  });

  const pdf = createBrandPdf({
    title,
    subject: "СЕТАП — Ваш электронный ХАССП",
  });
  const sheet = new PdfSheet(pdf, { draw: true, scale: at });
  const seller = setupSeller(content);
  let qr: SheetQr | null = null;
  pages.forEach((page, index) => {
    if (index > 0) pdf.doc.addPage();
    letterhead(pdf, seller, { compact: true });
    footerCard(pdf, seller, undefined, footerLine(content));
    sheet.mark(X, MARGIN_TOP, R, MARGIN_TOP + 26, "letterhead");
    sheet.mark(X, PAGE_H - MARGIN_BOTTOM - 7, R, PAGE_H - MARGIN_BOTTOM, "footer");
    const frame = page.compose(sheet, extras[index]);
    qr = frame.qr ?? qr;
  });
  if (!qr) throw new Error("pdf-setup: на листах нет QR");
  const frameQr: SheetQr = qr;
  return {
    buffer: Buffer.from(pdf.doc.output("arraybuffer")),
    pages: pdf.doc.getNumberOfPages(),
    bounds: sheet.bounds,
    scale: at,
    qr: {
      url: content.design.contact.qrUrl,
      box: frameQr.box,
      module: frameQr.module,
    },
  };
}

// ───────────────────────────── куски листа ─────────────────────────────

/** Дата и «Коммерческое предложение» слева, адресат справа. Возвращает низ. */
function metaHeader(p: PdfSheet, date: string, kicker: string, addressBlock: string[]): number {
  const top = BRAND_CONTENT_TOP + p.gap(1.4);
  const dateSt = p.style(9.5, "regular", C.muted);
  const kickerSt = p.style(9.5, "semibold", C.indigoDeep);
  const dateBase = top + p.ascent(dateSt);
  p.text(date, X, dateBase, dateSt, "left", "flow-date");
  const kickerBase = p.below(dateBase, dateSt, 1.6, kickerSt);
  p.text(kicker, X, kickerBase, kickerSt, "left", "flow-kicker");
  let bottom = kickerBase + p.descent(kickerSt);
  const addrSt = p.style(10, "regular");
  const rows = addressBlock.flatMap((line) => p.wrap(line, ADDRESS_W, addrSt));
  rows.forEach((row, index) => {
    const base = top + p.ascent(addrSt) + index * addrSt.size * PT * 1.45;
    bottom = Math.max(bottom, p.text(row, R, base, addrSt, "right", "flow-address").y1);
  });
  return bottom;
}

/** Заголовок раздела: черта индиго слева (у второстепенного — серая) и текст, пояснение серым правее или строкой ниже. Возвращает базовую линию и стиль последней строки. */
function heading(p: PdfSheet, text: string, note: string | null, top: number, ring = false): { base: number; st: TextStyle } {
  const st = p.style(11.5, "semibold");
  const base = top + p.ascent(st);
  const barH = p.gap(3.9);
  p.fill(LX - 3.4, base - st.size * PT * 0.36 - barH / 2, 0.95, barH, ring ? C.border2 : C.indigo, 0.45, "flow-node");
  // Длинное название клиента в заголовке — переносом по ширине набора.
  const rows = p.wrap(text, LW, st);
  const last = p.para(text, LX, base, LW, st, 1.25, "flow-heading");
  if (!note) return { base: last, st };
  const noteSt = p.style(8.5, "regular", C.muted);
  const lastW = p.width(rows[rows.length - 1] ?? "", st);
  if (LX + lastW + 2.5 + p.width(note, noteSt) <= LX + LW) {
    p.text(note, LX + lastW + 2.5, last, noteSt, "left", "flow-heading-note");
    return { base: last, st };
  }
  const noteBase = p.para(note, LX, p.below(last, st, 0.8, noteSt), LW, noteSt, 1.3, "flow-heading-note");
  return { base: noteBase, st: noteSt };
}

/** Абзацы со «**…**». Возвращает последнюю базовую линию. */
function paragraphs(
  p: PdfSheet,
  items: string[],
  top: number,
  st: TextStyle,
  lineHeight: number,
  gapMm: number,
  x = LX,
  width = LW,
  what = "flow-text",
  justify = false,
): number {
  let base = top + p.ascent(st);
  items.forEach((item, index) => {
    if (index > 0) base = p.below(base, st, gapMm, st);
    base = justify ? p.paraJustified(item, x, base, width, st, lineHeight, what) : p.para(item, x, base, width, st, lineHeight, what);
  });
  return base;
}

/** Пункты с коротким тире индиго (2026-12-11: вместо кружков). Возвращает последнюю базовую линию. */
function bullets(p: PdfSheet, items: string[], top: number, st: TextStyle, gapMm: number, x = LX, width = LW): number {
  let base = top + p.ascent(st);
  items.forEach((item, index) => {
    if (index > 0) base = p.below(base, st, gapMm, st);
    p.fill(x + 0.4, base - st.size * PT * 0.3 - 0.22, 2.4, 0.45, C.indigo, 0.2, "flow-bullet-dot");
    base = p.para(item, x + 5, base, width - 5, st, 1.45, "flow-bullet");
  });
  return base;
}

/** Иконка в светлом квадрате: PNG lucide (`kp-icon-*.png`) по центру. */
function iconTile(p: PdfSheet, icon: SetupIcon, x: number, y: number, size: number): void {
  p.fill(x, y, size, size, C.tint2, size * 0.27, "flow-icon");
  const png = brandAsset(`kp-icon-${icon}.png`);
  const inner = size * 0.58;
  if (png && p.draw) p.pdf.doc.addImage(new Uint8Array(png), "PNG", x + (size - inner) / 2, y + (size - inner) / 2, inner, inner, `kp-icon-${icon}`, "FAST");
}

/** Пункты с иконкой слева; первая строка — по центру иконки. Возвращает низ. */
function iconList(p: PdfSheet, items: SetupIconItem[], top: number, st: TextStyle, gapMm: number): number {
  const size = p.gap(6.2);
  const tx = LX + size + p.gap(2.8);
  let y = top;
  items.forEach((item, index) => {
    if (index > 0) y += p.gap(gapMm);
    iconTile(p, item.icon, LX, y, size);
    const last = p.para(item.text, tx, y + size / 2 + st.size * PT * 0.33, LX + LW - tx, st, 1.45, "flow-bullet");
    y = Math.max(y + size, last + p.descent(st));
  });
  return y;
}

type Card = { kicker?: string; title?: string; text: string; icon?: SetupIcon };

/** Карточки в `cols` колонок одной высоты в ряду. Возвращает низ. */
function cards(p: PdfSheet, items: Card[], cols: number, top: number, textPt = 9.6, x = LX, width = LW): number {
  const gapX = cols > 3 ? 2.4 : 3;
  const cw = (width - gapX * (cols - 1)) / cols;
  const pad = cols > 3 ? 3.2 : 4;
  const inner = (q: PdfSheet, card: Card, cx: number, cy: number): number => {
    const textSt = q.style(textPt, "regular", C.ink2);
    let base = cy + q.gap(3.2);
    let prev: TextStyle | null = null;
    if (card.kicker) {
      const st = q.style(7.8, "semibold", C.indigoDeep);
      base = q.para(card.kicker.toLocaleUpperCase("ru-RU"), cx + pad, base + q.ascent(st), cw - 2 * pad, st, 1.3, "flow-card-kicker");
      prev = st;
    }
    if (card.title && card.icon) {
      // Иконка слева от заголовка, текст — под ними.
      const st = q.style(textPt + 0.5, "semibold");
      const size = q.gap(6.2);
      const iconTop = cy + q.gap(3.2);
      iconTile(q, card.icon, cx + pad, iconTop, size);
      const tx = cx + pad + size + q.gap(2.4);
      const rows = q.wrap(card.title, cx + cw - pad - tx, st).length;
      const first = iconTop + size / 2 + st.size * PT * 0.33 - ((rows - 1) * st.size * PT * 1.3) / 2;
      base = q.para(card.title, tx, first, cx + cw - pad - tx, st, 1.3, "flow-card-title");
      base = Math.max(q.below(base, st, 1, textSt), iconTop + size + q.gap(1.6) + q.ascent(textSt));
      base = q.para(card.text, cx + pad, base, cw - 2 * pad, textSt, 1.45, "flow-card-text");
      return base + q.descent(textSt) + q.gap(3.2);
    }
    if (card.title) {
      const st = q.style(textPt + 0.5, "semibold");
      base = q.para(card.title, cx + pad, prev ? q.below(base, prev, 1, st) : base + q.ascent(st), cw - 2 * pad, st, 1.3, "flow-card-title");
      prev = st;
    }
    const textBase = prev ? q.below(base, prev, 1, textSt) : base + q.ascent(textSt);
    base = q.para(card.text, cx + pad, textBase, cw - 2 * pad, textSt, 1.45, "flow-card-text");
    return base + q.descent(textSt) + q.gap(3.2);
  };
  let rowTop = top;
  for (let start = 0; start < items.length; start += cols) {
    const row = items.slice(start, start + cols);
    const bottom = Math.max(...row.map((card, index) => p.measure((dry) => inner(dry, card, x + index * (cw + gapX), rowTop))));
    row.forEach((card, index) => {
      const cx = x + index * (cw + gapX);
      p.fill(cx, rowTop, cw, bottom - rowTop, C.tint, 2.5, "flow-card");
      inner(p, card, cx, rowTop);
    });
    rowTop = bottom + (start + cols < items.length ? p.gap(3) : 0);
  }
  return rowTop;
}

/** Пилюли с текстом потоком. Возвращает низ. */
function chips(p: PdfSheet, items: string[], top: number): number {
  const st = p.style(9.2, "regular", C.ink2);
  const h = p.gap(1.3) * 2 + st.size * PT * 1.05;
  const padX = 3.2;
  let x = LX;
  let y = top;
  for (const item of items) {
    const w = p.width(item, st) + 2 * padX;
    if (x > LX && x + w > LX + LW) {
      x = LX;
      y += h + p.gap(1.8);
    }
    p.fill(x, y, w, h, C.tint, h / 2, "flow-chip");
    p.text(item, x + padX, y + h / 2 + st.size * PT * 0.33, st, "left", "flow-chip-text");
    x += w + 1.8;
  }
  return y + h;
}

/** Пилюля с текстом: фон и цвет текста. Возвращает рамку. */
function pill(p: PdfSheet, text: string, x: number, baseMid: number, st: TextStyle, bg: RGB, what: string, padX = 1.6) {
  const w = p.width(text, st) + 2 * padX;
  const h = st.size * PT * 1.25;
  p.fill(x, baseMid - h / 2, w, h, bg, h / 2, what);
  p.text(text, x + padX, baseMid + st.size * PT * 0.33, st, "left", `${what}-text`);
  return { x1: x + w, h };
}

/** Плитки цен в строку: диапазон, зачёркнутая цена с разницей, своя цена, «за … в месяц». Возвращает низ. */
function tiles(p: PdfSheet, prices: SetupPrices, top: number, unitLine: string): number {
  const n = prices.tiles.length;
  const gapX = 2.4;
  const cw = (LW - gapX * (n - 1)) / n;
  const pad = 3.2;
  const inner = cw - 2 * pad;
  const labelSt = p.style(8.6, "semibold");
  const unitSt = p.style(7.6, "regular", C.muted);
  // Кегли ужимаются под самую узкую плитку: старая цена с плашкой разницы и своя цена.
  let oldSt = p.style(9.5, "regular", C.faint);
  let pctSt = p.style(7.8, "semibold", C.greenFg);
  let priceSt = p.style(16, "extrabold");
  const rowW = (tile: SetupPrices["tiles"][number]) =>
    (tile.old ? p.width(tile.old, oldSt) + 1.6 : 0) + (tile.percent ? p.width(tile.percent, pctSt) + 3.2 : 0);
  const widestRow = Math.max(...prices.tiles.map(rowW));
  if (widestRow > inner) {
    const k = inner / widestRow;
    oldSt = { ...oldSt, size: oldSt.size * k };
    pctSt = { ...pctSt, size: pctSt.size * k };
  }
  const widestPrice = Math.max(...prices.tiles.map((tile) => p.width(tile.price, priceSt)));
  if (widestPrice > inner) priceSt = { ...priceSt, size: (priceSt.size * inner) / widestPrice };

  const labelBase = top + p.gap(3.2) + p.ascent(labelSt);
  const labelRows = Math.max(...prices.tiles.map((tile) => p.wrap(tile.label, inner, labelSt).length));
  const labelLast = labelBase + (labelRows - 1) * labelSt.size * PT * 1.25;
  const hasOld = prices.tiles.some((tile) => tile.old || tile.percent);
  const oldBase = labelLast + p.descent(labelSt) + p.gap(2) + p.ascent(oldSt);
  const priceBase = (hasOld ? oldBase + p.descent(oldSt) + p.gap(1.4) : labelLast + p.descent(labelSt) + p.gap(2)) + p.ascent(priceSt);
  const unitBase = p.below(priceBase, priceSt, 0.5, unitSt);
  const bottom = unitBase + p.descent(unitSt) + p.gap(3);

  prices.tiles.forEach((tile, index) => {
    const cx = LX + index * (cw + gapX);
    p.fill(cx, top, cw, bottom - top, tile.current ? C.tint2 : C.tint, 2.5, "flow-tile");
    if (tile.current && p.draw) {
      p.pdf.doc.setDrawColor(...C.indigo);
      p.pdf.doc.setLineWidth(0.35);
      p.pdf.doc.roundedRect(cx + 0.175, top + 0.175, cw - 0.35, bottom - top - 0.35, 2.4, 2.4, "S");
    }
    p.para(tile.label, cx + pad, labelBase, inner, labelSt, 1.25, "flow-tile-label");
    let x = cx + pad;
    if (tile.old) {
      const box = p.text(tile.old, x, oldBase, oldSt, "left", "flow-tile-old");
      p.hline(box.x0 - 0.3, oldBase - oldSt.size * PT * 0.3, box.x1 + 0.3, STRIKE, 0.3, "flow-tile-strike");
      x = box.x1 + 1.6;
    }
    if (tile.percent) pill(p, tile.percent, x, oldBase - oldSt.size * PT * 0.3, pctSt, C.greenBg, "flow-tile-percent");
    p.text(tile.price, cx + pad, priceBase, priceSt, "left", "flow-tile-price");
    p.text(unitLine, cx + pad, unitBase, unitSt, "left", "flow-tile-unit");
  });
  return bottom;
}

/**
 * «✓ Индивидуально согласовано …», правее (или ниже) — комментарий окна, на каких
 * условиях согласовано (2026-12-11), и сноска «Зачёркнуто — …». Возвращает низ.
 */
function agreedRow(p: PdfSheet, prices: SetupPrices, top: number): number {
  const fnSt = p.style(7.6, "regular", C.muted);
  const noteSt = p.style(8.6, "semibold", C.ink2);
  const side: Array<{ text: string; st: TextStyle; what: string }> = [
    ...(prices.agreedNote ? [{ text: prices.agreedNote, st: noteSt, what: "flow-agreed-note" }] : []),
    ...(prices.footnote ? [{ text: prices.footnote, st: fnSt, what: "flow-footnote" }] : []),
  ];
  /** Тексты столбиком под `y` шириной `width`; возвращает низ. */
  const stack = (x: number, firstTop: number, width: number): number => {
    let bottom = firstTop;
    side.forEach((item, index) => {
      const first = bottom + (index ? p.gap(0.8) : 0) + p.ascent(item.st);
      bottom = p.para(item.text, x, first, width, item.st, 1.35, item.what) + p.descent(item.st);
    });
    return bottom;
  };
  if (!prices.agreed) return side.length ? stack(LX, top + p.gap(2.4), LW) : top;
  const st = p.style(9, "semibold", C.greenFg);
  const icon = 3.4;
  const padX = 2.6;
  const textRoom = LW - icon - 1.6 - 2 * padX;
  // Длинное название клиента — плашка в несколько строк (скругление меньше).
  const rows = p.wrap(prices.agreed, textRoom, st);
  const step = st.size * PT * 1.25;
  const widest = Math.max(...rows.map((row) => p.width(row, st)));
  const h = p.gap(1.3) * 2 + st.size * PT * 1.1 + (rows.length - 1) * step;
  const y = top + p.gap(2.6);
  const badgeW = Math.min(icon + 1.6 + widest + 2 * padX, LW);
  p.fill(LX, y, badgeW, h, C.greenBg, rows.length > 1 ? 2.5 : h / 2, "flow-agreed");
  p.check(LX + padX + icon / 2, y + p.gap(1.3) + st.size * PT * 0.55, icon, "flow-agreed-check");
  p.para(prices.agreed, LX + padX + icon + 1.6, y + p.gap(1.3) + st.size * PT * 0.88, textRoom, st, 1.25, "flow-agreed-text");
  const bottom = y + h;
  if (!side.length) return bottom;
  const room = LW - badgeW - 4;
  if (room < 55) return stack(LX, bottom + p.gap(1.6), LW);
  // Правее плашки — по её середине (выше плашки не поднимается).
  const blockH = p.measure((dry) => {
    let b = 0;
    side.forEach((item, index) => {
      const first = b + (index ? dry.gap(0.8) : 0) + dry.ascent(item.st);
      b = dry.para(item.text, 0, first, room, item.st, 1.35, item.what) + dry.descent(item.st);
    });
    return b;
  });
  // Комментарий — на одной линии с текстом плашки, сноска под ним; одна сноска — по середине плашки.
  const badgeBase = y + p.gap(1.3) + st.size * PT * 0.88;
  const sideTop = prices.agreedNote ? badgeBase - p.ascent(noteSt) : Math.max(top, y + h / 2 - blockH / 2);
  return Math.max(bottom, stack(LX + badgeW + 4, sideTop, room));
}

/** Условия нумерованными пунктами: «1.» индиго без кружка (2026-12-11), текст правее. Возвращает последнюю базовую линию. */
function numbered(p: PdfSheet, items: string[], top: number, st: TextStyle): number {
  const numSt = p.style(9.2, "extrabold", C.indigo);
  const indent = p.gap(4.6);
  let base = top + p.ascent(st);
  items.forEach((item, index) => {
    if (index > 0) base = p.below(base, st, 1, st);
    p.text(`${index + 1}.`, LX + 0.3, base, numSt, "left", "flow-term-num");
    base = p.para(item, LX + indent, base, LW - indent, st, 1.45, "flow-terms");
  });
  return base;
}

/** Блок цен: заголовок, плитки, «согласовано», сумма на сеть, условия, срок. Возвращает низ. */
function pricesBlock(p: PdfSheet, prices: SetupPrices, top: number, unitLine: string, withTerms = true): number {
  const head = heading(p, prices.title, prices.note, top);
  let bottom = tiles(p, prices, head.base + p.descent(head.st) + p.gap(2.4), unitLine);
  bottom = agreedRow(p, prices, bottom);
  if (prices.network) {
    const st = p.style(9.6, "regular", C.ink2);
    const boxTop = bottom + p.gap(2.6);
    const boxBottom = p.measure(
      (dry) => dry.para(prices.network ?? "", LX + 4, boxTop + dry.gap(3) + dry.ascent(st), LW - 8, st, 1.45, "flow-network") + dry.descent(st) + dry.gap(3),
    );
    p.fill(LX, boxTop, LW, boxBottom - boxTop, C.tint2, 2.5, "flow-network-box");
    p.para(prices.network, LX + 4, boxTop + p.gap(3) + p.ascent(st), LW - 8, st, 1.45, "flow-network");
    bottom = boxBottom;
  }
  const st = p.style(9.2, "regular", C.ink2);
  if (withTerms && prices.terms.length) bottom = numbered(p, prices.terms, bottom + p.gap(2.6), st) + p.descent(st);
  if (prices.validUntil) {
    const last = paragraphs(p, [`**${prices.validUntil}**`], bottom + p.gap(withTerms ? 1.2 : 2.6), st, 1.45, 0, LX, LW, "flow-terms");
    bottom = last + p.descent(st);
  }
  return bottom;
}

/** Плашка «Разработан при консультации…» с печатью «ХАССП» слева — по ширине текста. Возвращает низ. */
function trustStrip(p: PdfSheet, top: number): number {
  const sealW = p.gap(SEAL_W);
  const sealH = (sealW * 132) / 120;
  const padY = p.gap(1.6);
  const padL = p.gap(3);
  const gapX = p.gap(3.5);
  const padR = p.gap(5);
  const st = p.style(10.5, "semibold");
  const room = Math.min(p.gap(112), LW - padL - sealW - gapX - padR);
  const rows = p.wrap(SETUP_TRUST_NOTE, room, st);
  const widest = Math.max(...rows.map((row) => p.width(row, st)));
  const w = padL + sealW + gapX + widest + padR;
  const h = sealH + 2 * padY;
  p.fill(LX, top, w, h, C.tint, 3, "flow-trust");
  const seal = brandAsset("haccp-seal.png");
  if (p.draw) {
    const doc = p.pdf.doc;
    doc.setDrawColor(...TRUST_BORDER);
    doc.setLineWidth(0.25);
    doc.roundedRect(LX + 0.125, top + 0.125, w - 0.25, h - 0.25, 3, 3, "S");
    if (seal) doc.addImage(new Uint8Array(seal), "PNG", LX + padL, top + padY, sealW, sealH, "kp-haccp-seal", "FAST");
  }
  p.mark(LX + padL, top + padY, LX + padL + sealW, top + padY + sealH, "flow-trust-seal");
  const step = st.size * PT * 1.3;
  const blockH = (rows.length - 1) * step + p.ascent(st) + p.descent(st);
  p.para(SETUP_TRUST_NOTE, LX + padL + sealW + gapX, top + h / 2 - blockH / 2 + p.ascent(st), room, st, 1.3, "flow-trust-text");
  return top + h;
}

/** Фото в кружке: PNG вписан в круг (обрезка по кругу), кольцо индиго; нет фото — буквы. */
function photo(p: PdfSheet, signer: SetupSigner, cx: number, cy: number) {
  const image = brandAsset("kp-signer-photo.png");
  if (p.draw) {
    const doc = p.pdf.doc;
    if (image) {
      doc.saveGraphicsState();
      doc.circle(cx, cy, PHOTO_R, null);
      doc.clip();
      doc.discardPath();
      doc.addImage(new Uint8Array(image), "PNG", cx - PHOTO_R, cy - PHOTO_R, 2 * PHOTO_R, 2 * PHOTO_R, "kp-signer-photo", "FAST");
      doc.restoreGraphicsState();
    }
    doc.setDrawColor(...C.indigo);
    doc.setLineWidth(0.3);
    doc.circle(cx, cy, PHOTO_R + 0.75, "S");
  }
  if (!image) p.avatar(cx, cy, PHOTO_R, signer.initials, "zone-photo");
  else p.mark(cx - PHOTO_R - 0.9, cy - PHOTO_R - 0.9, cx + PHOTO_R + 0.9, cy + PHOTO_R + 0.9, "zone-photo");
}

/** Подпись: фото, «С уважением,», имя, должность, контакты; факсимиле над линией; QR справа. Возвращает низ и QR. */
function signatureRow(
  p: PdfSheet,
  signer: SetupSigner,
  facsimile: Buffer | null,
  qrUrl: string,
  qrCaption: string,
  top: number,
): { bottom: number; qr: SheetQr } {
  const qx = R - INDENT - QR_SIZE;
  const qr = p.qr(qrUrl, qx, top, QR_SIZE, "zone-qr");
  const capSt = p.style(7.5, "regular", C.muted);
  const capBase = top + QR_SIZE + p.gap(1.4) + p.ascent(capSt);
  p.text(qrCaption, qx + QR_SIZE / 2, capBase, capSt, "center", "zone-qr-caption");

  photo(p, signer, LX + PHOTO_R + 0.9, top + QR_SIZE / 2);
  const tx = LX + 2 * PHOTO_R + 6.5;
  const faxW = 40;
  const faxX = qx - 5 - faxW;
  const tw = faxX - 4 - tx;
  const regSt = p.style(10, "regular", C.ink2);
  const nameSt = p.style(12, "semibold");
  const posSt = p.style(8.8, "regular", C.muted);
  const ctSt = p.style(9, "regular", C.ink2);
  const textBlock = (q: PdfSheet, start: number) => {
    let base = q.para(signer.regards, tx, start + q.ascent(regSt), tw, regSt, 1.3, "zone-regards");
    base = q.para(signer.name, tx, q.below(base, regSt, 1.2, nameSt), tw, nameSt, 1.2, "zone-name");
    base = q.para(signer.position, tx, q.below(base, nameSt, 0.8, posSt), tw, posSt, 1.3, "zone-position");
    let last: TextStyle = posSt;
    for (const [kind, value] of [
      ["phone", signer.phone],
      ["mail", signer.email],
    ] as const) {
      base = q.below(base, last, 1.3, ctSt);
      q.icon(kind, tx, base - 2.4, 2.8, "zone-icon");
      q.text(value, tx + 4.4, base, ctSt, "left", "zone-contact");
      last = ctSt;
    }
    return base + q.descent(ctSt);
  };
  const textH = p.measure((dry) => textBlock(dry, 0));
  const textBottom = textBlock(p, top + Math.max(0, (QR_SIZE - textH) / 2));

  if (signer.signature) {
    const lineY = top + QR_SIZE - 5;
    p.hline(faxX, lineY, faxX + faxW, C.faint, 0.25, "zone-sign-line");
    const st = p.style(8, "regular", C.muted);
    p.text(`/${signer.signature}/`, faxX + faxW / 2, lineY + p.gap(1) + p.ascent(st), st, "center", "zone-sign-caption");
    if (facsimile && p.draw) {
      // Факсимиле 21 мм в высоту, нижний край чуть ниже линии — как подпись от руки.
      const size = pngSize(facsimile);
      if (size) {
        const h = 21;
        const w = Math.min(faxW - 2, (size.width / size.height) * h);
        p.pdf.doc.addImage(new Uint8Array(facsimile), "PNG", faxX + 3, lineY + 0.6 - h, w, h, "kp-facsimile", "FAST");
      }
    }
    p.mark(faxX, lineY - 21, faxX + faxW, lineY + 0.6, "zone-facsimile");
  }
  return {
    bottom: Math.max(textBottom, capBase + p.descent(capSt), top + QR_SIZE),
    qr,
  };
}

/** Ширина и высота PNG из заголовка IHDR. */
function pngSize(png: Buffer): { width: number; height: number } | null {
  if (png.length < 24 || png.readUInt32BE(12) !== 0x49484452) return null;
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** Нижняя зона: подпись и строка «не является офертой» у низа содержимого. Возвращает верх и QR. */
function bottomZone(p: PdfSheet, content: ProposalContent, signer: SetupSigner, qrCaption: string): { top: number; qr: SheetQr } {
  const d = content.design;
  const discTop = bottomDisclaimer(p, d.disclaimer);
  const height = p.measure((dry) => signatureRow(dry, signer, content.facsimile, d.contact.qrUrl, qrCaption, 0).bottom);
  const top = discTop - p.gap(3) - height;
  p.zone(top);
  const { qr } = signatureRow(p, signer, content.facsimile, d.contact.qrUrl, qrCaption, top);
  return { top, qr };
}

function unitLine(content: ProposalContent): string {
  return content.design.price.individual ? "за объект в месяц" : "за точку в месяц";
}

// ───────────────────────────── «Подробная» ─────────────────────────────

function fullPage1(p: PdfSheet, sh: ProposalFullSheet, extra: number): PageFrame {
  let y = metaHeader(p, sh.date, sh.kicker, sh.addressBlock);
  const greetSt = p.style(14, "semibold");
  let base = p.para(sh.greeting, X + W / 2, y + p.gap(7) + extra + p.ascent(greetSt), LW, greetSt, 1.3, "flow-greeting", "center");
  const introSt = p.style(10.5, "regular", C.ink2);
  base = paragraphs(p, sh.intro, p.below(base, greetSt, 4.5, introSt) + extra * 0.5 - p.ascent(introSt), introSt, 1.55, 1.2, LX, LW, "flow-intro", true);
  y = trustStrip(p, base + p.descent(introSt) + p.gap(3.5) + extra * 0.5);

  const textSt = p.style(10, "regular", C.ink2);
  let head = heading(p, "Что такое СЕТАП", null, y + p.gap(5) + extra);
  base = paragraphs(p, [sh.about], head.base + p.descent(head.st) + p.gap(2.2), textSt, 1.55, 1.6, LX, LW, "flow-text", true);
  y = base + p.descent(textSt);

  head = heading(p, "Как это работает", null, y + p.gap(5) + extra);
  // Карточки — влево (2026-12-11, правки по скану): без переносов по ширине узкой колонки — дыры между словами.
  y = cards(p, sh.how.map((item) => ({ kicker: item.who, text: item.text })), 2, head.base + p.descent(head.st) + p.gap(2.2));

  head = heading(p, "Что вы контролируете в СЕТАП", null, y + p.gap(5) + extra);
  const listSt = p.style(9.8, "regular", C.ink2);
  y = iconList(p, sh.control, head.base + p.descent(head.st) + p.gap(2.6), listSt, 1.3);

  return { bottom: p.bottomOf("flow-"), limit: BRAND_CONTENT_BOTTOM, qr: null };
}

function fullPage2(p: PdfSheet, content: ProposalContent, sh: ProposalFullSheet, extra: number): PageFrame {
  // Подпись и строка «не офертой» — внизу листа; поток сверху и до них.
  const zone = bottomZone(p, content, sh.signer, content.design.contact.qrCaption);
  // Поток второго листа начинается с отметки, чтобы рамки первого листа не считались.
  const start = p.bounds.length;
  // «Проверка — без стресса» — в начале второго листа (2026-12-10: первый лист был переполнен).
  const textSt = p.style(10, "regular", C.ink2);
  let head = heading(p, "Проверка — без стресса", null, BRAND_CONTENT_TOP + p.gap(2));
  const base0 = paragraphs(p, [sh.inspection.text], head.base + p.descent(head.st) + p.gap(2.2), textSt, 1.55, 0, LX, LW, "flow-text", true);
  let y = chips(p, sh.inspection.items, base0 + p.descent(textSt) + p.gap(2.2));
  head = heading(p, "Что вы получаете", null, y + p.gap(5) + extra);
  y = cards(p, sh.gains, 4, head.base + p.descent(head.st) + p.gap(2.2), 8.8);
  y = pricesBlock(p, sh.prices, y + p.gap(5.5) + extra, unitLine(content));

  head = heading(p, sh.extras.title, sh.extras.note, y + p.gap(5) + extra, true);
  const listSt = p.style(9.8, "regular", C.ink2);
  const base = bullets(p, sh.extras.items, head.base + p.descent(head.st) + p.gap(2.2), listSt, 1.3);
  const closeSt = p.style(11, "regular", C.ink);
  p.paraJustified(sh.closing, LX, p.below(base, listSt, 5, closeSt) + extra, LW, closeSt, 1.45, "flow-closing");
  const bottom = p.bounds.slice(start).reduce((low, box) => (box.what.startsWith("flow-") ? Math.max(low, box.y1) : low), 0);
  return { bottom, limit: zone.top - p.gap(4), qr: zone.qr };
}

export function renderFullPdf(content: ProposalContent): ProposalPdfRender {
  const sheet = content.sheet;
  if (sheet?.kind !== "full") throw new Error("renderFullPdf: лист не «Подробная»");
  return fitSetupPdf(content, "Коммерческое предложение СЕТАП — подробное", [
    {
      gaps: 5,
      maxExtra: 8,
      compose: (p, extra) => fullPage1(p, sheet, extra),
    },
    {
      gaps: 5,
      maxExtra: 8,
      compose: (p, extra) => fullPage2(p, content, sheet, extra),
    },
  ]);
}

// ───────────────────────────── «Краткое» ─────────────────────────────

function briefPage(p: PdfSheet, content: ProposalContent, sh: ProposalBriefSheet, extra: number): PageFrame {
  const zone = bottomZone(p, content, sh.signer, content.design.contact.qrCaption);
  let y = metaHeader(p, sh.date, sh.kicker, sh.addressBlock);
  const greetSt = p.style(12.5, "semibold");
  let base = p.para(sh.greeting, LX, y + p.gap(6) + extra + p.ascent(greetSt), LW, greetSt, 1.3, "flow-greeting");
  const titleSt = p.style(19, "semibold");
  base = p.para(sh.title, LX, p.below(base, greetSt, 3, titleSt), LW, titleSt, 1.2, "flow-title");
  const leadSt = p.style(10.5, "regular", C.ink2);
  base = p.para(sh.lead, LX, p.below(base, titleSt, 2, leadSt), LW, leadSt, 1.5, "flow-lead");
  y = trustStrip(p, base + p.descent(leadSt) + p.gap(3.5));

  let head = heading(p, "Что вы контролируете", null, y + p.gap(5) + extra);
  y = cards(p, sh.cards, 3, head.base + p.descent(head.st) + p.gap(2.2));
  head = heading(p, "Проверка — без стресса", null, y + p.gap(4.5) + extra);
  const textSt = p.style(10, "regular", C.ink2);
  base = paragraphs(p, [sh.inspection], head.base + p.descent(head.st) + p.gap(2.2), textSt, 1.55, 0);
  pricesBlock(p, sh.prices, base + p.descent(textSt) + p.gap(5) + extra, unitLine(content));
  return {
    bottom: p.bottomOf("flow-"),
    limit: zone.top - p.gap(4),
    qr: zone.qr,
  };
}

export function renderBriefPdf(content: ProposalContent): ProposalPdfRender {
  const sheet = content.sheet;
  if (sheet?.kind !== "brief") throw new Error("renderBriefPdf: лист не «Краткое»");
  return fitSetupPdf(content, "Коммерческое предложение СЕТАП — кратко", [
    {
      gaps: 4.5,
      maxExtra: 8,
      compose: (p, extra) => briefPage(p, content, sheet, extra),
    },
  ]);
}

// ───────────────────────────── «Холодная рассылка» ─────────────────────────────

function coldPage(p: PdfSheet, content: ProposalContent, sh: ProposalColdSheet, extra: number): PageFrame {
  const zone = bottomZone(p, content, sh.signer, "Попробовать");
  const y = metaHeader(p, sh.date, sh.kicker, []);
  const greetSt = p.style(13, "semibold");
  let base = p.para(sh.greeting, LX, y + p.gap(10) + extra + p.ascent(greetSt), LW, greetSt, 1.3, "flow-greeting");
  const titleSt = p.style(24, "semibold");
  base = p.below(base, greetSt, 5, titleSt);
  sh.headline.forEach((row, index) => {
    if (index > 0) base += titleSt.size * PT * 1.18;
    base = p.para(row, LX, base, LW, titleSt, 1.18, "flow-title");
  });
  const leadSt = p.style(11.5, "regular", C.ink2);
  base = p.para(sh.lead, LX, p.below(base, titleSt, 4, leadSt), LW, leadSt, 1.55, "flow-lead");
  const trustBottom = trustStrip(p, base + p.descent(leadSt) + p.gap(5) + extra * 0.5);
  const listSt = p.style(11, "regular", C.ink2);
  const listBottom = iconList(p, sh.bullets, trustBottom + p.gap(6) + extra, listSt, 2);

  // Плашка предложения: заголовок и строка слева, «14 дней бесплатно» справа.
  const boxTop = listBottom + p.gap(8) + extra;
  const badgeSt = p.style(10, "semibold", C.indigoDeep);
  const badgeW = p.width(sh.offer.badge, badgeSt);
  const titleSt2 = p.style(12, "semibold");
  const textSt = p.style(9.6, "regular", C.ink2);
  const tw = LW - 12 - badgeW - 6;
  const boxInner = (q: PdfSheet) => {
    const b = q.para(sh.offer.title, LX + 6, boxTop + q.gap(5) + q.ascent(titleSt2), tw, titleSt2, 1.3, "flow-offer-title");
    const last = q.para(sh.offer.text, LX + 6, q.below(b, titleSt2, 1.2, textSt), tw, textSt, 1.4, "flow-offer-text");
    return last + q.descent(textSt) + q.gap(5);
  };
  const boxBottom = p.measure(boxInner);
  p.fill(LX, boxTop, LW, boxBottom - boxTop, C.tint, 3, "flow-offer-box");
  boxInner(p);
  p.text(sh.offer.badge, LX + LW - 6, (boxTop + boxBottom) / 2 + badgeSt.size * PT * 0.33, badgeSt, "right", "flow-offer-badge");

  const closeSt = p.style(11, "regular", C.ink2);
  p.para(sh.closing.pdf, LX, boxBottom + p.gap(8) + extra + p.ascent(closeSt), LW, closeSt, 1.5, "flow-closing");
  return {
    bottom: p.bottomOf("flow-"),
    limit: zone.top - p.gap(6),
    qr: zone.qr,
  };
}

export function renderColdPdf(content: ProposalContent): ProposalPdfRender {
  const sheet = content.sheet;
  if (sheet?.kind !== "cold") throw new Error("renderColdPdf: лист не «Холодная рассылка»");
  return fitSetupPdf(content, "Коммерческое предложение СЕТАП", [
    {
      gaps: 5,
      maxExtra: 10,
      compose: (p, extra) => coldPage(p, content, sheet, extra),
    },
  ]);
}

// ───────────────────────────── «Подробная V2» ─────────────────────────────
//
// Два листа A4 в стиле письма «Email» (2026-12-11): лист 1 — обращение, синий блок
// с фото и заголовком, плашка с печатью, «Что вы теряете…» сеткой 2 × 2; лист 2 —
// цена крупно на светлом блоке с диапазонами, условия, бонус, «Сколько стоит…»
// плашками, «Связаться с нами» и подпись руководителя с фото, факсимиле и QR.

const HERO_RATIO = 598 / 1122;
const WARN: RGB = [180, 70, 42];

/** Синий блок: фото (обрезка по скруглённой рамке), заголовок и лид белым. Возвращает низ. */
function heroPanel(p: PdfSheet, sh: ProposalEmailSheet, top: number): number {
  const pad = p.gap(5);
  const imgX = X + pad;
  const imgW = W - 2 * pad;
  const imgH = p.gap(64);
  const titleSt = p.style(21, "semibold", C.white);
  const leadSt = p.style(10.5, "regular", C.tint2);
  const body = (q: PdfSheet) => {
    const titleBase = top + pad + imgH + q.gap(7) + q.ascent(titleSt);
    const titleLast = q.para(sh.hero.title, X + W / 2, titleBase, imgW - 16, titleSt, 1.2, "flow-hero-title", "center");
    const leadLast = q.para(sh.hero.lead, X + W / 2, q.below(titleLast, titleSt, 2.6, leadSt), imgW - 24, leadSt, 1.5, "flow-hero-lead", "center");
    return leadLast + q.descent(leadSt) + pad + q.gap(1.5);
  };
  const bottom = p.measure(body);
  p.fill(X, top, W, bottom - top, C.indigo, 4, "flow-hero");
  const hero = brandAsset("kp-email-hero.jpg");
  if (hero && p.draw) {
    const doc = p.pdf.doc;
    const fullH = imgW * HERO_RATIO;
    doc.saveGraphicsState();
    doc.roundedRect(imgX, top + pad, imgW, imgH, 3, 3, null);
    doc.clip();
    doc.discardPath();
    // Кадр чуть выше центра — лицо и QR на холодильнике.
    doc.addImage(new Uint8Array(hero), "JPEG", imgX, top + pad - (fullH - imgH) * 0.3, imgW, fullH, "kp-email-hero", "FAST");
    doc.restoreGraphicsState();
  }
  p.mark(imgX, top + pad, imgX + imgW, top + pad + imgH, "flow-hero-photo");
  body(p);
  return bottom;
}

/** «Что вы теряете…»: заголовок и пункты 01–04 сеткой 2 × 2. Возвращает низ. */
function questionBlock(p: PdfSheet, sh: ProposalEmailSheet, top: number): number {
  const titleSt = p.style(16, "semibold");
  const titleLast = p.para(sh.question.title, LX, top + p.ascent(titleSt), LW, titleSt, 1.2, "flow-question-title");
  const numSt = p.style(24, "semibold", C.indigo);
  const itemSt = p.style(11, "semibold");
  const textSt = p.style(9.4, "regular", C.muted);
  const colGap = p.gap(6);
  const cw = (LW - colGap) / 2;
  const numW = p.gap(15);
  let rowTop = titleLast + p.descent(titleSt) + p.gap(5);
  let bottom = rowTop;
  for (let start = 0; start < sh.question.items.length; start += 2) {
    let rowBottom = rowTop;
    sh.question.items.slice(start, start + 2).forEach((item, k) => {
      const cx = LX + k * (cw + colGap);
      const num = p.text(String(start + k + 1).padStart(2, "0"), cx, rowTop + p.ascent(numSt), numSt, "left", "flow-question-num");
      let base = p.para(item.title, cx + numW, rowTop + p.ascent(itemSt) + p.gap(0.8), cw - numW, itemSt, 1.25, "flow-question-item");
      base = p.para(item.text, cx + numW, p.below(base, itemSt, 0.8, textSt), cw - numW, textSt, 1.4, "flow-question-text");
      rowBottom = Math.max(rowBottom, base + p.descent(textSt), num.y1);
    });
    bottom = rowBottom;
    rowTop = rowBottom + p.gap(4.5);
  }
  return bottom;
}

/** Цена крупно на светлом блоке: призыв, заголовок, зачёркнутая цена с разницей, цена, диапазоны, пометка. Возвращает низ. */
function offerPanel(p: PdfSheet, sh: ProposalEmailSheet, top: number): number {
  const o = sh.offer;
  const cx = LX + LW / 2;
  const pad = p.gap(6);
  const kickSt = p.style(10, "semibold", WARN);
  const titleSt = p.style(13, "regular", C.muted);
  const oldSt = p.style(12, "regular", C.faint);
  const pctSt = p.style(9.5, "semibold", C.greenFg);
  const priceSt = p.style(32, "extrabold");
  const unitSt = p.style(9.5, "regular", C.muted);
  const tierLabelSt = p.style(8.4, "semibold", C.muted);
  const tierPriceSt = p.style(13, "extrabold");
  const noteSt = p.style(10.5, "semibold");
  const fnSt = p.style(7.6, "regular", C.faint);
  const tiers = o.tiers.map((row) => {
    const at = row.lastIndexOf(" — ");
    return at === -1 ? { label: row, price: "" } : { label: row.slice(0, at), price: row.slice(at + 3) };
  });
  const body = (q: PdfSheet) => {
    let base = q.para(o.kicker, cx, top + pad + q.ascent(kickSt), LW - 2 * pad, kickSt, 1.3, "flow-offer-kicker", "center");
    base = q.para(o.title, cx, q.below(base, kickSt, 2.2, titleSt), LW - 2 * pad, titleSt, 1.25, "flow-offer-title", "center");
    let last: TextStyle = titleSt;
    if (o.old) {
      const oldBase = q.below(base, titleSt, 2, oldSt);
      const oldW = q.width(o.old, oldSt);
      const pctW = o.percent ? q.width(o.percent, pctSt) + 3.2 : 0;
      const x0 = cx - (oldW + (o.percent ? 2.2 + pctW : 0)) / 2;
      const box = q.text(o.old, x0, oldBase, oldSt, "left", "flow-offer-old");
      q.hline(box.x0 - 0.3, oldBase - oldSt.size * PT * 0.3, box.x1 + 0.3, STRIKE, 0.35, "flow-offer-strike");
      if (o.percent) pill(q, o.percent, box.x1 + 2.2, oldBase - oldSt.size * PT * 0.3, pctSt, C.greenBg, "flow-offer-percent");
      base = oldBase;
      last = oldSt;
    }
    base = q.para(o.price, cx, q.below(base, last, 1.2, priceSt), LW - 2 * pad, priceSt, 1.1, "flow-offer-price", "center");
    base = q.para(o.unit, cx, q.below(base, priceSt, 0.6, unitSt), LW - 2 * pad, unitSt, 1.3, "flow-offer-unit", "center");
    // Диапазоны — белые плитки в строку.
    const n = tiers.length;
    const gapX = q.gap(2.4);
    const tw = (LW - 2 * pad - gapX * (n - 1)) / n;
    const tileTop = base + q.descent(unitSt) + q.gap(4);
    const labelBase = tileTop + q.gap(2.6) + q.ascent(tierLabelSt);
    const priceBase = q.below(labelBase, tierLabelSt, 1.2, tierPriceSt);
    const tileBottom = priceBase + q.descent(tierPriceSt) + q.gap(2.6);
    tiers.forEach((tier, index) => {
      const tx = LX + pad + index * (tw + gapX);
      q.fill(tx, tileTop, tw, tileBottom - tileTop, C.white, 2.2, "flow-offer-tier");
      q.text(tier.label, tx + tw / 2, labelBase, tierLabelSt, "center", "flow-offer-tier-label");
      q.text(tier.price, tx + tw / 2, priceBase, tierPriceSt, "center", "flow-offer-tier-price");
    });
    base = q.para(o.note, cx, tileBottom + q.gap(4) + q.ascent(noteSt), LW - 2 * pad, noteSt, 1.3, "flow-offer-note", "center");
    last = noteSt;
    if (o.footnote) {
      base = q.para(o.footnote, cx, q.below(base, noteSt, 2, fnSt), LW - 2 * pad, fnSt, 1.35, "flow-offer-footnote", "center");
      last = fnSt;
    }
    return base + q.descent(last) + pad;
  };
  const bottom = p.measure(body);
  p.fill(LX, top, LW, bottom - top, C.tint2, 4, "flow-offer");
  body(p);
  return bottom;
}

/** Бонус: иконка в квадрате, «+ дополнительный бонус», заголовок и текст. Возвращает низ. */
function bonusRow(p: PdfSheet, bonus: NonNullable<ProposalEmailSheet["bonus"]>, top: number): number {
  const size = p.gap(15);
  const tx = LX + size + p.gap(5);
  const tw = LX + LW - tx;
  const kickSt = p.style(9.5, "semibold", C.indigo);
  const titleSt = p.style(13, "semibold");
  const textSt = p.style(9.4, "regular", C.muted);
  const text = (q: PdfSheet, start: number) => {
    let base = q.para(bonus.kicker, tx, start + q.ascent(kickSt), tw, kickSt, 1.3, "flow-bonus-kicker");
    base = q.para(bonus.title, tx, q.below(base, kickSt, 1, titleSt), tw, titleSt, 1.25, "flow-bonus-title");
    base = q.para(bonus.text, tx, q.below(base, titleSt, 1, textSt), tw, textSt, 1.45, "flow-bonus-text");
    return base + q.descent(textSt);
  };
  const textH = p.measure((dry) => text(dry, 0));
  const h = Math.max(size, textH);
  iconTile(p, "snowflake", LX, top + (h - size) / 2, size);
  text(p, top + (h - textH) / 2);
  return top + h;
}

function full2Page1(p: PdfSheet, sh: ProposalEmailSheet, extra: number): PageFrame {
  let y = metaHeader(p, sh.date, sh.kicker, sh.addressBlock);
  const greetSt = p.style(13, "semibold");
  let base = p.para(sh.greeting, LX, y + p.gap(6) + extra + p.ascent(greetSt), LW, greetSt, 1.3, "flow-greeting");
  const introSt = p.style(10.5, "regular", C.ink2);
  base = paragraphs(p, [sh.intro], p.below(base, greetSt, 2.4, introSt) - p.ascent(introSt), introSt, 1.55, 1.2, LX, LW, "flow-intro", true);
  y = heroPanel(p, sh, base + p.descent(introSt) + p.gap(5) + extra);
  y = trustStrip(p, y + p.gap(4.5) + extra);
  questionBlock(p, sh, y + p.gap(6) + extra);
  return { bottom: p.bottomOf("flow-"), limit: BRAND_CONTENT_BOTTOM, qr: null };
}

function full2Page2(p: PdfSheet, content: ProposalContent, sh: ProposalEmailSheet, extra: number): PageFrame {
  const zone = bottomZone(p, content, sh.signer, content.design.contact.qrCaption);
  const start = p.bounds.length;
  let y = offerPanel(p, sh, BRAND_CONTENT_TOP + p.gap(2));
  const termSt = p.style(9.2, "regular", C.ink2);
  if (sh.terms.length) y = numbered(p, sh.terms, y + p.gap(4) + extra, termSt) + p.descent(termSt);
  // «Заморозка» выключена в окне — без бонуса (2026-12-11).
  if (sh.bonus) y = bonusRow(p, sh.bonus, y + p.gap(5) + extra);
  const h2 = p.style(15, "semibold");
  let base = p.para(sh.losses.title, LX, y + p.gap(6) + extra + p.ascent(h2), LW, h2, 1.2, "flow-losses-title");
  y = chips(p, sh.losses.items, base + p.descent(h2) + p.gap(3));
  base = p.para(sh.contact.title, LX, y + p.gap(6) + extra + p.ascent(h2), LW, h2, 1.2, "flow-contact-title");
  const leadSt = p.style(10, "regular", C.muted);
  p.para(sh.contact.lead, LX, p.below(base, h2, 1.2, leadSt), LW, leadSt, 1.3, "flow-contact-lead");
  const bottom = p.bounds.slice(start).reduce((low, box) => (box.what.startsWith("flow-") ? Math.max(low, box.y1) : low), 0);
  return { bottom, limit: zone.top - p.gap(4), qr: zone.qr };
}

/** «Подробная V2» (и PDF-копия письма «Email»): два листа в стиле письма. */
export function renderFull2Pdf(content: ProposalContent): ProposalPdfRender {
  const sheet = content.sheet;
  if (sheet?.kind !== "email") throw new Error("renderFull2Pdf: лист не «Подробная V2»");
  return fitSetupPdf(content, "Коммерческое предложение СЕТАП — подробное", [
    { gaps: 4, maxExtra: 6, compose: (p, extra) => full2Page1(p, sheet, extra) },
    { gaps: 5, maxExtra: 6, compose: (p, extra) => full2Page2(p, content, sheet, extra) },
  ]);
}
