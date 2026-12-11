/**
 * Поиск по вариантам поля с подсказками (`SuggestInput`) — client-safe.
 *
 * Справочник у производства бывает на тысячи позиций, поэтому выпадашка
 * ищет по мере набора: сначала то, что НАЧИНАЕТСЯ с набранного, потом
 * то, где с набранного начинается любое слово, потом простое вхождение.
 * Регистр и «ё/е» не различаются. Видимых вариантов — не больше `limit`.
 */

export const SUGGEST_VISIBLE_LIMIT = 50;

/** Ключ сравнения: нижний регистр, «ё» → «е», пробелы схлопнуты. */
export function suggestSearchKey(value: string): string {
  return value.toLocaleLowerCase("ru").replace(/ё/g, "е").replace(/\s+/g, " ").trim();
}

export type RankedSuggestions = {
  /** Варианты для показа (не больше limit). */
  visible: string[];
  /** Сколько подходящих не показано. */
  hidden: number;
};

const WORD_START = /[\s\-–—(«"'/.,;:]/;

/**
 * Подходящие варианты в порядке: начало строки → начало слова → вхождение.
 * Внутри группы — исходный порядок (свои недавние стоят выше справочника).
 * Пустой запрос — все варианты в исходном порядке.
 */
export function rankSuggestions(
  options: readonly string[],
  query: string,
  limit: number = SUGGEST_VISIBLE_LIMIT
): RankedSuggestions {
  const needle = suggestSearchKey(query);
  if (!needle) {
    return { visible: options.slice(0, limit), hidden: Math.max(0, options.length - limit) };
  }
  const prefix: string[] = [];
  const wordPrefix: string[] = [];
  const contains: string[] = [];
  for (const option of options) {
    const key = suggestSearchKey(option);
    if (key.startsWith(needle)) {
      prefix.push(option);
      continue;
    }
    const at = key.indexOf(needle);
    if (at < 0) continue;
    let wordStart = false;
    for (let index = at; index >= 0; index = key.indexOf(needle, index + 1)) {
      if (index === 0 || WORD_START.test(key[index - 1])) {
        wordStart = true;
        break;
      }
    }
    (wordStart ? wordPrefix : contains).push(option);
  }
  const all = [...prefix, ...wordPrefix, ...contains];
  return { visible: all.slice(0, limit), hidden: Math.max(0, all.length - limit) };
}
