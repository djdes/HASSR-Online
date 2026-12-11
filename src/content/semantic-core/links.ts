import { SEMANTIC_CORE, semanticH1 } from "./map";
import { queryStems } from "./coverage";
import { SEMANTIC_PAGES } from "./pages";

/**
 * Перелинковка страниц ядра (аудит SEO 2026-12-10: п. 1 и вопрос про подвал).
 *
 * Новые страницы ядра получали ссылки только из подвала и друг от друга —
 * из текстов сильных страниц на них не вело ничего. Подвал со всеми
 * страницами ядра на каждом адресе давал сотню одинаковых сквозных ссылок,
 * поэтому его сократили до хабов, а вес теперь передаётся двумя способами:
 *
 * 1. Ссылка в тексте. Где в абзаце уже стоит запрос другой страницы ядра
 *    («… ведут журнал генеральных уборок …»), фрагмент становится ссылкой.
 *    Текст ссылки — сам фрагмент в том падеже, в каком он написан, поэтому
 *    анкоры на одну страницу с разных страниц разные. Распределение общее
 *    для всего ядра: страницы с меньшим числом входящих ссылок получают их
 *    первыми, и на одну страницу из текстов ведёт не больше
 *    {@link MAX_TEXT_INBOUND} ссылок — иначе общий запрос вроде
 *    «производственный контроль» стянул бы ссылки со всех страниц.
 * 2. «Связанные страницы» — 3–4 ближайшие по смыслу страницы ядра: близость
 *    считается по пересечению слов их запросов, сначала те, у кого меньше
 *    входящих ссылок.
 *
 * Ограничения: одна ссылка на абзац, каждая страница — один раз, своя
 * страница — никогда; запросы с «поисковыми» хвостами («скачать»,
 * «бесплатно», «образец», «word», «2026»…) анкорами не берём.
 */

export type LinkSegment = string | { text: string; href: string };

/** Не больше стольких ссылок из текстов ядра на одну страницу. */
export const MAX_TEXT_INBOUND = 6;

const NOISY = /скач|бесплат|образ|бланк|word|ворд|excel|эксел|pdf|онлайн|пример|2025|2026|заполн|фото|картин|купить|цена/i;
/** Анкор только из общих слов («журналы санпин») уводил бы ссылки с любой страницы. */
const GENERIC = new Set(["журн", "журна", "журнал", "санпин", "сан", "пин", "хассп", "хасс", "haccp", "общепи", "общепит", "электрон", "электронн", "учет", "уче", "контро", "контрол"]);
const LETTER = "a-zа-яё0-9";
/** Служебные слова в начале названия журнала/документа. */
const HEAD_WORDS = /^(журнал\S*|учет\S*|учёт\S*|регистрац\S*|контрол\S*|проведени\S*|работы|ведомост\S*|график\S*|акт|чек-лист|приказ|образец)$/i;

function wordPattern(word: string): string {
  const stem = queryStems(word)[0];
  // Предлог или союз («для», «в») — как есть, без окончаний.
  return stem ? `${stem.replace(/е/g, "[её]")}[${LETTER}]*` : word.replace(/е/g, "[её]");
}

function phrasePattern(query: string): string | null {
  if (NOISY.test(query)) return null;
  const stems = queryStems(query);
  if (stems.length < 2 || stems.length > 6) return null;
  if (stems.every((stem) => GENERIC.has(stem))) return null;
  const words = query.toLowerCase().replace(/ё/g, "е").split(/[^a-zа-я0-9]+/i).filter(Boolean);
  // Слова запроса в его порядке, каждое — с любым окончанием, между ними
  // только пробелы: «журнал генеральных уборок» найдёт «журнале генеральной уборки».
  return words.map(wordPattern).join("\\s+");
}

type Target = { id: string; href: string; label: string; pattern: RegExp | null; stems: ReadonlySet<string> };

let cachedTargets: Target[] | null = null;

function targets(): Target[] {
  if (cachedTargets) return cachedTargets;
  cachedTargets = SEMANTIC_CORE.map((entry) => {
    const phrases = [...entry.queries]
      .sort((a, b) => b[0].length - a[0].length)
      .map(([query]) => phrasePattern(query))
      .filter((pattern): pattern is string => Boolean(pattern));
    // Ядро названия из H1 без служебных слов: «Журнал учёта работы
    // бактерицидной лампы» → «бактерицидной лампы». Так страница находится и
    // там, где текст упоминает предмет журнала, а не полный запрос.
    const core = (semanticH1(entry.id) ?? entry.h1)
      .replace(/\(.*?\)/g, " ")
      .split(/[:—]/)[0]
      .split(/\s+/)
      .filter(Boolean);
    while (core.length && HEAD_WORDS.test(core[0])) core.shift();
    const tail = core.length >= 2 && core.length <= 5 ? phrasePattern(core.join(" ")) : null;
    const unique = [...new Set([...phrases, ...(tail ? [tail] : [])])];
    const stems = new Set(entry.queries.flatMap(([query]) => queryStems(query)).filter((stem) => !GENERIC.has(stem)));
    return {
      id: entry.id,
      href: entry.path,
      label: semanticH1(entry.id) ?? entry.h1,
      // Длинные варианты первыми: в альтернативе выигрывает первый подошедший.
      pattern: unique.length ? new RegExp(`(?<![${LETTER}])(?:${unique.join("|")})(?![${LETTER}])`, "i") : null,
      stems,
    };
  });
  return cachedTargets;
}

