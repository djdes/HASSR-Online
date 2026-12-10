import type { SemanticPageText } from "./types";

/**
 * Проверка «запрос встречается в тексте»: все значимые слова запроса — в
 * одном предложении, с учётом окончаний (сравниваются основы). Так фраза
 * «журнал температурного режима холодильника скачать» засчитывается в
 * предложении «Скачать журнал температурного режима холодильника можно…».
 */

const STOP = new Set([
  "в", "во", "на", "по", "для", "и", "с", "со", "о", "об", "к", "ко", "от", "до", "из", "за", "при",
  "а", "или", "не", "как", "что", "это", "ли", "же", "бы", "у", "the", "of",
]);

/** Основа слова: короткие — целиком, длинные — без окончания. */
export function wordStem(word: string): string {
  const w = word.toLowerCase().replace(/ё/g, "е");
  if (/^\d+$/.test(w) || w.length <= 3) return w;
  if (w.length <= 5) return w.slice(0, w.length - 1);
  if (w.length <= 7) return w.slice(0, w.length - 2);
  return w.slice(0, w.length - 3);
}

export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/ё/g, "е")
    .split(/[^a-zа-я0-9]+/i)
    .filter(Boolean);
}

export function queryStems(query: string): string[] {
  return [...new Set(tokens(query).filter((word) => !STOP.has(word)).map(wordStem))];
}

/** Текст страницы — предложениями: заголовки и пункты списков отдельно. */
export function pageSentences(chunks: ReadonlyArray<string>): string[][] {
  const sentences: string[][] = [];
  for (const chunk of chunks) {
    for (const sentence of chunk.split(/(?<=[.!?…])\s+|\n+/)) {
      const words = tokens(sentence);
      if (words.length) sentences.push(words);
    }
  }
  return sentences;
}

export function sentenceCovers(sentence: ReadonlyArray<string>, stems: ReadonlyArray<string>): boolean {
  return stems.every((stem) => sentence.some((word) => word.startsWith(stem)));
}

export function textChunks(page: SemanticPageText, extra: ReadonlyArray<string> = []): string[] {
  return [
    ...extra,
    page.title ?? "",
    page.description ?? "",
    page.lead ?? "",
    ...page.sections.flatMap((section) => [section.heading, ...(section.paragraphs ?? []), ...(section.bullets ?? [])]),
    ...(page.faq ?? []).flatMap((item) => [item.q, item.a]),
  ].filter(Boolean);
}

export type CoverageReport = { covered: string[]; missing: string[]; skipped: string[] };

export function coverage(
  queries: ReadonlyArray<string>,
  chunks: ReadonlyArray<string>,
  skipped: Readonly<Record<string, string>> = {},
): CoverageReport {
  const sentences = pageSentences(chunks);
  const report: CoverageReport = { covered: [], missing: [], skipped: [] };
  for (const query of queries) {
    if (Object.hasOwn(skipped, query)) {
      report.skipped.push(query);
      continue;
    }
    const stems = queryStems(query);
    if (sentences.some((sentence) => sentenceCovers(sentence, stems))) report.covered.push(query);
    else report.missing.push(query);
  }
  return report;
}

/** Предложения, которые повторяются слово в слово (длиннее 40 знаков). */
export function repeatedSentences(chunks: ReadonlyArray<string>): string[] {
  const seen = new Map<string, number>();
  for (const chunk of chunks) {
    for (const sentence of chunk.split(/(?<=[.!?…])\s+|\n+/)) {
      const key = sentence.trim().toLowerCase();
      if (key.length > 40) seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }
  return [...seen.entries()].filter(([, count]) => count > 1).map(([sentence]) => sentence);
}

/**
 * Переспам (Баден-Баден): «поисковые» слова, которые в живой речи редко
 * идут кучей. Предложение, где их больше {@link MAX_MARKERS_PER_SENTENCE},
 * читается как набор запросов — такой текст Яндекс понижает.
 */
export const SPAM_MARKERS = ["скачать", "бесплатн", "образец", "образц", "бланк", "word", "ворд", "excel", "эксель", "pdf", "онлайн", "2026", "2025", "пример"];
export const MAX_MARKERS_PER_SENTENCE = 4;
/** Доля самой частой пары значимых слов от всех слов страницы, %. */
export const MAX_BIGRAM_DENSITY = 3;

export function markerCount(sentence: string): number {
  const words = tokens(sentence);
  return words.filter((word) => SPAM_MARKERS.some((marker) => word.startsWith(marker))).length;
}

/** Предложения, перегруженные «поисковыми» словами. */
export function overstuffedSentences(chunks: ReadonlyArray<string>, max = MAX_MARKERS_PER_SENTENCE): string[] {
  const result: string[] = [];
  for (const chunk of chunks) {
    for (const sentence of chunk.split(/(?<=[.!?…])\s+|\n+/)) {
      if (markerCount(sentence) > max) result.push(sentence.trim());
    }
  }
  return result;
}

/** Самая частая пара значимых слов (по основам) и её доля от всех слов. */
export function topBigram(chunks: ReadonlyArray<string>): { bigram: string; count: number; words: number; percent: number } {
  const all = chunks.flatMap((chunk) => tokens(chunk));
  const significant = all.filter((word) => !STOP.has(word) && word.length > 2).map(wordStem);
  const counts = new Map<string, number>();
  for (let i = 0; i + 1 < significant.length; i++) {
    if (significant[i] === significant[i + 1]) continue;
    const key = `${significant[i]} ${significant[i + 1]}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let bigram = "";
  let count = 0;
  for (const [key, value] of counts) if (value > count) [bigram, count] = [key, value];
  return { bigram, count, words: all.length, percent: all.length ? Math.round((1000 * count) / all.length) / 10 : 0 };
}
