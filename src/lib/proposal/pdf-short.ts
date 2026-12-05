import { BRAND_COLORS as C, BRAND_CONTENT_BOTTOM, BRAND_CONTENT_TOP, BRAND_PAGE, PT, type TextStyle } from "@/lib/brand-docs/pdf-kit";
import type { ProposalWeight } from "@/lib/proposal/pdf-font";

import type { ProposalContent } from "./content";
import type { ProposalDesign } from "./design";
import { fitProposalSheet, type PdfSheet, type ProposalPdfRender, type SheetFrame, type SheetQr } from "./pdf-sheet";
import type { ProposalShortSheet, SheetLadder } from "./sheets";

/**
 * КП «Коротко» (2026-12-05, утверждённый эскиз): крупный заголовок, одна цена
 * крупно в светлой плашке, лесенка цен плитками (ступень клиента — индиго),
 * четыре пункта с галочками; внизу — линия, «Попробуйте 14 дней бесплатно»,
 * подпись и QR 34 мм. Тексты — из `content.sheet` (`sheets.ts`).
 */

const X = BRAND_PAGE.side;
const W = BRAND_PAGE.contentW;
const R = X + W;
const QR_SIZE = 34;
/** Поле внутри плашки цены. */
const PANEL_PAD = 9;

export function renderShortPdf(content: ProposalContent): ProposalPdfRender {
  const sheet = content.sheet;
  if (sheet?.kind !== "short") throw new Error("renderShortPdf: лист не «Коротко»");
  const d = content.design;
  return fitProposalSheet({
    content,
    title: `Коммерческое предложение WeSetup — ${d.planName}`,
    // Запас раздаётся перед заголовком, перед ценой, перед пунктами и по четверти — между пунктами.
    gaps: 3.75,
    maxExtra: 14,
    compose: (p, extra) => composeShort(p, sheet, d, extra),
  });
}

function composeShort(p: PdfSheet, sh: ProposalShortSheet, d: ProposalDesign, extra: number): SheetFrame {
  const zone = bottomZone(p, sh, d);

  const kickerSt = p.style(10, "semibold", C.indigoDeep);
  const dateSt = p.style(9.5, "regular", C.muted);
  let y = BRAND_CONTENT_TOP + p.ascent(kickerSt);
  p.text(sh.date, R, y, dateSt, "right", "flow-date");
  y = p.para(sh.kicker, X, y, W - p.width(sh.date, dateSt) - 6, kickerSt, 1.3, "flow-kicker");
  let prev = kickerSt;
  if (sh.addressee) {
    const addrSt = p.style(9.5, "regular", C.muted);
    y = p.para(sh.addressee, X, p.below(y, prev, 1.5, addrSt), W, addrSt, 1.35, "flow-addressee");
    prev = addrSt;
  }

  const titleSt = p.style(30, "extrabold");
  y = p.below(y, prev, 8, titleSt) + extra;
  sh.headline.forEach((row, index) => {
    if (index > 0) y += titleSt.size * PT * 1.12;
    y = p.para(row, X, y, W, titleSt, 1.12, "flow-title");
  });
  const subSt = p.style(12.5, "regular", C.ink2);
  y = p.para(sh.sub, X, p.below(y, titleSt, 6.5, subSt), W, subSt, 1.4, "flow-sub");

  // Цена — одна, крупно; плашка по высоте текста.
  const panelTop = y + p.descent(subSt) + p.gap(8) + extra;
  const individual = d.price.individual !== null;
  const panelBottom = p.measure((dry) => pricePanel(dry, sh, individual, panelTop));
  p.fill(X, panelTop, W, panelBottom - panelTop, C.tint2, 4, "flow-price-panel");
  pricePanel(p, sh, individual, panelTop);
  let edge = panelBottom;

  if (sh.ladder) {
    const capSt = p.style(9.5, "regular", C.muted);
    const capLast = p.para(sh.ladder.caption, X, edge + p.gap(5.4) + p.ascent(capSt), W, capSt, 1.3, "flow-ladder-caption");
    edge = tiles(p, sh.ladder, capLast + p.descent(capSt) + p.gap(2.7));
  }
  if (sh.validUntil) {
    const validSt = p.style(9.5, "semibold");
    const last = p.para(sh.validUntil, X, edge + p.gap(4.2) + p.ascent(validSt), W, validSt, 1.3, "flow-valid");
    edge = last + p.descent(validSt);
  }

  // Что получите — четыре строки с галочками.
  const bulletSt = p.style(12, "regular");
  const badge = 5.2 * (bulletSt.size / 12);
  let base = edge + p.gap(9) + extra + p.ascent(bulletSt);
  sh.bullets.forEach((item, index) => {
    if (index > 0) base += bulletSt.size * PT * 1.45 + p.gap(3.1) + extra * 0.25;
    p.check(X + badge / 2, base - bulletSt.size * PT * 0.35, badge, "flow-check");
    base = p.para(item, X + 9.5, base, W - 9.5, bulletSt, 1.3, "flow-bullet");
  });
  if (sh.extras) {
    const extrasSt = p.style(9, "regular", C.muted);
    p.para(sh.extras, X, p.below(base, bulletSt, 5, extrasSt), W, extrasSt, 1.35, "flow-extras");
  }

  return { bottom: p.bottomOf("flow-"), limit: zone.top - p.gap(8), qr: zone.qr };
}

