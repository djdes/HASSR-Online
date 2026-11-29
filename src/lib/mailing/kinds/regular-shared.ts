import { isSafeLinkUrl } from "../text-format";

/**
 * Общее для писем «на постоянную основу» — «Дайджест» и «Чек-лист». Их
 * шлют каждую неделю или месяц без генерации картинки: всё письмо —
 * живая вёрстка. Чистый модуль: его читают и поля формы в браузере, и
 * серверные шаблоны.
 */

export type RegularFallbacks = { name: string; company: string; sphere: string };

export const REGULAR_SUBJECT_MAX = 150;
export const REGULAR_PREHEADER_MAX = 150;
export const REGULAR_HEADLINE_MAX = 120;
export const REGULAR_INTRO_MAX = 2000;
export const REGULAR_SHORT_BODY_MAX = 1000;
export const REGULAR_BUTTON_TEXT_MAX = 40;

export function defaultRegularFallbacks(): RegularFallbacks {
  return { name: "коллеги", company: "ваше заведение", sphere: "общепит" };
}

export function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

/** Строка из черновика: не строка — значение по умолчанию. */
export function strOr(value: unknown, max: number, fallback: string): string {
  return typeof value === "string" ? value.slice(0, max) : fallback;
}

/** Однострочное поле: пробелы и переносы схлопываются. */
export function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Многострочное поле: переносы Windows → `\n`, края обрезаны. */
export function multiLine(value: string): string {
  return value.replace(/\r\n?/g, "\n").trim();
}

export function coerceFallbacks(raw: unknown): RegularFallbacks {
  const base = defaultRegularFallbacks();
  const f = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    name: strOr(f.name, 60, base.name),
    company: strOr(f.company, 60, base.company),
    sphere: strOr(f.sphere, 60, base.sphere),
  };
}

export function trimFallbacks(f: RegularFallbacks): RegularFallbacks {
  return { name: f.name.trim(), company: f.company.trim(), sphere: f.sphere.trim() };
}

/** Кнопка необязательна, но если начата — нужны и текст, и безопасная ссылка. */
export function checkButton(text: string, url: string): string | null {
  if (!text && !url) return null;
  if (!text) return "У кнопки нет текста — напишите его или уберите ссылку";
  if (text.length > REGULAR_BUTTON_TEXT_MAX) return `Текст кнопки — не длиннее ${REGULAR_BUTTON_TEXT_MAX} знаков`;
  if (!url) return "У кнопки нет ссылки — вставьте её или уберите текст";
  if (!isSafeLinkUrl(url)) return "Ссылка кнопки — адрес https://… или путь сайта вида /journals";
  return null;
}

/** Общие поля письма: тема, прехедер, заголовок, вступление, короткий текст. */
export function checkCommon(p: {
  subject: string;
  preheader: string;
  headline: string;
  intro: string;
  shortBody: string;
}): string | null {
  if (!p.subject) return "Напишите тему письма";
  if (p.subject.length > REGULAR_SUBJECT_MAX) return `Тема — не длиннее ${REGULAR_SUBJECT_MAX} знаков`;
  if (p.preheader.length > REGULAR_PREHEADER_MAX) return `Прехедер — не длиннее ${REGULAR_PREHEADER_MAX} знаков`;
  if (!p.headline) return "Напишите заголовок письма";
  if (p.headline.length > REGULAR_HEADLINE_MAX) return `Заголовок — не длиннее ${REGULAR_HEADLINE_MAX} знаков`;
  if (p.intro.length > REGULAR_INTRO_MAX) return `Вступление — не длиннее ${REGULAR_INTRO_MAX} знаков`;
  if (p.shortBody.length > REGULAR_SHORT_BODY_MAX) {
    return `Короткий текст для Telegram и MAX — не длиннее ${REGULAR_SHORT_BODY_MAX} знаков`;
  }
  return null;
}

const NBSP = " ";
/** Предлоги, союзы и частицы, которые не оставляем в конце строки. */
const SHORT_WORD = /(?<![\p{L}\p{N}])(\p{Script=Cyrillic}{1,2}|для|без|под|над|при|про|или|изо|обо|ото|что|как|раз)[ \t]+(?=[\p{L}\p{N}«"(])/giu;
const NUMBER_WORD = /(?<![\p{L}\p{N}.,])(\p{N}+)[ \t]+(?=[\p{L}%₽№])/gu;
const BEFORE_DASH = /[ \t]+(—|–)(?=[ \t])/g;

/**
 * Слова через дефис («QR-коду», «чек-лист») не рвутся на строки: почтовые
 * программы переносят по дефису. На вход — уже экранированный текст без тегов.
 */
export function nowrapHyphens(escapedText: string): string {
  return escapedText.replace(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)+/gu, (word) => `<span style="white-space:nowrap">${word}</span>`);
}

/**
 * Русская типографика для текстов письма: короткие предлоги и союзы
 * («в», «на», «и», «для»…) склеиваются со следующим словом, число — с
 * единицей («14 дней», «5 %»), тире не начинает строку. Переносы строк не
 * трогаются — на них держится разметка абзацев.
 */
export function typograph(text: string): string {
  let out = text.replace(BEFORE_DASH, `${NBSP}$1`).replace(NUMBER_WORD, `$1${NBSP}`);
  // Повтором — цепочки «и в», «а на»: первое совпадение съедает пробел второго.
  for (let i = 0; i < 3; i += 1) {
    const next = out.replace(SHORT_WORD, `$1${NBSP}`);
    if (next === out) break;
    out = next;
  }
  return out;
}
