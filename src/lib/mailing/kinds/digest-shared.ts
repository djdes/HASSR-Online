import { isSafeLinkUrl } from "../text-format";
import {
  checkButton,
  checkCommon,
  coerceFallbacks,
  defaultRegularFallbacks,
  multiLine,
  oneLine,
  str,
  strOr,
  trimFallbacks,
  type RegularFallbacks,
} from "./regular-shared";

/**
 * «Дайджест» — регулярное письмо «что нового в сервисе»: номер выпуска,
 * крупный заголовок, вступление и 1–5 новостей с номерами 01, 02, 03…
 * Первая новость — главная, на подложке. Шлётся раз в неделю или месяц:
 * меняются только тексты, картинку генерировать не нужно.
 *
 * Чистый модуль: его читают и поля формы в браузере
 * (`src/components/mailing/fields/digest.tsx`), и серверный шаблон
 * (`digest.ts`).
 */

export type DigestItem = {
  /** Раздел над заголовком новости: «Журналы», «Проверки». Можно пусто. */
  tag: string;
  title: string;
  /** Текст новости — простой, без разметки и переменных. */
  text: string;
  /** Ссылка «Подробнее»: адрес https://… или путь сайта; пусто — без ссылки. */
  linkText: string;
  linkUrl: string;
};

export type DigestMailPayload = {
  subject: string;
  /** Строка-анонс в списке писем; пусто — первые слова вступления. */
  preheader: string;
  /** Подпись выпуска над заголовком: «Выпуск № 12 · ноябрь». */
  edition: string;
  headline: string;
  /** Вступление: простая разметка и переменные, как у «Сообщения». */
  intro: string;
  items: DigestItem[];
  /** Подпись под новостями — от кого письмо. */
  signature: string;
  shortBody: string;
  buttonText: string;
  buttonUrl: string;
  fallbacks: RegularFallbacks;
};

export const DIGEST_ITEMS_MIN = 1;
export const DIGEST_ITEMS_MAX = 5;
export const DIGEST_LIMITS = {
  edition: 60,
  tag: 30,
  title: 90,
  text: 400,
  linkText: 30,
  signature: 120,
} as const;

export function emptyDigestItem(): DigestItem {
  return { tag: "", title: "", text: "", linkText: "Подробнее", linkUrl: "" };
}

/** Готовый выпуск: всё — правда о том, что уже есть в кабинете. */
export function defaultDigestPayload(): DigestMailPayload {
  return {
    subject: "Что нового в WeSetup: языки для сотрудников и режим проверки",
    preheader: "Три обновления месяца — коротко и по делу, на две минуты чтения.",
    edition: "Выпуск месяца",
    headline: "Что нового в WeSetup",
    intro:
      "Здравствуйте, {имя}!\n\n" +
      "Собрали обновления месяца, которые уже работают в вашем кабинете. Ничего включать не нужно — всё на месте.",
    items: [
      {
        tag: "Сотрудники",
        title: "Журналы — на родном языке сотрудника",
        text:
          "Интерфейс теперь есть на таджикском, армянском, киргизском, немецком и французском. " +
          "Повар отмечает температуру и уборку на понятном ему языке, а журнал остаётся на русском — для проверки.",
        linkText: "Открыть журналы",
        linkUrl: "/journals",
      },
      {
        tag: "Проверки",
        title: "«Пришла проверка» — всё для инспектора на одном экране",
        text:
          "Журналы за нужный период, документы и отметки сотрудников собраны в одном месте. " +
          "Показываете с телефона или печатаете в один клик.",
        linkText: "Как это выглядит",
        linkUrl: "/inspection",
      },
      {
        tag: "Гигиена",
        title: "Повторная отметка по QR не снимает допуск",
        text:
          "Если сотрудник случайно отсканировал QR-код второй раз, допуск к смене сохраняется. " +
          "Меньше лишних звонков управляющему в начале дня.",
        linkText: "",
        linkUrl: "",
      },
    ],
    signature: "Команда WeSetup",
    shortBody: "",
    buttonText: "Открыть кабинет",
    buttonUrl: "/dashboard",
    fallbacks: defaultRegularFallbacks(),
  };
}

function coerceItem(raw: unknown): DigestItem {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    tag: str(r.tag, 200),
    title: str(r.title, 400),
    text: str(r.text, 2000),
    linkText: str(r.linkText, 200),
    linkUrl: str(r.linkUrl, 2000),
  };
}

