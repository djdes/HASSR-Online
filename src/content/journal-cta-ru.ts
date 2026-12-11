/**
 * Подписи кнопок и призывов на странице журнала с его названием (аудит SEO
 * 2026-12-10): одни и те же пять фраз шли на 45 страницах `/journals-info/*`
 * дословно и читались поисковиком как шаблонный текст. Только русская версия —
 * остальные языки берут общие строки из словаря.
 */
export type JournalCtaRu = {
  sampleDescription: string;
  videoLead: string;
  freeDescription: string;
  finalBody: string;
  constructorLead: string;
};

function days(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return "день";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "дня";
  return "дней";
}

export function journalCtaRu(name: string, trialDays: number): JournalCtaRu {
  const title = `«${name.trim()}»`;
  return {
    sampleDescription: `Нажмите «Скачать PDF» и укажите название организации — оно сразу подставится в шапку формы ${title}.`,
    videoLead: `Минута о том, как сотрудник отмечает запись по QR-коду с телефона, а руководитель видит пропуски, — так же ведётся и ${title}.`,
    freeDescription: `${trialDays} ${days(trialDays)} — ${title} и все остальные журналы без ограничений и без карты.`,
    finalBody: `Сотрудники отмечают записи с телефона, система напоминает о пропусках, а перед проверкой ${title} выгружается в PDF в форме СанПиН.`,
    constructorLead: `Поменяйте название, колонки и число строк в форме ${title} — PDF с вашей шапкой придёт на почту.`,
  };
}
