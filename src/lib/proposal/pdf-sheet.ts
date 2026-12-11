import { COMPANY_PHONES_LINE } from "@/lib/company-contacts";
import QRCode from "qrcode";

import {
  BRAND_COLORS as C,
  BRAND_CONTENT_BOTTOM,
  BRAND_PAGE,
  PT,
  avatar as kitAvatar,
  brandSeller,
  checkBadge,
  contactIcon,
  createBrandPdf,
  drawFramedQr,
  footerCard,
  letterhead,
  routeNode,
  setText,
  type BrandPdf,
  type RGB,
  type TextStyle,
} from "@/lib/brand-docs/pdf-kit";
import type { ProposalWeight } from "@/lib/proposal/pdf-font";

import type { ProposalContent } from "./content";
import type { ProposalDesign } from "./design";
import { parseEmphasis } from "./rich-text";
import type { SheetLadder } from "./sheets";

/**
 * Общее для всех листов КП: поля, рамки нарисованного, ошибка «не влезло»
 * и набор рисования листов «Коротко», «Вопросы и ответы», «Письмо»
 * (2026-12-05). «Подробно» (`pdf.ts`) берёт отсюда поля и ошибку и
 * реэкспортирует их — прежние импорты из `./pdf` не меняются.
 *
 * Вёрстка новых листов — та же «измерить, потом рисовать»: сухой проход
 * (`draw: false`) только мерит и записывает рамки, рисующий — рисует то же
 * самое. Не влезло — ступень плотности `s` меньше (отступы × s, кегли
 * мягче), до `SHEET_MIN_SCALE`; влезло с запасом — свободное место
 * раздаётся на промежутки листа (не больше `maxExtra` на каждый), чтобы
 * лист не был пустым снизу.
 */

export const PAGE_W = BRAND_PAGE.w;
export const PAGE_H = BRAND_PAGE.h;
export const MARGIN_X = BRAND_PAGE.side;
/** Верх шапки и низ подвала. */
export const MARGIN_TOP = 5;
export const MARGIN_BOTTOM = 5;

export type PdfBox = { x0: number; y0: number; x1: number; y1: number; what: string };

export const PROPOSAL_OVERFLOW_MESSAGE = "КП не помещается на один лист A4 — сократите адресата, обращение, вступление или список «Что входит»";

/** Лист не поместился даже на самой мелкой ступени: API отвечает 422 с этим текстом, а не 500. */
export class ProposalOverflowError extends Error {
  readonly sphere: string;

  constructor(sphere: string) {
    super(PROPOSAL_OVERFLOW_MESSAGE);
    this.name = "ProposalOverflowError";
    this.sphere = sphere;
  }
}

export type ProposalPdfRender = {
  buffer: Buffer;
  pages: number;
  bounds: PdfBox[];
  /** Ступень плотности, на которой всё поместилось (1 — как в образце). */
  scale: number;
  qr: { url: string; box: PdfBox; module: number };
};

/** Самая мелкая ступень новых листов: ниже текст становится мелким для письма клиенту. */
export const SHEET_MIN_SCALE = 0.55;

const X = BRAND_PAGE.side;
const W = BRAND_PAGE.contentW;
/** Шаг и радиус точек маршрута (как в утверждённых эскизах). */
const DOT_STEP = 1.6;
const DOT_R = 0.22;

export type SheetQr = { box: PdfBox; module: number };

/** Что вернула вёрстка листа: низ потока, предел для него (верх нижней зоны) и QR. */
export type SheetFrame = { bottom: number; limit: number; qr: SheetQr };

type Align = "left" | "center" | "right";

/** Кусок слова одним начертанием; пробел перед словом — в начале его первого куска. */
type RichPiece = { text: string; style: TextStyle };
/** Строка помеченного абзаца: куски со сдвигом от начала строки и ширина строки. */
type RichRow = { pieces: Array<RichPiece & { x: number }>; width: number };