/** Данные из черновика (что угодно) → форма с нужными полями. */
export function coerceDigestPayload(raw: unknown): DigestMailPayload {
  const base = defaultDigestPayload();
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const items = Array.isArray(r.items) ? r.items.slice(0, DIGEST_ITEMS_MAX).map(coerceItem) : base.items;
  return {
    subject: strOr(r.subject, 1000, base.subject),
    preheader: strOr(r.preheader, 1000, base.preheader),
    edition: strOr(r.edition, 200, base.edition),
    headline: strOr(r.headline, 1000, base.headline),
    intro: strOr(r.intro, 20000, base.intro),
    items,
    signature: strOr(r.signature, 400, base.signature),
    shortBody: str(r.shortBody, 4000),
    buttonText: strOr(r.buttonText, 200, base.buttonText),
    buttonUrl: strOr(r.buttonUrl, 2000, base.buttonUrl),
    fallbacks: coerceFallbacks(r.fallbacks),
  };
}

export function validateDigestPayload(raw: unknown): { ok: true; payload: DigestMailPayload } | { ok: false; error: string } {
  const c = coerceDigestPayload(raw);
  const payload: DigestMailPayload = {
    subject: oneLine(c.subject),
    preheader: oneLine(c.preheader),
    edition: oneLine(c.edition),
    headline: oneLine(c.headline),
    intro: multiLine(c.intro),
    items: c.items
      .map((item) => ({
        tag: oneLine(item.tag),
        title: oneLine(item.title),
        text: multiLine(item.text).replace(/\s*\n\s*/g, " "),
        linkText: oneLine(item.linkText),
        linkUrl: item.linkUrl.trim(),
      }))
      // Совсем пустую карточку (добавили и не заполнили) молча убираем.
      .filter((item) => item.tag || item.title || item.text || item.linkUrl),
    signature: oneLine(c.signature),
    shortBody: multiLine(c.shortBody),
    buttonText: oneLine(c.buttonText),
    buttonUrl: c.buttonUrl.trim(),
    fallbacks: trimFallbacks(c.fallbacks),
  };
  const common = checkCommon(payload);
  if (common) return { ok: false, error: common };
  if (payload.edition.length > DIGEST_LIMITS.edition) return { ok: false, error: `Подпись выпуска — не длиннее ${DIGEST_LIMITS.edition} знаков` };
  if (payload.signature.length > DIGEST_LIMITS.signature) return { ok: false, error: `Подпись — не длиннее ${DIGEST_LIMITS.signature} знаков` };
  if (payload.items.length < DIGEST_ITEMS_MIN) return { ok: false, error: "Добавьте хотя бы одну новость" };
  for (const [i, item] of payload.items.entries()) {
    const n = `Новость ${i + 1}`;
    if (!item.title) return { ok: false, error: `${n}: напишите заголовок` };
    if (item.title.length > DIGEST_LIMITS.title) return { ok: false, error: `${n}: заголовок — не длиннее ${DIGEST_LIMITS.title} знаков` };
    if (item.tag.length > DIGEST_LIMITS.tag) return { ok: false, error: `${n}: раздел — не длиннее ${DIGEST_LIMITS.tag} знаков` };
    if (!item.text) return { ok: false, error: `${n}: напишите пару предложений` };
    if (item.text.length > DIGEST_LIMITS.text) return { ok: false, error: `${n}: текст — не длиннее ${DIGEST_LIMITS.text} знаков` };
    if (item.linkUrl) {
      if (!isSafeLinkUrl(item.linkUrl)) return { ok: false, error: `${n}: ссылка — адрес https://… или путь сайта вида /journals` };
      if (!item.linkText) return { ok: false, error: `${n}: у ссылки нет текста — напишите «Подробнее» или уберите ссылку` };
      if (item.linkText.length > DIGEST_LIMITS.linkText) return { ok: false, error: `${n}: текст ссылки — не длиннее ${DIGEST_LIMITS.linkText} знаков` };
    }
  }
  const button = checkButton(payload.buttonText, payload.buttonUrl);
  if (button) return { ok: false, error: button };
  return { ok: true, payload };
}

/** «1» → «01»: номер новости в письме. */
export function digestNumber(index: number): string {
  return String(index + 1).padStart(2, "0");
}
