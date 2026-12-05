import { BRAND_COLORS as C, BRAND_CONTENT_TOP, BRAND_PAGE, PT, type TextStyle } from "@/lib/brand-docs/pdf-kit";

import type { ProposalContent } from "./content";
import type { ProposalDesign } from "./design";
import { bottomDisclaimer, fitProposalSheet, type PdfSheet, type ProposalPdfRender, type SheetFrame, type SheetQr } from "./pdf-sheet";
import type { ProposalLetterSheet } from "./sheets";

/**
 * КП «Письмо» (2026-12-05, утверждённый эскиз): дата и «Коммерческое
 * предложение» слева, адресат блоком справа (колонка 80 мм), обращение по
 * центру, три абзаца, цена — выделенный абзац с чертой индиго слева,
 * «Первые 14 дней…», подпись отправителя с QR 27 мм справа, P.S. Нижняя
 * зона — строка «не является офертой». Тексты — из `content.sheet`.
 */

const X = BRAND_PAGE.side;
const W = BRAND_PAGE.contentW;
const R = X + W;
const QR_SIZE = 27;
/** Колонка адресата справа. */
const ADDRESS_W = 80;
/** Отступ текста письма от краёв набора. */
const INDENT = 6;

export function renderLetterPdf(content: ProposalContent): ProposalPdfRender {
  const sheet = content.sheet;
  if (sheet?.kind !== "letter") throw new Error("renderLetterPdf: лист не «Письмо»");
  const d = content.design;
  return fitProposalSheet({
    content,
    title: `Коммерческое предложение WeSetup — ${d.planName}`,
    // Запас: перед обращением (1), перед абзацами (0,6), между абзацами и перед ценой (3 × 0,5),
    // перед «Первые 14 дней» (0,5), перед подписью (1), перед P.S. (0,6).
    gaps: 5.2,
    maxExtra: 14,
    compose: (p, extra) => composeLetter(p, sheet, d, extra),
  });
}

function composeLetter(p: PdfSheet, sh: ProposalLetterSheet, d: ProposalDesign, extra: number): SheetFrame {
  const zoneTop = bottomDisclaimer(p, d.disclaimer) - p.gap(2);
  p.zone(zoneTop);

  // Дата и «Коммерческое предложение» слева, адресат справа — как в деловом письме.
  const top = BRAND_CONTENT_TOP + p.gap(1.4);
  const dateSt = p.style(9.5, "regular", C.muted);
  const kickerSt = p.style(9.5, "semibold", C.indigoDeep);
  const dateBase = top + p.ascent(dateSt);
  p.text(sh.date, X, dateBase, dateSt, "left", "meta-date");
  const kickerBase = p.below(dateBase, dateSt, 1.6, kickerSt);
  p.text(sh.kicker, X, kickerBase, kickerSt, "left", "meta-kicker");
  let headerBottom = kickerBase + p.descent(kickerSt);
  const addrSt = p.style(10, "regular");
  const rows = sh.addressBlock.flatMap((line) => p.wrap(line, ADDRESS_W, addrSt));
  rows.forEach((row, index) => {
    const base = top + p.ascent(addrSt) + index * addrSt.size * PT * 1.45;
    headerBottom = Math.max(headerBottom, p.text(row, R, base, addrSt, "right", "address-line").y1);
  });

  // Обращение по центру, затем абзацы.
  const greetSt = p.style(14, "semibold");
  let y = p.para(sh.greeting, X + W / 2, headerBottom + p.gap(10) + extra + p.ascent(greetSt), W - 2 * INDENT, greetSt, 1.3, "flow-greeting", "center");
  const lx = X + INDENT;
  const lw = W - 2 * INDENT;
  const body = p.style(11, "regular", C.ink2);
  y = p.below(y, greetSt, 6.8, body) + extra * 0.6;
  sh.paragraphs.forEach((text, index) => {
    if (index > 0) y = p.below(y, body, 5.1, body) + extra * 0.5;
    y = p.para(text, lx, y, lw, body, 1.6, "flow-paragraph");
  });

  // Цена — выделенный абзац с чертой индиго слева.
  const boxTop = y + p.descent(body) + p.gap(4.2) + extra * 0.5;
  const boxBottom = p.measure((dry) => priceLines(dry, sh, lx, lw, boxTop));
  p.fill(lx, boxTop, lw, boxBottom - boxTop, C.tint, 2.5, "flow-price-box");
  p.fill(lx, boxTop, 1.3, boxBottom - boxTop, C.indigo, 0, "flow-price-bar");
  priceLines(p, sh, lx, lw, boxTop);

  y = p.para(sh.closing.pdf, lx, boxBottom + p.gap(4.5) + extra * 0.5 + p.ascent(body), lw, body, 1.6, "flow-closing");

  const sign = signature(p, sh, d, lx, y + p.descent(body) + p.gap(9) + extra);

  // P.S.
  const psSt = p.style(10.5, "semibold", C.indigoDeep);
  const psBase = sign.bottom + p.gap(7) + extra * 0.6 + p.ascent(psSt);
  const label = p.text("P.S.", lx, psBase, psSt, "left", "flow-ps");
  p.para(sh.ps, label.x1 + 2.2, psBase, lx + lw - label.x1 - 2.2, p.style(10.5, "regular", C.ink2), 1.5, "flow-ps-text");

  return { bottom: p.bottomOf("flow-"), limit: zoneTop - p.gap(3), qr: sign.qr };
}