/** Жирное в абзаце (2026-12-05): начертание на ступень плотнее и основной цвет текста. */
function strongStyle(style: TextStyle): TextStyle {
  return { ...style, weight: (style.weight ?? "regular") === "regular" ? "semibold" : "extrabold", color: C.ink };
}

/**
 * Слова абзаца с «**…**»: слово — куски подряд без пробела, у каждого своё
 * начертание («**месте**:» — жирное «месте» и обычное «:»). Неразрывный пробел
 * слово не делит. Пометок нет — `null`: абзац идёт прежним путём.
 */
function richWords(value: string, style: TextStyle): RichPiece[][] | null {
  const parts = parseEmphasis(value);
  if (!parts.some((part) => part.strong)) return null;
  const strong = strongStyle(style);
  const words: RichPiece[][] = [];
  let word: RichPiece[] = [];
  for (const part of parts) {
    for (const chunk of part.text.split(/([ \t\n]+)/)) {
      if (!chunk) continue;
      if (/^[ \t\n]+$/.test(chunk)) {
        if (word.length) words.push(word);
        word = [];
      } else {
        word.push({ text: chunk, style: part.strong ? strong : style });
      }
    }
  }
  if (word.length) words.push(word);
  return words;
}

/** Рисовальщик листа: в сухом режиме только мерит и записывает рамки. */
export class PdfSheet {
  readonly bounds: PdfBox[] = [];
  readonly draw: boolean;
  /** Ступень плотности. */
  readonly s: number;

  constructor(
    readonly pdf: BrandPdf,
    opts: { draw: boolean; scale: number },
  ) {
    this.draw = opts.draw;
    this.s = opts.scale;
  }

  /** Кегль на текущей ступени: мягче отступов, чтобы текст оставался читаемым. */
  fs(pt: number): number {
    return pt * (0.75 + 0.25 * this.s);
  }

  /** Отступ на текущей ступени. */
  gap(mm: number): number {
    return mm * this.s;
  }

  style(pt: number, weight: ProposalWeight = "regular", color: RGB = C.ink): TextStyle {
    return { size: this.fs(pt), weight, color };
  }

  /** Высота строки над базовой линией и под ней — те же доли, что у рамок текста. */
  ascent(style: TextStyle): number {
    return 0.78 * style.size * PT;
  }

  descent(style: TextStyle): number {
    return 0.24 * style.size * PT;
  }

  /** Базовая линия следующего блока: низ строки `prev`, отступ на ступени, верх строки `next`. */
  below(base: number, prev: TextStyle, gapMm: number, next: TextStyle): number {
    return base + this.descent(prev) + this.gap(gapMm) + this.ascent(next);
  }

  /** Посчитать вёрстку куска на сухой копии (тот же PDF и ступень): рамки листа не меняются. */
  measure<T>(fn: (dry: PdfSheet) => T): T {
    return fn(new PdfSheet(this.pdf, { draw: false, scale: this.s }));
  }

  mark(x0: number, y0: number, x1: number, y1: number, what: string): PdfBox {
    const box = { x0, y0, x1, y1, what };
    this.bounds.push(box);
    return box;
  }

  /** Самый низ рамок, чьё имя начинается с `prefix` (0 — таких нет). */
  bottomOf(prefix: string): number {
    return this.bounds.reduce((low, box) => (box.what.startsWith(prefix) ? Math.max(low, box.y1) : low), 0);
  }

  width(value: string, style: TextStyle): number {
    setText(this.pdf, style);
    return this.pdf.doc.getTextWidth(value);
  }

  wrap(value: string, width: number, style: TextStyle): string[] {
    setText(this.pdf, style);
    return this.pdf.doc.splitTextToSize(value, width) as string[];
  }

  /** Строка на базовой линии `base`; `x` — левый край, центр или правый край. */
  text(value: string, x: number, base: number, style: TextStyle, align: Align = "left", what = "text"): PdfBox {
    const w = this.width(value, style);
    const x0 = align === "left" ? x : align === "center" ? x - w / 2 : x - w;
    if (this.draw) this.pdf.doc.text(value, x0, base);
    return this.mark(x0, base - this.ascent(style), x0 + w, base + this.descent(style), what);
  }

