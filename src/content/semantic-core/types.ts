/**
 * Семантическое ядро сайта (таблица «Санпин_1.xlsx», спека
 * `.agent/tasks/semantic-core-2026-12/spec.md`): у каждой страницы карты свой
 * список запросов, и все они должны встретиться в её тексте — по одному
 * разу, в естественной форме, без повторов.
 */

export type SemanticSection = {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
};

export type SemanticFaqItem = { q: string; a: string };

/** Бланк для скачивания на новой странице: колонки печатной формы. */
export type SemanticBlank = {
  /** Название бланка в PDF и в окне скачивания. */
  name: string;
  columns: string[];
  /** Одна строка «зачем этот бланк» — в окне скачивания и в /blanki. */
  why: string;
};

export type SemanticPageText = {
  /** Совпадает с `id` в core.json. */
  id: string;
  /** `<title>` без « — WeSetup», до 50 знаков. Не задан — остаётся прежний. */
  title?: string;
  /** `<meta name="description">`, 70–160 знаков. */
  description?: string;
  /** Абзац под H1 (новые страницы). */
  lead?: string;
  sections: SemanticSection[];
  faq?: SemanticFaqItem[];
  /** Бланк для скачивания (новые страницы журналов, актов, графиков). */
  blank?: SemanticBlank;
  /**
   * Запросы, которые нельзя вписать в текст по-человечески: опечатки,
   * латиница вперемешку с кириллицей, чужие бренды. Ключ — запрос из
   * core.json, значение — причина. Не больше 10 % запросов страницы.
   */
  skipped?: Record<string, string>;
};

export type SemanticPageKind =
  /** Существующая страница журнала `/journals-info/<код>`. */
  | "journal"
  /** Новая страница в `/journals-info/<слаг>` без журнала в кабинете. */
  | "journal-new"
  /** Существующая посадочная (главная, ниши, приказы, СанПиН). */
  | "landing"
  /** Новая отдельная страница (акты, приказ, график, чек-лист). */
  | "page-new"
  /** Существующая статья блога — текст добавляется блоком под статьёй. */
  | "blog"
  /** Новая статья блога — текст целиком в prisma/seed-articles.ts. */
  | "blog-new";

export type SemanticGroup = "home" | "journals" | "orders" | "acts" | "docs" | "checklists" | "blog";

export type SemanticCoreEntry = {
  id: string;
  row: number;
  name: string;
  h1: string;
  path: string;
  kind: SemanticPageKind;
  group: SemanticGroup;
  /** [запрос, частотность «!» за месяц] */
  queries: Array<[string, number]>;
};
