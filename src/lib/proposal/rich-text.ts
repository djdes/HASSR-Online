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