  /**
   * Строки абзаца с «**…**» (2026-12-05): каждое слово мерится своим
   * начертанием, перенос — жадный, по ширине. Пометок нет — `null`.
   */
  private richRows(value: string, width: number, style: TextStyle): RichRow[] | null {
    const words = richWords(value, style);
    if (!words) return null;
    const rows: RichRow[] = [];
    let pieces: RichRow["pieces"] = [];
    let used = 0;
    const place = (word: RichPiece[], lead: boolean) => {
      const parts = word.map((piece, index) => ({ ...piece, text: lead && index === 0 ? ` ${piece.text}` : piece.text }));
      const widths = parts.map((piece) => this.width(piece.text, piece.style));
      return { parts, widths, total: widths.reduce((sum, w) => sum + w, 0) };
    };
    const push = ({ parts, widths }: ReturnType<typeof place>) => {
      parts.forEach((piece, index) => {
        pieces.push({ ...piece, x: used });
        used += widths[index];
      });
    };
    for (const word of words) {
      const next = place(word, pieces.length > 0);
      if (pieces.length > 0 && used + next.total > width + 1e-9) {
        rows.push({ pieces, width: used });
        pieces = [];
        used = 0;
        push(place(word, false));
      } else {
        push(next);
      }
    }
    if (pieces.length) rows.push({ pieces, width: used });
    return rows;
  }

  /**
   * Абзац по ширине «флагом» (или каждая строка по центру/справа от `x`); `lineHeight` — множитель
   * кегля. Возвращает базовую линию последней строки. «**…**» — жирным: слова одного начертания
   * рисуются вместе, рамка строки — по её измеренной ширине.
   */
  para(value: string, x: number, firstBase: number, width: number, style: TextStyle, lineHeight: number, what = "text", align: Align = "left"): number {
    const step = style.size * PT * lineHeight;
    const rich = this.richRows(value, width, style);
    if (!rich) {
      const rows = this.wrap(value, width, style);
      rows.forEach((row, index) => this.text(row, x, firstBase + index * step, style, align, what));
      return firstBase + Math.max(0, rows.length - 1) * step;
    }
    rich.forEach((row, index) => {
      const base = firstBase + index * step;
      const x0 = align === "left" ? x : align === "center" ? x - row.width / 2 : x - row.width;
      if (this.draw) {
        for (let i = 0; i < row.pieces.length; ) {
          const first = row.pieces[i];
          let text = "";
          while (i < row.pieces.length && row.pieces[i].style === first.style) text += row.pieces[i++].text;
          setText(this.pdf, first.style);
          this.pdf.doc.text(text, x0 + first.x, base);
        }
      }
      this.mark(x0, base - this.ascent(style), x0 + row.width, base + this.descent(style), what);
    });
    return firstBase + Math.max(0, rich.length - 1) * step;
  }