/** Абзацы страницы ядра в порядке вывода — их нумерует план ссылок. */
export function semanticParagraphs(id: string): string[] {
  if (!Object.hasOwn(SEMANTIC_PAGES, id)) return [];
  return SEMANTIC_PAGES[id].sections.flatMap((section) => section.paragraphs ?? []);
}

/** Сколько ссылок уместно в тексте такой длины. */
export function linkLimit(words: number): number {
  return Math.max(2, Math.min(6, Math.round(words / 350)));
}

type Candidate = { source: string; paragraph: number; target: Target; start: number; end: number };

let cachedPlan: Map<string, Map<number, LinkSegment[]>> | null = null;
let cachedInbound: Map<string, number> | null = null;

function buildPlan(): void {
  const candidates: Candidate[] = [];
  const limits = new Map<string, number>();
  for (const entry of SEMANTIC_CORE) {
    const paragraphs = semanticParagraphs(entry.id);
    if (!paragraphs.length) continue;
    limits.set(entry.id, linkLimit(paragraphs.join(" ").split(/\s+/).length));
    paragraphs.forEach((text, paragraph) => {
      for (const target of targets()) {
        if (target.id === entry.id || target.href === entry.path || !target.pattern) continue;
        const match = target.pattern.exec(text);
        if (match) candidates.push({ source: entry.id, paragraph, target, start: match.index, end: match.index + match[0].length });
      }
    });
  }
  const inbound = new Map<string, number>();
  const outbound = new Map<string, number>();
  const usedParagraph = new Set<string>();
  const usedPair = new Set<string>();
  const plan = new Map<string, Map<number, LinkSegment[]>>();
  // Раунды: в каждом страница с наименьшим числом входящих берёт себе
  // самый длинный подходящий фрагмент, пока есть что брать.
  for (let progress = true; progress; ) {
    progress = false;
    const order = targets()
      .filter((target) => (inbound.get(target.id) ?? 0) < MAX_TEXT_INBOUND)
      .sort((a, b) => (inbound.get(a.id) ?? 0) - (inbound.get(b.id) ?? 0) || a.id.localeCompare(b.id));
    for (const target of order) {
      const pick = candidates
        .filter(
          (c) =>
            c.target.id === target.id &&
            !usedPair.has(`${c.source}>${target.id}`) &&
            !usedParagraph.has(`${c.source}#${c.paragraph}`) &&
            (outbound.get(c.source) ?? 0) < (limits.get(c.source) ?? 0),
        )
        .sort((a, b) => b.end - b.start - (a.end - a.start) || a.source.localeCompare(b.source) || a.paragraph - b.paragraph)[0];
      if (!pick) continue;
      progress = true;
      usedPair.add(`${pick.source}>${target.id}`);
      usedParagraph.add(`${pick.source}#${pick.paragraph}`);
      outbound.set(pick.source, (outbound.get(pick.source) ?? 0) + 1);
      inbound.set(target.id, (inbound.get(target.id) ?? 0) + 1);
      const text = semanticParagraphs(pick.source)[pick.paragraph];
      const pagePlan = plan.get(pick.source) ?? new Map<number, LinkSegment[]>();
      pagePlan.set(pick.paragraph, [
        ...(pick.start > 0 ? [text.slice(0, pick.start)] : []),
        { text: text.slice(pick.start, pick.end), href: target.href },
        ...(pick.end < text.length ? [text.slice(pick.end)] : []),
      ]);
      plan.set(pick.source, pagePlan);
    }
  }
  cachedPlan = plan;
  cachedInbound = inbound;
}

/** Ссылки в тексте страницы ядра: номер абзаца → абзац, разрезанный на текст и ссылку. */
export function textLinks(id: string): ReadonlyMap<number, LinkSegment[]> {
  if (!cachedPlan) buildPlan();
  return cachedPlan!.get(id) ?? new Map();
}

/** Сколько ссылок из текстов ядра получает страница. */
export function textInbound(id: string): number {
  if (!cachedInbound) buildPlan();
  return cachedInbound!.get(id) ?? 0;
}

