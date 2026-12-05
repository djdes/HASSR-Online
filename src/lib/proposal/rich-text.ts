/**
 * Жирное выделение в текстах КП (2026-12-05): «**текст**» — жирным в письме,
 * в Telegram, в MAX (там это и есть markdown) и в листах «Коротко», «Вопросы
 * и ответы», «Письмо». Пара звёздочек считается выделением, только если между
 * ними есть текст без пробелов по краям: «2 ** 3», одиночные и пустые «****»
 * остаются как написаны. Чистые функции, без DOM — для сервера и окна.
 */

export type EmphasisPart = { text: string; strong: boolean };

const MARK = "**";

/** Текст → куски: обычные и жирные, по порядку; пустой текст — пустой список. */
export function parseEmphasis(text: string): EmphasisPart[] {
  const parts: EmphasisPart[] = [];
  let plain = "";
  let index = 0;
  while (index < text.length) {
    const open = text.indexOf(MARK, index);
    if (open === -1) {
      plain += text.slice(index);
      break;
    }
    const close = text.indexOf(MARK, open + MARK.length);
    const inner = close === -1 ? "" : text.slice(open + MARK.length, close);
    if (inner.length > 0 && !/^\s|\s$/.test(inner)) {
      plain += text.slice(index, open);
      if (plain) parts.push({ text: plain, strong: false });
      plain = "";
      parts.push({ text: inner, strong: true });
      index = close + MARK.length;
    } else {
      // Не пара: звёздочки остаются текстом, ищем дальше.
      plain += text.slice(index, open + MARK.length);
      index = open + MARK.length;
    }
  }
  if (plain) parts.push({ text: plain, strong: false });
  return parts;
}

/** Текст без разметки: парные «**» убраны, остальное — как было. */
export function stripEmphasis(text: string): string {
  return parseEmphasis(text)
    .map((part) => part.text)
    .join("");
}

/** Абзацы — как в письме (`messageHtml`): по пустой строке. */
const PARAGRAPH_BREAK = /(\n{2,})/;

/**
 * «Ж» в окне КП: выделение [from, end) → «**…**». Каждый абзац выделения —
 * своей парой: письмо делит текст на абзацы по пустой строке, и одна пара
 * через абзац осталась бы там звёздочками. Пробелы по краям остаются снаружи;
 * пустое выделение — «****» с курсором внутри. После — выделен сам текст.
 */
export function emphasizeSelection(value: string, from: number, end: number): { value: string; selectFrom: number; selectTo: number } {
  const picked = value.slice(from, end);
  if (!picked.trim()) {
    const caret = from + MARK.length;
    return { value: `${value.slice(0, from)}${MARK}${MARK}${value.slice(end)}`, selectFrom: caret, selectTo: caret };
  }
  let wrapped = "";
  let selectFrom = -1;
  let selectTo = -1;
  for (const piece of picked.split(PARAGRAPH_BREAK)) {
    const core = piece.trim();
    if (!core) {
      wrapped += piece;
      continue;
    }
    const lead = piece.indexOf(core);
    const start = from + wrapped.length + lead + MARK.length;
    if (selectFrom === -1) selectFrom = start;
    selectTo = start + core.length;
    wrapped += `${piece.slice(0, lead)}${MARK}${core}${MARK}${piece.slice(lead + core.length)}`;
  }
  return { value: `${value.slice(0, from)}${wrapped}${value.slice(end)}`, selectFrom, selectTo };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function escapeTelegram(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** HTML письма: текст экранирован, жирное — `<strong>` (со своим стилем, если задан). */
export function emphasisHtml(text: string, strongStyle?: string): string {
  const open = strongStyle ? `<strong style="${strongStyle}">` : "<strong>";
  return parseEmphasis(text)
    .map((part) => (part.strong ? `${open}${escapeHtml(part.text)}</strong>` : escapeHtml(part.text)))
    .join("");
}

/** HTML для Telegram (`parse_mode: "HTML"`): экранированы `& < >`, жирное — `<b>`. */
export function emphasisTelegram(text: string): string {
  return parseEmphasis(text)
    .map((part) => (part.strong ? `<b>${escapeTelegram(part.text)}</b>` : escapeTelegram(part.text)))
    .join("");
}