  /**
   * Абзац по ширине, как в Word (владелец, 2026-12-11): строки, кроме последней, растянуты
   * пробелами до правого края; разрыв шире 6 пробелов (одно длинное слово в узкой колонке) —
   * строка остаётся «флагом». «**…**» — жирным. Возвращает базовую линию последней строки.
   */
  paraJustified(value: string, x: number, firstBase: number, width: number, style: TextStyle, lineHeight: number, what = "text"): number {
    const step = style.size * PT * lineHeight;
    const words: RichPiece[][] =
      richWords(value, style) ??
      value
        .split(/[ \t\n]+/)
        .filter(Boolean)
        .map((word) => [{ text: word, style }]);
    const space = this.width(" ", style);
    type Word = { pieces: RichPiece[]; w: number };
    const rows: Word[][] = [];
    let row: Word[] = [];
    let used = 0;
    for (const pieces of words) {
      const item = { pieces, w: pieces.reduce((sum, piece) => sum + this.width(piece.text, piece.style), 0) };
      const add = (row.length ? space : 0) + item.w;
      if (row.length && used + add > width + 1e-9) {
        rows.push(row);
        row = [item];
        used = item.w;
      } else {
        row.push(item);
        used += add;
      }
    }
    if (row.length) rows.push(row);
    rows.forEach((items, index) => {
      const base = firstBase + index * step;
      const natural = items.reduce((sum, item) => sum + item.w, 0);
      let gap = space;
      if (index < rows.length - 1 && items.length > 1) {
        const stretched = (width - natural) / (items.length - 1);
        if (stretched <= space * 6) gap = stretched;
      }
      let cx = x;
      for (const item of items) {
        if (this.draw) {
          let px = cx;
          for (const piece of item.pieces) {
            setText(this.pdf, piece.style);
            this.pdf.doc.text(piece.text, px, base);
            px += this.width(piece.text, piece.style);
          }
        }
        cx += item.w + gap;
      }
      this.mark(x, base - this.ascent(style), Math.min(x + width, cx - gap), base + this.descent(style), what);
    });
    return firstBase + Math.max(0, rows.length - 1) * step;
  }

  /** Расстояние от первой базовой линии абзаца до последней (с «**…**» — по строкам жирного абзаца). */
  paraHeight(value: string, width: number, style: TextStyle, lineHeight: number): number {
    const rows = this.richRows(value, width, style)?.length ?? this.wrap(value, width, style).length;
    return Math.max(0, rows - 1) * style.size * PT * lineHeight;
  }

  fill(x: number, y: number, w: number, h: number, color: RGB, radius = 0, what = "fill"): PdfBox {
    if (this.draw) {
      this.pdf.doc.setFillColor(...color);
      if (radius > 0) this.pdf.doc.roundedRect(x, y, w, h, radius, radius, "F");
      else this.pdf.doc.rect(x, y, w, h, "F");
    }
    return this.mark(x, y, x + w, y + h, what);
  }

  hline(x1: number, y: number, x2: number, color: RGB = C.border2, width = 0.25, what = "line"): PdfBox {
    if (this.draw) {
      this.pdf.doc.setDrawColor(...color);
      this.pdf.doc.setLineWidth(width);
      this.pdf.doc.line(x1, y, x2, y);
    }
    return this.mark(Math.min(x1, x2), y - width / 2, Math.max(x1, x2), y + width / 2, what);
  }

  /** Точечная линия маршрута по горизонтали. */
  dotted(x1: number, y: number, x2: number, what = "dotted"): PdfBox {
    const count = Math.max(0, Math.floor((x2 - x1) / DOT_STEP + 1e-9));
    if (this.draw) {
      this.pdf.doc.setFillColor(...C.lilac);
      for (let i = 0; i <= count; i += 1) this.pdf.doc.circle(x1 + i * DOT_STEP, y, DOT_R, "F");
    }
    return this.mark(x1 - DOT_R, y - DOT_R, x1 + count * DOT_STEP + DOT_R, y + DOT_R, what);
  }

  circle(cx: number, cy: number, r: number, color: RGB, what = "circle"): PdfBox {
    if (this.draw) {
      this.pdf.doc.setFillColor(...color);
      this.pdf.doc.circle(cx, cy, r, "F");
    }
    return this.mark(cx - r, cy - r, cx + r, cy + r, what);
  }

  /** Кольцо маршрута: первое залито, остальные полые. */
  node(cx: number, cy: number, first: boolean, what = "node"): PdfBox {
    const r = first ? 1.48 : 1.35;
    if (this.draw) routeNode(this.pdf, cx, cy, first, r);
    return this.mark(cx - r, cy - r, cx + r, cy + r, what);
  }

  check(cx: number, cy: number, size: number, what = "check"): PdfBox {
    if (this.draw) checkBadge(this.pdf, cx, cy, size);
    return this.mark(cx - size / 2, cy - size / 2, cx + size / 2, cy + size / 2, what);
  }

