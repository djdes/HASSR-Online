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
 * «Чек-лист» — регулярное письмо «что проверить на неделе / в сезон»:
 * тёмная шапка с крупным заголовком, под ней лист с разделами («Каждый
 * день», «Раз в неделю»…) и пустыми квадратами-галочками, внизу совет и
 * кнопка в кабинет. Письмо полезно само по себе — его распечатывают и
 * вешают на кухне, — а кнопка ведёт туда, где те же проверки отмечаются
 * с телефона.
 *
 * Чистый модуль: его читают и поля формы в браузере
 * (`src/components/mailing/fields/checklist.tsx`), и серверный шаблон
 * (`checklist.ts`).
 */

export type ChecklistSection = {
  /** «Каждый день», «Раз в неделю». */
  title: string;
  /** Пункты — по одному на строку в форме. */
  items: string[];
};

export type ChecklistMailPayload = {
  subject: string;
  /** Строка-анонс в списке писем; пусто — первые слова вступления. */
  preheader: string;
  /** Плашка над заголовком: «Чек-лист на неделю». */
  kicker: string;
  headline: string;
  /** Вступление: простая разметка и переменные, как у «Сообщения». */
  intro: string;
  sections: ChecklistSection[];
  /** Совет под списком — например, как отмечать с телефона. Можно пусто. */
  tip: string;
  shortBody: string;
  buttonText: string;
  buttonUrl: string;
  fallbacks: RegularFallbacks;
};

export const CHECKLIST_SECTIONS_MAX = 4;
export const CHECKLIST_ITEMS_MAX = 8;
export const CHECKLIST_LIMITS = { kicker: 40, section: 40, item: 160, tip: 300 } as const;

/** Готовый чек-лист на неделю — общие требования СанПиН для общепита. */
export function defaultChecklistPayload(): ChecklistMailPayload {
  return {
    subject: "Чек-лист на неделю: что проверить на кухне",
    preheader: "Ежедневные, еженедельные и ежемесячные проверки на одном листе — можно распечатать.",
    kicker: "Чек-лист на неделю",
    headline: "Пять минут в понедельник — и журналы в порядке до пятницы",
    intro:
      "Здравствуйте, {имя}!\n\n" +
      "Собрали проверки, о которых чаще всего забывают в суете смены. Распечатайте лист для кухни или отмечайте то же самое в WeSetup.",
    sections: [
      {
        title: "Каждый день",
        items: [
          "Температура холодильников и морозильных камер — утром и вечером",
          "Осмотр сотрудников перед сменой в гигиеническом журнале",
          "Бракераж готовых блюд перед раздачей",
          "Уборка и дезинфекция по графику",
        ],
      },
      {
        title: "Раз в неделю",
        items: [
          "Сроки годности продуктов на складе и в холодильниках",
          "Все ли журналы за неделю заполнены — без пропусков по дням",
          "Запас моющих и дезинфицирующих средств",
        ],
      },
      {
        title: "Раз в месяц",
        items: [
          "Генеральная уборка помещений",
          "Медицинские книжки: у кого скоро медосмотр",
        ],
      },
    ],
    tip: "В WeSetup эти проверки отмечаются с телефона по QR-коду на стене. Запись сразу попадает в журнал с датой, временем и именем сотрудника.",
    shortBody: "",
    buttonText: "Открыть журналы",
    buttonUrl: "/journals",
    fallbacks: defaultRegularFallbacks(),
  };
}

function coerceSection(raw: unknown): ChecklistSection {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const items = Array.isArray(r.items) ? r.items.slice(0, CHECKLIST_ITEMS_MAX * 2).map((v) => str(v, 600)) : [];
  return { title: str(r.title, 200), items };
}