/**
 * Ссылки в теле обычной статьи блога (русская версия): тот же поиск фраз,
 * что у страниц ядра, но вне общего плана — статьи лежат в базе, а не в коде.
 * Одна ссылка на абзац, каждая страница один раз, сначала страницы с меньшим
 * числом входящих ссылок из текстов ядра. Ключ — текст абзаца.
 */
export function articleTextLinks(
  paragraphs: ReadonlyArray<string>,
  selfPath: string,
  skipHrefs: ReadonlySet<string> = new Set(),
): Map<string, LinkSegment[]> {
  const result = new Map<string, LinkSegment[]>();
  const limit = linkLimit(paragraphs.join(" ").split(/\s+/).length);
  const used = new Set(skipHrefs);
  const order = targets()
    .filter((target) => target.pattern && target.href !== selfPath && target.href !== "/")
    .sort((a, b) => textInbound(a.id) - textInbound(b.id) || a.id.localeCompare(b.id));
  for (const text of paragraphs) {
    if (result.size >= limit) break;
    if (result.has(text)) continue;
    for (const target of order) {
      if (used.has(target.href)) continue;
      const match = target.pattern!.exec(text);
      if (!match) continue;
      used.add(target.href);
      const start = match.index;
      const end = start + match[0].length;
      result.set(text, [
        ...(start > 0 ? [text.slice(0, start)] : []),
        { text: text.slice(start, end), href: target.href },
        ...(end < text.length ? [text.slice(end)] : []),
      ]);
      break;
    }
  }
  return result;
}

/** Не больше стольких блоков «Связанные страницы» ведут на одну страницу. */
export const MAX_RELATED_INBOUND = 6;
const RELATED_PER_PAGE = 4;

let cachedRelated: Map<string, Array<{ href: string; label: string }>> | null = null;

function similarity(a: Target, b: Target): number {
  let shared = 0;
  for (const stem of a.stems) if (b.stems.has(stem)) shared++;
  return shared / Math.sqrt(Math.max(1, a.stems.size * b.stems.size));
}

function buildRelated(): Map<string, Array<{ href: string; label: string }>> {
  const result = new Map<string, Array<{ href: string; label: string }>>();
  const inbound = new Map<string, number>();
  const all = targets();
  // По кругу: каждая страница берёт по одной ближайшей за раунд — так
  // популярные соседи не разбираются первыми же страницами списка.
  for (let round = 0; round < RELATED_PER_PAGE; round++) {
    for (const self of all) {
      const linked = new Set(
        [...textLinks(self.id).values()].flatMap((segments) => segments.flatMap((segment) => (typeof segment === "string" ? [] : [segment.href]))),
      );
      const list = result.get(self.id) ?? [];
      const taken = new Set(list.map((item) => item.href));
      const pick = all
        .filter(
          (target) =>
            target.id !== self.id &&
            target.href !== self.href &&
            target.href !== "/" &&
            !linked.has(target.href) &&
            !taken.has(target.href) &&
            (inbound.get(target.id) ?? 0) < MAX_RELATED_INBOUND,
        )
        .map((target) => ({ target, score: similarity(self, target) }))
        .filter((item) => item.score > 0.08)
        .sort((a, b) => b.score - a.score || a.target.id.localeCompare(b.target.id))[0];
      if (!pick) continue;
      inbound.set(pick.target.id, (inbound.get(pick.target.id) ?? 0) + 1);
      list.push({ href: pick.target.href, label: pick.target.label });
      result.set(self.id, list);
    }
  }
  // Страница, на которую не вышло ни одной ссылки ни из текстов, ни из
  // «связанных», остаётся сиротой: добираем её в «связанные» двух самых
  // близких по смыслу страниц — пятым пунктом, сверх обычных четырёх.
  for (const target of all) {
    if (target.href === "/" || textInbound(target.id) > 0 || (inbound.get(target.id) ?? 0) > 0) continue;
    const hosts = all
      .filter((self) => self.id !== target.id && self.href !== target.href && (result.get(self.id)?.length ?? 0) <= RELATED_PER_PAGE)
      .map((self) => ({ self, score: similarity(self, target) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.self.id.localeCompare(b.self.id))
      .slice(0, 2);
    for (const { self } of hosts) {
      const list = result.get(self.id) ?? [];
      list.push({ href: target.href, label: target.label });
      result.set(self.id, list);
      inbound.set(target.id, (inbound.get(target.id) ?? 0) + 1);
    }
  }
  return result;
}

/**
 * До четырёх (изредка пяти — см. добор сирот) ближайших по смыслу страниц ядра (пересечение основ слов
 * запросов), кроме уже связанных ссылкой из текста этой страницы.
 */
export function relatedPages(id: string): Array<{ href: string; label: string }> {
  cachedRelated ??= buildRelated();
  return cachedRelated.get(id) ?? [];
}