  icon(kind: "phone" | "mail", x: number, y: number, size: number, what = "icon"): PdfBox {
    if (this.draw) contactIcon(this.pdf, kind, x, y, size);
    return this.mark(x, y, x + size, y + size, what);
  }

  avatar(cx: number, cy: number, r: number, initials: string, what = "avatar"): PdfBox {
    if (this.draw) kitAvatar(this.pdf, cx, cy, r, initials);
    return this.mark(cx - r, cy - r, cx + r, cy + r, what);
  }

  /** QR в рамке размером `size` (рамка — `what`); возвращает окно самого кода и сторону модуля. */
  qr(url: string, x: number, y: number, size: number, what = "qr"): SheetQr {
    let code = { x: x + size * 0.075, y: y + size * 0.075, size: size * 0.85 };
    let cell: number;
    if (this.draw) {
      const drawn = drawFramedQr(this.pdf, url, { x, y, size }, { ecc: "M" });
      code = drawn.code;
      cell = drawn.module;
    } else {
      cell = code.size / QRCode.create(url, { errorCorrectionLevel: "M" }).modules.size;
    }
    this.mark(x, y, x + size, y + size, what);
    return { box: { x0: code.x, y0: code.y, x1: code.x + code.size, y1: code.y + code.size, what: "qr-window" }, module: cell };
  }

  /** Нижняя зона листа (призыв, подпись, QR): поток в неё не заходит — проверяют тесты. */
  zone(y0: number, what = "zone"): PdfBox {
    return this.mark(X, y0, X + W, BRAND_CONTENT_BOTTOM, what);
  }
}

// ───────────────────────────── общие куски листов ─────────────────────────────

/** Строка «не является офертой» у низа содержимого (последняя строка — на `BRAND_CONTENT_BOTTOM`). Возвращает верх первой строки. */
export function bottomDisclaimer(p: PdfSheet, text: string): number {
  const st = p.style(7.5, "regular", C.faint);
  const rows = p.wrap(text, W, st);
  const step = st.size * PT * 1.35;
  const first = BRAND_CONTENT_BOTTOM - (rows.length - 1) * step;
  rows.forEach((row, index) => p.text(row, X, first + index * step, st, "left", "disclaimer"));
  return first - p.ascent(st);
}

/** Лесенка цен плитками в одну строку на всю ширину набора; ступень клиента — индиго. Кегль ужимается под ширину плитки. Возвращает низ. */
export function ladderTiles(p: PdfSheet, ladder: SheetLadder, top: number): number {
  const n = ladder.steps.length;
  const gapX = 3;
  const cw = (W - gapX * (n - 1)) / n;
  const inner = cw - 3;
  const fit = (pt: number, weight: ProposalWeight, values: string[]): number => {
    const st = p.style(pt, weight);
    const widest = Math.max(...values.map((value) => p.width(value, st)));
    return widest > inner ? (st.size * inner) / widest : st.size;
  };
  const rangeSize = fit(8.5, "regular", ladder.steps.map((step) => step.label));
  const priceSize = fit(11, "semibold", ladder.steps.map((step) => step.price));
  const rangeBase = top + p.gap(3.2) + p.ascent(p.style(8.5));
  const priceBase = rangeBase + p.descent(p.style(8.5)) + p.gap(1.6) + p.ascent(p.style(11));
  const bottom = priceBase + p.descent(p.style(11)) + p.gap(3);
  ladder.steps.forEach((step, index) => {
    const cx = X + index * (cw + gapX);
    p.fill(cx, top, cw, bottom - top, step.current ? C.indigoDeep : C.tint, 2.5, "flow-tile");
    p.text(step.label, cx + cw / 2, rangeBase, { size: rangeSize, weight: "regular", color: step.current ? C.white : C.muted }, "center", "flow-tile-range");
    p.text(step.price, cx + cw / 2, priceBase, { size: priceSize, weight: "semibold", color: step.current ? C.white : C.ink }, "center", "flow-tile-price");
  });
  return bottom;
}

