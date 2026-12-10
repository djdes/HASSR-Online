/**
 * Рубрика «Фишка дня» — вертикальные ролики 10 с (Reels, Shorts, VK Клипы,
 * TikTok). Один шаблон (`remotion/daily-tip.tsx`), на каждый день — запись
 * здесь: хук, боль, три шага решения, результат. Новый выпуск = новая
 * запись в `REELS_TIPS`, рендер — `npm run video:render:reels`.
 *
 * Монтаж по правилам коротких видео: хук в первые 1,5 с, смена кадра
 * каждые 1,3–2 с, крупные субтитры (смотрят без звука), концовка
 * склеивается с началом (зацикливание). Звук — трендовый трек добавляют
 * в приложении площадки при публикации, поэтому ролик без звука.
 *
 * Только то, что есть в продукте (см. llms.txt): QR, автозаполнение,
 * уведомления в Telegram, PDF для проверки, 14 дней бесплатно.
 */

export const REELS_FPS = 30;
export const REELS_SIZE = { width: 1080, height: 1920 } as const;
export const REELS_FRAMES = 10 * REELS_FPS;

/** Отрезки ролика в кадрах: [начало, конец). */
export const REELS_TIMELINE = {
  hook: [0, 45],
  pain: [45, 105],
  steps: [105, 225],
  result: [225, 270],
  cta: [270, 300],
} as const;

/** Длина одного шага решения (их три). */
export const REELS_STEP_FRAMES = (REELS_TIMELINE.steps[1] - REELS_TIMELINE.steps[0]) / 3;

/** Что показывает телефон в шагах решения. */
export type ReelsVisual = "qr" | "autofill" | "alert" | "pdf";

export type ReelsTip = {
  id: string;
  /** Номер выпуска в плашке «Фишка дня #N». */
  number: number;
  /** Хук: 2–6 слов, первое, что видят. `*слово*` — акцентом. */
  hook: string;
  /** Боль: как без сетапа. */
  pain: string;
  /** Три коротких шага решения — субтитры под телефоном. */
  steps: [string, string, string];
  visual: ReelsVisual;
  /** Итог крупно и пояснение. */
  result: string;
  resultNote: string;
  /** Подпись к публикации. */
  caption: string;
};

export const REELS_TIPS: ReelsTip[] = [
  {
    id: "qr-10-sec",
    number: 1,
    hook: "Журнал холодильников за *10 секунд*",
    pain: "Тетрадка, ручка и «дорисуем перед проверкой»",
    steps: ["Сканируешь *QR* на холодильнике", "Вводишь *температуру*", "Запись с *именем и временем*"],
    visual: "qr",
    result: "10 сек",
    resultNote: "вместо поиска тетрадки",
    caption:
      "Фишка дня #1: журнал температуры холодильников — по QR с телефона. Повар сканирует наклейку, вводит цифру — запись с именем и временем готова.\n\n14 дней бесплатно → wesetup.ru",
  },
  {
    id: "autofill",
    number: 2,
    hook: "Журналы, которые *заполняются сами*",
    pain: "Каждый день одно и то же: уборка, лампы, холодильники",
    steps: ["Ставишь *расписание*", "Записи появляются *сами*", "Ты только *проверяешь*"],
    visual: "autofill",
    result: "0 минут",
    resultNote: "на рутинные записи",
    caption:
      "Фишка дня #2: автозаполнение. Уборки, бактерицидные лампы, холодильники — записи по расписанию, без «дорисовки» в конце месяца.\n\n14 дней бесплатно → wesetup.ru",
  },
  {
    id: "alert",
    number: 3,
    hook: "Холодильник *сломался ночью?*",
    pain: "Утром — испорченный товар и пустой журнал",
    steps: ["Температура *вышла за норму*", "Тебе приходит *уведомление*", "Успеваешь *спасти продукты*"],
    visual: "alert",
    result: "+6 °C",
    resultNote: "узнаёшь сразу, а не утром",
    caption:
      "Фишка дня #3: контроль норм. Температура вышла за допустимый диапазон — руководитель сразу получает уведомление в Telegram.\n\n14 дней бесплатно → wesetup.ru",
  },
  {
    id: "pdf",
    number: 4,
    hook: "Пришёл *Роспотребнадзор*",
    pain: "Папки, тетради, половины записей нет",
    steps: ["Открываешь *кабинет*", "Выбираешь *журналы*", "Скачиваешь *PDF*"],
    visual: "pdf",
    result: "1 минута",
    resultNote: "и все журналы на столе",
    caption:
      "Фишка дня #4: проверка Роспотребнадзора без паники. Все журналы — в PDF за минуту: распечатали или показали с экрана.\n\n14 дней бесплатно → wesetup.ru",
  },
];

export function reelsTip(id: string): ReelsTip {
  const tip = REELS_TIPS.find((item) => item.id === id);
  if (!tip) throw new Error(`Нет выпуска «${id}». Есть: ${REELS_TIPS.map((item) => item.id).join(", ")}`);
  return tip;
}

/** «Журнал за *10 секунд*» → куски с признаком акцента. */
export function accentParts(text: string): Array<{ text: string; accent: boolean }> {
  return text
    .split(/(\*[^*]+\*)/)
    .filter(Boolean)
    .map((part) => (part.startsWith("*") && part.endsWith("*") ? { text: part.slice(1, -1), accent: true } : { text: part, accent: false }));
}

/** Слова с признаком акцента — для появления по одному слову. */
export function accentWords(text: string): Array<{ word: string; accent: boolean }> {
  return accentParts(text).flatMap((part) =>
    part.text
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => ({ word, accent: part.accent })),
  );
}
