/**
 * Список пунктов ППК на обзоре (spec `ppk-improvements-2026-12-05`): поиск по
 * номеру и названию, фильтр по статусу и их запись в адресе страницы
 * (`?show=…&q=…`). Чистая логика без браузера — для клиента и тестов.
 */

export type ExplorerFilter = "all" | "empty" | "started" | "done";
export const EXPLORER_FILTERS: readonly ExplorerFilter[] = ["all", "empty", "started", "done"];
/** Поиск в адресе и в поле — не длиннее. */
export const EXPLORER_QUERY_MAX = 100;

const SHOW_PARAM = "show";
const QUERY_PARAM = "q";
const ADDRESS_FILTERS: readonly ExplorerFilter[] = ["empty", "started", "done"];

/** Для сравнения: строчные, «ё» = «е», пробелы схлопнуты. */
export function normalizeSearchText(value: string): string {
  return value.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
}

/** Пункт подходит под поиск: все слова запроса есть в «номер название». Пустой запрос — любой пункт. */
export function matchesExplorerQuery(item: { number: string; title: string }, query: string): boolean {
  const words = normalizeSearchText(query).split(" ").filter(Boolean);
  if (words.length === 0) return true;
  const haystack = normalizeSearchText(`${item.number} ${item.title}`);
  return words.every((word) => haystack.includes(word));
}

/** Поиск без управляющих символов, крайних пробелов и сверх предела. */
function cleanQuery(value: string): string {
  // Управляющие символы из адреса заменяются пробелом.
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, EXPLORER_QUERY_MAX).trim();
}

/** Фильтр и поиск из адреса; неизвестное — по умолчанию. */
export function parseExplorerParams(params: Pick<URLSearchParams, "get">): { filter: ExplorerFilter; query: string } {
  const show = params.get(SHOW_PARAM);
  const filter = ADDRESS_FILTERS.find((value) => value === show) ?? "all";
  return { filter, query: cleanQuery(params.get(QUERY_PARAM) ?? "") };
}

/**
 * Строка адреса (`?…` или пусто) с фильтром и поиском: значения по умолчанию в
 * адрес не пишутся, чужие параметры остаются.
 */
export function explorerSearchString(current: string, state: { filter: ExplorerFilter; query: string }): string {
  const params = new URLSearchParams(current);
  if (state.filter === "all") params.delete(SHOW_PARAM);
  else params.set(SHOW_PARAM, state.filter);
  const query = cleanQuery(state.query);
  if (query) params.set(QUERY_PARAM, query);
  else params.delete(QUERY_PARAM);
  const search = params.toString();
  return search ? `?${search}` : "";
}