/** Подпись отправителя: аватар, «С уважением,» (если задано), имя, должность, телефон и почта. Возвращает низ блока. */
export function senderBlock(p: PdfSheet, d: ProposalDesign, x: number, y: number, width: number, regards: string | null): number {
  const r = 5.5;
  p.avatar(x + r, y + r, r, d.sender.initials);
  const tx = x + 15;
  const tw = width - 15;
  const nameSt = p.style(11.5, "semibold");
  let c: number;
  if (regards) {
    const regSt = p.style(9.5, "regular", C.muted);
    const regLast = p.para(regards, tx, y + p.ascent(regSt), tw, regSt, 1.2, "sender-regards");
    c = p.para(d.sender.displayName, tx, p.below(regLast, regSt, 1.45, nameSt), tw, nameSt, 1.2, "sender-name");
  } else {
    c = p.para(d.sender.displayName, tx, y + p.ascent(nameSt), tw, nameSt, 1.2, "sender-name");
  }
  let last: TextStyle = nameSt;
  if (d.sender.position) {
    const posSt = p.style(9, "regular", C.muted);
    c = p.para(d.sender.position, tx, p.below(c, last, 1.3, posSt), tw, posSt, 1.3, "sender-position");
    last = posSt;
  }
  const contactSt = p.style(9.5, "regular", C.ink2);
  for (const [kind, value] of [
    ["phone", d.contact.phone],
    ["mail", d.contact.email],
  ] as const) {
    if (!value) continue;
    c = p.below(c, last, 1.8, contactSt);
    p.icon(kind, tx, c - 2.5, 2.9, "sender-icon");
    p.text(value, tx + 4.6, c, contactSt, "left", "sender-contact");
    last = contactSt;
  }
  return Math.max(c + p.descent(last), y + 2 * r);
}

/**
 * Подгонка листа под A4: ступень 1, если влезает; иначе самая крупная
 * ступень, на которой влезает (до `SHEET_MIN_SCALE`); иначе ошибка 422.
 * Свободное место — поровну на `gaps` промежутков, не больше `maxExtra`.
 */
export function fitProposalSheet(args: {
  content: ProposalContent;
  title: string;
  gaps: number;
  maxExtra: number;
  compose: (sheet: PdfSheet, extra: number) => SheetFrame;
}): ProposalPdfRender {
  const { content, title, gaps, maxExtra, compose } = args;
  const measure = createBrandPdf({ title });
  const dry = (scale: number, extra: number) => compose(new PdfSheet(measure, { draw: false, scale }), extra);
  const fits = (scale: number) => {
    const frame = dry(scale, 0);
    return frame.bottom <= frame.limit;
  };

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

  const base = dry(scale, 0);
  let extra = gaps > 0 ? Math.max(0, Math.min(maxExtra, (base.limit - base.bottom) / gaps)) : 0;
  if (extra > 0) {
    // Вёрстка тратит запас ровно на `gaps` промежутков; если нет — без запаса, но без наезда.
    const spread = dry(scale, extra);
    if (spread.bottom > spread.limit + 1e-6) extra = 0;
  }

  const pdf = createBrandPdf({ title, subject: "СЕТАП — электронные журналы" });
  const sheet = new PdfSheet(pdf, { draw: true, scale });
  const seller = brandSeller({ ...content.design.seller, phone: content.design.contact.phone || COMPANY_PHONES_LINE, site: "wesetup.ru" });
  letterhead(pdf, seller);
  footerCard(pdf, seller);
  sheet.mark(X, MARGIN_TOP, X + W, MARGIN_TOP + 26, "letterhead");
  sheet.mark(X, PAGE_H - MARGIN_BOTTOM - 7, X + W, PAGE_H - MARGIN_BOTTOM, "footer");
  const frame = compose(sheet, extra);
  return {
    buffer: Buffer.from(pdf.doc.output("arraybuffer")),
    pages: pdf.doc.getNumberOfPages(),
    bounds: sheet.bounds,
    scale,
    qr: { url: content.design.contact.qrUrl, box: frame.qr.box, module: frame.qr.module },
  };
}