/** Плашка цены: подпись, сумма с единицей справа, пояснение и строка скидки. Возвращает низ плашки. */
function pricePanel(p: PdfSheet, sh: ProposalShortSheet, individual: boolean, top: number): number {
  const px = X + PANEL_PAD;
  const iw = W - 2 * PANEL_PAD;
  const { price } = sh;
  const labelSt = p.style(10, "semibold", C.muted);
  const labelLast = p.para(price.label, px, top + p.gap(7) + p.ascent(labelSt), iw, labelSt, 1.3, "flow-price-label");

  const unit0 = p.style(13, "semibold");
  const unit1 = p.style(13, "regular", C.ink2);
  const unitW = Math.max(p.width(price.unit[0], unit0), p.width(price.unit[1], unit1));
  // Сумма — 46 pt; длинная (с единицей не помещается в строку плашки) — мельче, но не меньше 28 pt.
  let amountSt = p.style(46, "extrabold", C.indigoDeep);
  const room = iw - 6 - unitW;
  const amountW = p.width(price.amount, amountSt);
  if (amountW > room) amountSt = { ...amountSt, size: Math.max(p.fs(28), (amountSt.size * room) / amountW) };
  const amountBase = labelLast + p.descent(labelSt) + p.gap(5) + p.ascent(amountSt);
  const amountBox = p.text(price.amount, px, amountBase, amountSt, "left", "flow-price-amount");
  const ux = amountBox.x1 + 6;
  const u0 = amountBase - amountSt.size * PT * 0.43;
  p.text(price.unit[0], ux, u0, unit0, "left", "flow-price-unit");
  const u1 = p.para(price.unit[1], ux, u0 + unit1.size * PT * 1.35, R - PANEL_PAD - ux, unit1, 1.3, "flow-price-unit");

  let last = amountBase;
  let lastSt: TextStyle = amountSt;
  if (u1 + p.descent(unit1) > amountBase + p.descent(amountSt)) {
    last = u1;
    lastSt = unit1;
  }
  for (const [value, size, weight, color] of [
    [price.note, individual ? 10.5 : 9.5, individual ? "semibold" : "regular", individual ? C.ink : C.muted],
    [sh.discountNote, 9, "regular", C.indigoDeep],
  ] as const) {
    if (!value) continue;
    const st = p.style(size, weight as ProposalWeight, color);
    last = p.para(value, px, p.below(last, lastSt, lastSt === amountSt ? 3 : 1.2, st), iw, st, 1.35, "flow-price-note");
    lastSt = st;
  }
  return last + p.descent(lastSt) + p.gap(5.5);
}

/** Лесенка цен плитками в одну строку; ступень клиента — индиго. Кегль ужимается под ширину плитки. Возвращает низ. */
function tiles(p: PdfSheet, ladder: SheetLadder, top: number): number {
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

/**
 * Нижняя зона: линия, призыв, подпись отправителя, QR с подписью и строка
 * «не является офертой» у самого низа содержимого. Высота — по содержимому.
 */
function bottomZone(p: PdfSheet, sh: ProposalShortSheet, d: ProposalDesign): { top: number; qr: SheetQr } {
  const discSt = p.style(7.5, "regular", C.faint);
  const discRows = p.wrap(d.disclaimer, W, discSt);
  const discStep = discSt.size * PT * 1.35;
  const discFirst = BRAND_CONTENT_BOTTOM - (discRows.length - 1) * discStep;
  const height = p.measure((dry) => zoneContent(dry, sh, d, 0).bottom);
  const top = discFirst - p.ascent(discSt) - p.gap(3) - height;
  p.zone(top);
  const { qr } = zoneContent(p, sh, d, top);
  discRows.forEach((row, index) => p.text(row, X, discFirst + index * discStep, discSt, "left", "disclaimer"));
  return { top, qr };
}

function zoneContent(p: PdfSheet, sh: ProposalShortSheet, d: ProposalDesign, top: number): { bottom: number; qr: SheetQr } {
  p.hline(X, top, R, C.border2, 0.25, "zone-line");
  const qx = R - QR_SIZE;
  const qy = top + p.gap(6);
  const qr = p.qr(d.contact.qrUrl, qx, qy, QR_SIZE);
  const capSt = p.style(8, "regular", C.muted);
  const capBase = qy + QR_SIZE + p.gap(1.6) + p.ascent(capSt);
  p.text(d.contact.qrCaption, R, capBase, capSt, "right", "qr-caption");

  const textW = qx - 8 - X;
  const ctaSt = p.style(17, "extrabold");
  let b = p.para(sh.cta.title, X, top + p.gap(5) + p.ascent(ctaSt), textW, ctaSt, 1.15, "cta-title");
  const ctaTextSt = p.style(10.5, "regular", C.ink2);
  b = p.para(sh.cta.pdfText, X, p.below(b, ctaSt, 2, ctaTextSt), textW, ctaTextSt, 1.4, "cta-text");
  const senderBottom = senderBlock(p, d, X, b + p.descent(ctaTextSt) + p.gap(4.5), textW);
  return { bottom: Math.max(senderBottom, capBase + p.descent(capSt)), qr };
}

/** Подпись без «С уважением»: аватар, имя, должность, телефон и почта. Возвращает низ блока. */
function senderBlock(p: PdfSheet, d: ProposalDesign, x: number, y: number, width: number): number {
  const r = 5.5;
  p.avatar(x + r, y + r, r, d.sender.initials);
  const tx = x + 15;
  const tw = width - 15;
  const nameSt = p.style(11.5, "semibold");
  let c = p.para(d.sender.displayName, tx, y + p.ascent(nameSt), tw, nameSt, 1.2, "sender-name");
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