/** Данные из черновика (что угодно) → форма с нужными полями. */
export function coerceChecklistPayload(raw: unknown): ChecklistMailPayload {
  const base = defaultChecklistPayload();
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const sections = Array.isArray(r.sections) ? r.sections.slice(0, CHECKLIST_SECTIONS_MAX).map(coerceSection) : base.sections;
  return {
    subject: strOr(r.subject, 1000, base.subject),
    preheader: strOr(r.preheader, 1000, base.preheader),
    kicker: strOr(r.kicker, 200, base.kicker),
    headline: strOr(r.headline, 1000, base.headline),
    intro: strOr(r.intro, 20000, base.intro),
    sections,
    tip: strOr(r.tip, 2000, base.tip),
    shortBody: str(r.shortBody, 4000),
    buttonText: strOr(r.buttonText, 200, base.buttonText),
    buttonUrl: strOr(r.buttonUrl, 2000, base.buttonUrl),
    fallbacks: coerceFallbacks(r.fallbacks),
  };
}

export function validateChecklistPayload(
  raw: unknown
): { ok: true; payload: ChecklistMailPayload } | { ok: false; error: string } {
  const c = coerceChecklistPayload(raw);
  const payload: ChecklistMailPayload = {
    subject: oneLine(c.subject),
    preheader: oneLine(c.preheader),
    kicker: oneLine(c.kicker),
    headline: oneLine(c.headline),
    intro: multiLine(c.intro),
    sections: c.sections
      .map((s) => ({ title: oneLine(s.title), items: s.items.map(oneLine).filter(Boolean) }))
      // Раздел без названия и пунктов (добавили и не заполнили) молча убираем.
      .filter((s) => s.title || s.items.length),
    tip: oneLine(c.tip),
    shortBody: multiLine(c.shortBody),
    buttonText: oneLine(c.buttonText),
    buttonUrl: c.buttonUrl.trim(),
    fallbacks: trimFallbacks(c.fallbacks),
  };
  const common = checkCommon(payload);
  if (common) return { ok: false, error: common };
  if (payload.kicker.length > CHECKLIST_LIMITS.kicker) return { ok: false, error: `Плашка — не длиннее ${CHECKLIST_LIMITS.kicker} знаков` };
  if (payload.tip.length > CHECKLIST_LIMITS.tip) return { ok: false, error: `Совет — не длиннее ${CHECKLIST_LIMITS.tip} знаков` };
  if (!payload.sections.length) return { ok: false, error: "Добавьте хотя бы один раздел с пунктами" };
  for (const [i, s] of payload.sections.entries()) {
    const n = `Раздел ${i + 1}`;
    if (!s.title) return { ok: false, error: `${n}: напишите название — например, «Каждый день»` };
    if (s.title.length > CHECKLIST_LIMITS.section) return { ok: false, error: `${n}: название — не длиннее ${CHECKLIST_LIMITS.section} знаков` };
    if (!s.items.length) return { ok: false, error: `${n}: добавьте хотя бы один пункт` };
    if (s.items.length > CHECKLIST_ITEMS_MAX) return { ok: false, error: `${n}: не больше ${CHECKLIST_ITEMS_MAX} пунктов` };
    const long = s.items.findIndex((item) => item.length > CHECKLIST_LIMITS.item);
    if (long >= 0) return { ok: false, error: `${n}, пункт ${long + 1}: не длиннее ${CHECKLIST_LIMITS.item} знаков` };
  }
  const button = checkButton(payload.buttonText, payload.buttonUrl);
  if (button) return { ok: false, error: button };
  return { ok: true, payload };
}

/** Сколько всего пунктов — для строки «9 проверок» в шапке. */
export function checklistCount(payload: Pick<ChecklistMailPayload, "sections">): number {
  return payload.sections.reduce((sum, s) => sum + s.items.length, 0);
}

/** «1 проверка», «3 проверки», «9 проверок». */
export function checksLabel(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  const word = mod10 === 1 && mod100 !== 11 ? "проверка" : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? "проверки" : "проверок";
  return `${n} ${word}`;
}