/** Строки цены в плашке: первая — полужирная. Возвращает низ плашки. */
function priceLines(p: PdfSheet, sh: ProposalLetterSheet, lx: number, lw: number, top: number): number {
  let base = top + p.gap(4.4);
  let prev: TextStyle | null = null;
  for (const line of sh.price) {
    const st = line.strong ? p.style(11, "semibold") : p.style(10, "regular", C.ink2);
    base = p.para(line.text, lx + 6, prev ? p.below(base, prev, 1.6, st) : base + p.ascent(st), lw - 12, st, 1.45, "flow-price-line");
    prev = st;
  }
  return prev ? base + p.descent(prev) + p.gap(4.2) : top;
}

/** «С уважением,», имя, должность, контакты, линия подписи; QR 27 мм справа. Возвращает низ блока и QR. */
function signature(p: PdfSheet, sh: ProposalLetterSheet, d: ProposalDesign, lx: number, top: number): { bottom: number; qr: SheetQr } {
  const qx = R - INDENT - QR_SIZE;
  const qr = p.qr(d.contact.qrUrl, qx, top, QR_SIZE, "flow-qr");
  const capSt = p.style(8, "regular", C.muted);
  const capBase = top + QR_SIZE + p.gap(1.6) + p.ascent(capSt);
  p.text(d.contact.qrCaption, qx + QR_SIZE, capBase, capSt, "right", "flow-qr-caption");

  const tw = qx - 6 - lx;
  const regSt = p.style(11, "regular", C.ink2);
  let base = p.para(sh.regards, lx, top + p.ascent(regSt), tw, regSt, 1.3, "flow-regards");
  const nameSt = p.style(13, "semibold");
  base = p.para(d.sender.displayName, lx, p.below(base, regSt, 2.5, nameSt), tw, nameSt, 1.2, "flow-sender-name");
  let last: TextStyle = nameSt;
  if (d.sender.position) {
    const posSt = p.style(9.5, "regular", C.muted);
    base = p.para(d.sender.position, lx, p.below(base, last, 1.7, posSt), tw, posSt, 1.3, "flow-sender-position");
    last = posSt;
  }
  const contactSt = p.style(10, "regular", C.ink2);
  for (const [kind, value] of [
    ["phone", d.contact.phone],
    ["mail", d.contact.email],
  ] as const) {
    if (!value) continue;
    base = p.below(base, last, 2, contactSt);
    p.icon(kind, lx, base - 2.5, 2.9, "flow-sender-icon");
    p.text(value, lx + 4.6, base, contactSt, "left", "flow-sender-contact");
    last = contactSt;
  }
  if (d.sender.signature) {
    const sigSt = p.style(10, "regular");
    base = base + p.descent(last) + p.gap(7.4) + p.ascent(sigSt);
    p.hline(lx, base, lx + 38, C.faint, 0.25, "flow-signature-line");
    p.text(d.sender.signature, lx + 41, base, sigSt, "left", "flow-signature");
    last = sigSt;
  }
  return { bottom: Math.max(base + p.descent(last), capBase + p.descent(capSt)), qr };
}
