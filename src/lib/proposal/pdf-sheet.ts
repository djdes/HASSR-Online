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

  /** Абзац «флагом» по ширине; `lineHeight` — множитель кегля. Возвращает базовую линию последней строки. */
  para(value: string, x: number, firstBase: number, width: number, style: TextStyle, lineHeight: number, what = "text"): number {
    const step = style.size * PT * lineHeight;
    const rows = this.wrap(value, width, style);
    rows.forEach((row, index) => this.text(row, x, firstBase + index * step, style, "left", what));
    return firstBase + Math.max(0, rows.length - 1) * step;
  }

  /** Расстояние от первой базовой линии абзаца до последней. */
  paraHeight(value: string, width: number, style: TextStyle, lineHeight: number): number {
    return Math.max(0, this.wrap(value, width, style).length - 1) * style.size * PT * lineHeight;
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
    let module: number;
    if (this.draw) {
      const drawn = drawFramedQr(this.pdf, url, { x, y, size }, { ecc: "M" });
      code = drawn.code;
      module = drawn.module;
    } else {
      module = code.size / QRCode.create(url, { errorCorrectionLevel: "M" }).modules.size;
    }
    this.mark(x, y, x + size, y + size, what);
    return { box: { x0: code.x, y0: code.y, x1: code.x + code.size, y1: code.y + code.size, what: "qr-window" }, module };
  }

  /** Нижняя зона листа (призыв, подпись, QR): поток в неё не заходит — проверяют тесты. */
  zone(y0: number, what = "zone"): PdfBox {
    return this.mark(X, y0, X + W, BRAND_CONTENT_BOTTOM, what);
  }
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

  const pdf = createBrandPdf({ title, subject: "WeSetup — электронные журналы" });
  const sheet = new PdfSheet(pdf, { draw: true, scale });
  const seller = brandSeller({ ...content.design.seller, site: "wesetup.ru" });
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
