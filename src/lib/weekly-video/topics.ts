/**
 * Темы еженедельного видео: ротация, от самой давней. Формулировки — только
 * о том, что есть в продукте (электронные журналы, QR, автозаполнение,
 * датчики температуры, уведомления в Telegram/MAX, PDF для проверки).
 */

export const SCREEN_KEYS = ["dashboard", "grid", "inspection", "journals", "monitoring", "qr", "staff"] as const;
export type ScreenKey = (typeof SCREEN_KEYS)[number];

export type VideoTopic = { key: string; title: string; angle: string; screens: ScreenKey[] };

export const VIDEO_TOPICS: VideoTopic[] = [
  {
    key: "paper-vs-digital",
    title: "Электронные журналы вместо бумажных",
    angle: "Чем электронный журнал удобнее тетрадки: запись с именем и временем, ничего не теряется и не мнётся.",
    screens: ["journals", "dashboard"],
  },
  {
    key: "inspection-ready",
    title: "Проверка Роспотребнадзора: журналы под рукой",
    angle: "Как подготовиться к проверке спокойно: журналы за период собираются и выгружаются в PDF.",
    screens: ["inspection", "journals"],
  },
  {
    key: "autofill",
    title: "Автозаполнение журналов",
    angle: "Рутинные записи сервис подставляет сам, а сотрудник правит только исключения.",
    screens: ["grid", "journals"],
  },
  {
    key: "temperature-sensors",
    title: "Датчики температуры и контроль холодильников",
    angle: "Датчики передают температуру в журнал, а при выходе за норму приходит уведомление.",
    screens: ["monitoring", "dashboard"],
  },
  {
    key: "qr-for-staff",
    title: "QR-коды для сотрудников",
    angle: "Сотрудник сканирует QR на оборудовании и заполняет запись с телефона, без поиска тетрадки.",
    screens: ["qr", "staff"],
  },
  {
    key: "haccp-basics",
    title: "ХАССП в электронном виде",
    angle: "Как контрольные точки и записи по ХАССП живут в одном сервисе, а не в разрозненных файлах.",
    screens: ["journals", "dashboard"],
  },
  {
    key: "cleaning-control",
    title: "Контроль уборки и дезинфекции",
    angle: "Графики уборки, отметки исполнителей и видимые пропуски для управляющего.",
    screens: ["grid", "staff"],
  },
  {
    key: "staff-bot",
    title: "Telegram и MAX для персонала",
    angle: "Напоминания о журналах приходят сотрудникам в мессенджер, и записи не забываются.",
    screens: ["staff", "qr"],
  },
  {
    key: "manager-overview",
    title: "Обзор для руководителя: что заполнено, а что нет",
    angle: "Руководитель видит по каждой точке, какие журналы закрыты, а где есть пропуски.",
    screens: ["dashboard", "grid"],
  },
  {
    key: "paper-to-digital-day",
    title: "Как перейти с бумаги на электронные журналы",
    angle: "Как начать: завести заведение, выбрать журналы, раздать QR сотрудникам и попробовать бесплатно.",
    screens: ["journals", "qr", "dashboard"],
  },
  {
    key: "staff-access",
    title: "Сотрудники и роли: кто что заполняет",
    angle: "Каждая запись подписана сотрудником, а доступы настраиваются по ролям.",
    screens: ["staff", "journals"],
  },
  {
    key: "alerts-night",
    title: "Температура вышла за норму: узнать сразу",
    angle: "Уведомление при выходе температуры за норму по данным датчиков, чтобы быстрее среагировать.",
    screens: ["monitoring", "dashboard"],
  },
  {
    key: "multi-location",
    title: "Несколько точек в одном кабинете",
    angle: "Сеть или несколько заведений: журналы и сотрудники по каждой точке, общая картина у управляющего.",
    screens: ["dashboard", "grid"],
  },
  {
    key: "mistakes-in-journals",
    title: "Частые ошибки в журналах и как их избежать",
    angle: "Пропущенные дни, записи задним числом и нечитаемый почерк: что из этого решает электронный журнал.",
    screens: ["journals", "inspection"],
  },
];

/** Тема, ни разу не публиковавшаяся (по порядку списка), иначе с самой ранней последней публикацией. */
export function pickTopic(published: Array<{ topicKey: string; publishedAt: Date }>): VideoTopic {
  const last = new Map<string, number>();
  for (const p of published) {
    const t = p.publishedAt.getTime();
    if (t > (last.get(p.topicKey) ?? -Infinity)) last.set(p.topicKey, t);
  }
  const fresh = VIDEO_TOPICS.find((t) => !last.has(t.key));
  if (fresh) return fresh;
  let best = VIDEO_TOPICS[0];
  for (const t of VIDEO_TOPICS) if ((last.get(t.key) ?? 0) < (last.get(best.key) ?? 0)) best = t;
  return best;
}
