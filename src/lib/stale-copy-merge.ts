/**
 * Сохранение устаревшей копии без потери чужих записей.
 *
 * Страница документа держит конфиг и записи, загруженные вместе с ней, и
 * при сохранении шлёт их целиком. Пока она открыта, другие пути пишут в тот
 * же документ: приёмка накладной, Меркурий, QR, задачи TasksFlow, внешний
 * API. Без «базы» сервер не отличит строку, удалённую пользователем, от
 * строки, добавленной после загрузки, и поле, которое пользователь не трогал,
 * от его правки — и старая копия стирала чужое (2026-11-26).
 *
 * База — «отпечаток» того, что увидела страница: хеш каждого ключа карты,
 * каждой строки (элемент массива с `id`) и, если документ не огромный,
 * каждого поля строки. Сервер отдаёт его при рендере, браузер возвращает с
 * сохранением, слияние идёт под блокировкой документа:
 *
 *   • значение, которое сервер не менял с загрузки, — как прислал клиент
 *     (правки, очистки и удаления пользователя работают);
 *   • значение, которое клиент прислал таким, каким загрузил, — из базы
 *     (чужая запись не откатывается);
 *   • строка, которой не было при загрузке и которую клиент не прислал, —
 *     остаётся (её добавили после загрузки);
 *   • одно значение изменили обе стороны — побеждает явная правка клиента;
 *   • слить нельзя (обе стороны изменили строку, а отпечаток — на всю строку;
 *     удаление против правки) — `StaleCopyConflictError`, ответ 409.
 *
 * «Нет значения», `null`, `""`, `[]` и `{}` для отпечатка одно и то же:
 * нормализаторы клиентов дописывают пустые поля, и это не правка.
 *
 * Модуль без зависимостей: тот же код считает базу в браузере после
 * сохранения записи (`journal-stale-copy.client.ts`).
 */

/** Хеш значения, `{h, m}` — карта по ключам, `{h, r}` — строки по `id`. */
export type StaleDigest =
  | string
  | { h: string; m: Record<string, StaleDigest> }
  | { h: string; r: Record<string, StaleDigest> };

/** Отпечаток пустого значения (нет, `null`, `""`, `[]`, `{}`). */
export const STALE_EMPTY_HASH = "-";

export class StaleCopyConflictError extends Error {
  constructor(public readonly path: string) {
    super(`stale copy conflict at ${path || "/"}`);
    this.name = "StaleCopyConflictError";
  }
}

type Level = { mapDepth: number; rowDepth: number };

/**
 * От подробного к грубому: карты на 4 уровня, поля строк с вложенными
 * картами (`fact[месяц]`) → только поля → строка целиком → карты мельче.
 */
const CONFIG_LEVELS: Level[] = [
  { mapDepth: 4, rowDepth: 2 },
  { mapDepth: 4, rowDepth: 1 },
  { mapDepth: 4, rowDepth: 0 },
  { mapDepth: 2, rowDepth: 0 },
  { mapDepth: 1, rowDepth: 0 },
];

/** Данные записи: ключи и вложенные карты (`temperatures[холодильник]`). */
const ENTRY_LEVELS: Level[] = [
  { mapDepth: 2, rowDepth: 0 },
  { mapDepth: 1, rowDepth: 0 },
];

/**
 * Узлов в отпечатке документа (≈ 15–25 байт на узел): больше — отпечаток
 * грубеет (строка целиком вместо полей), чтобы страница не тяжелела.
 * 8000 (2026-11-29, ревью #376): при 4000 приёмка на ~150 строк теряла поля
 * и ловила ложный 409 на строке, которую тронул Меркурий или TasksFlow. На
 * проде самый большой конфиг вне бракеража — 36 строк.
 */
export const STALE_DIGEST_BUDGET = 8000;

const MAX_LEAF_LENGTH = 16;
const MAX_PARSE_NODES = 60_000;
const MAX_PARSE_DEPTH = 12;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

type IdRow = Record<string, unknown> & { id: string };

/** Массив строк с уникальными строковыми `id` (пустой — тоже). */
function isRowArray(value: unknown): value is IdRow[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  for (const item of value) {
    if (!isPlainObject(item) || typeof item.id !== "string" || !item.id || ids.has(item.id)) return false;
    ids.add(item.id);
  }
  return true;
}

/** Канонический JSON без пустых значений; `""` — значение пустое. */
function canonical(value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (Array.isArray(value)) {
    if (value.length === 0) return "";
    return `[${value.map((item) => canonical(item) || "null").join(",")}]`;
  }
  if (typeof value === "object") {
    if (value instanceof Date) return JSON.stringify(value.toISOString());
    const parts: string[] = [];
    for (const key of Object.keys(value).sort()) {
      const inner = canonical((value as Record<string, unknown>)[key]);
      if (inner) parts.push(`${JSON.stringify(key)}:${inner}`);
    }
    return parts.length > 0 ? `{${parts.join(",")}}` : "";
  }
  if (typeof value === "number" && !Number.isFinite(value)) return "";
  if (typeof value === "function" || typeof value === "symbol") return "";
  return JSON.stringify(value) ?? "";
}

/**
 * FNV-1a 32 бита по UTF-16 — одинаково в Node и браузере. Значения,
 * отличающиеся одним символом, не совпадают никогда (каждый шаг — биекция),
 * случайное совпадение разных значений — 1 к 4 млрд.
 */
function hashCanonical(text: string): string {
  if (!text) return STALE_EMPTY_HASH;
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function staleHash(value: unknown): string {
  return hashCanonical(canonical(value));
}

/** Одно и то же значение для слияния (пустые — `null`, `""`, `[]` — равны). */
export function sameStaleValue(left: unknown, right: unknown): boolean {
  return canonical(left) === canonical(right);
}

class BudgetExceeded extends Error {}

type Built = { digest: StaleDigest; text: string };

/**
 * Отпечаток снизу вверх: канонический текст узла собирается из текстов
 * детей (тот же формат, что `canonical`), поэтому большой конфиг
 * проходится один раз.
 */
function buildAt(value: unknown, level: Level, budget: { left: number }, inRow: boolean): Built {
  budget.left -= 1;
  if (budget.left < 0) throw new BudgetExceeded();
  if (isPlainObject(value) && level.mapDepth > 0) {
    const m: Record<string, StaleDigest> = {};
    const parts: string[] = [];
    const inner: Level = { mapDepth: level.mapDepth - 1, rowDepth: level.rowDepth };
    for (const key of Object.keys(value).sort()) {
      const child = buildAt(value[key], inner, budget, inRow);
      if (!child.text) continue;
      m[key] = child.digest;
      parts.push(`${JSON.stringify(key)}:${child.text}`);
    }
    if (parts.length === 0) return { digest: STALE_EMPTY_HASH, text: "" };
    const text = `{${parts.join(",")}}`;
    return { digest: { h: hashCanonical(text), m }, text };
  }
  if (!inRow && isRowArray(value) && value.length > 0) {
    const r: Record<string, StaleDigest> = {};
    const parts: string[] = [];
    const rowLevel: Level = { mapDepth: level.rowDepth, rowDepth: 0 };
    for (const row of value) {
      const child = buildAt(row, rowLevel, budget, true);
      r[row.id] = child.digest;
      parts.push(child.text || "null");
    }
    const text = `[${parts.join(",")}]`;
    return { digest: { h: hashCanonical(text), r }, text };
  }
  const text = canonical(value);
  return { digest: hashCanonical(text), text };
}

function buildWithLevels(value: unknown, levels: Level[], budget: number): StaleDigest | null {
  for (const level of levels) {
    try {
      return buildAt(value, level, { left: budget }, false).digest;
    } catch (error) {
      if (!(error instanceof BudgetExceeded)) throw error;
    }
  }
  return null;
}

/**
 * Отпечаток конфига документа. Не уложился в бюджет даже грубо — хеш
 * целиком (сравнение без слияния частей).
 */
export function buildStaleDigest(
  value: unknown,
  options: { budget?: number; levels?: Level[] } = {}
): StaleDigest {
  return buildWithLevels(value, options.levels ?? CONFIG_LEVELS, options.budget ?? STALE_DIGEST_BUDGET) ?? staleHash(value);
}

/**
 * Отпечаток конфига для страницы и ответа на сохранение. Не уложился в бюджет
 * даже строками — `null`: страница сохраняет по-старому, целиком (ревью #376).
 * Хеш всего конфига давал бы 409 на каждое сохранение после любой чужой
 * строки — до перезагрузки страницы.
 */
export function buildPageConfigDigest(value: unknown): StaleDigest | null {
  return buildWithLevels(value, CONFIG_LEVELS, STALE_DIGEST_BUDGET);
}

/** Узлов на одну запись: больше — запись грубеет (ключи без вложенных карт, затем целиком). */
const ENTRY_NODE_BUDGET = 400;
/** Узлов на все записи документа: больше — без защиты записей, как раньше. */
const ENTRY_TOTAL_BUDGET = 6000;

/** Отпечаток данных одной записи (`JournalDocumentEntry.data`). */
export function buildEntryDataDigest(data: unknown): StaleDigest {
  return buildStaleDigest(data, { levels: ENTRY_LEVELS, budget: ENTRY_NODE_BUDGET });
}

/** Ключ записи — сотрудник и день так, как его пишет сервер (полночь UTC). */
export function staleEntryKey(employeeId: unknown, date: unknown): string | null {
  if (typeof employeeId !== "string" || !employeeId) return null;
  if (!(date instanceof Date) && typeof date !== "string") return null;
  const day = new Date(date instanceof Date ? date.getTime() : date);
  if (!Number.isFinite(day.getTime())) return null;
  day.setUTCHours(0, 0, 0, 0);
  return `${employeeId}|${day.toISOString().slice(0, 10)}`;
}

export type StaleEntryDigests = Record<string, { id: string; d: StaleDigest }>;

/**
 * Отпечатки всех записей документа, по ключу «сотрудник|день». Записи,
 * которой нет в списке, при загрузке не было — её база пустая
 * (`STALE_EMPTY_HASH`). Подробность — у каждой записи своя (как у
 * `buildEntryDataDigest`); все вместе не уложились в бюджет — `null`
 * (без защиты, как раньше).
 */
export function buildEntryDigests(
  entries: ReadonlyArray<{ id: string; employeeId: string; date: Date | string; data: unknown }>,
  budget = ENTRY_TOTAL_BUDGET
): StaleEntryDigests | null {
  const out: StaleEntryDigests = {};
  let left = budget;
  for (const entry of entries) {
    const key = staleEntryKey(entry.employeeId, entry.date);
    if (!key) continue;
    const digest = buildEntryDataDigest(entry.data);
    left -= countDigestNodes(digest);
    if (left < 0) return null;
    out[key] = { id: entry.id, d: digest };
  }
  return out;
}

function countDigestNodes(digest: StaleDigest): number {
  if (typeof digest === "string") return 1;
  const children = "m" in digest ? digest.m : digest.r;
  let count = 1;
  for (const child of Object.values(children)) count += countDigestNodes(child);
  return count;
}

/** Отпечаток из тела запроса; не похож на наш — `null` (сохранение по-старому). */
export function parseStaleDigest(value: unknown): StaleDigest | null {
  let nodes = 0;
  const visit = (node: unknown, depth: number): boolean => {
    nodes += 1;
    if (nodes > MAX_PARSE_NODES || depth > MAX_PARSE_DEPTH) return false;
    if (typeof node === "string") return node.length > 0 && node.length <= MAX_LEAF_LENGTH;
    if (!isPlainObject(node) || typeof node.h !== "string" || node.h.length > MAX_LEAF_LENGTH) return false;
    const keys = Object.keys(node);
    if (keys.length !== 2) return false;
    const children = isPlainObject(node.m) ? node.m : isPlainObject(node.r) ? node.r : null;
    if (!children) return false;
    return Object.values(children).every((child) => visit(child, depth + 1));
  };
  return visit(value, 0) ? (value as StaleDigest) : null;
}

/** Свой ключ объекта (не из прототипа: `constructor`, `toString`, `__proto__`). */
function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

function digestHash(digest: StaleDigest | undefined): string {
  if (digest === undefined) return STALE_EMPTY_HASH;
  return typeof digest === "string" ? digest : digest.h;
}

function joinPath(path: string, key: string): string {
  return `${path}/${key}`;
}

/** Слияние трёх версий одного значения; `undefined` — значения нет. */
function mergeValue(base: StaleDigest | undefined, incoming: unknown, current: unknown, path: string, wholeRow: boolean): unknown {
  const incomingText = canonical(incoming);
  const currentText = canonical(current);
  if (incomingText === currentText) return incoming;
  const baseHash = digestHash(base);

  const baseIsEmpty = baseHash === STALE_EMPTY_HASH;
  if (isPlainObject(incoming) && isPlainObject(current)) {
    if (base && typeof base === "object" && "m" in base) return mergeMaps(base.m, incoming, current, path);
    if (baseIsEmpty) return mergeMaps({}, incoming, current, path);
  }
  if (isRowArray(incoming) && isRowArray(current)) {
    if (base && typeof base === "object" && "r" in base) return mergeRows(base.r, incoming, current, path);
    if (baseIsEmpty) return mergeRows({}, incoming, current, path);
  }

  if (hashCanonical(currentText) === baseHash) return incoming;
  if (hashCanonical(incomingText) === baseHash) return current;
  // Обе стороны изменили одно значение. Строка «целиком» или карта, которую
  // отпечаток не разобрал по ключам (большой документ), — слить нельзя: правка
  // клиента стёрла бы чужие ключи внутри. Простое значение — побеждает клиент.
  if (wholeRow || (isPlainObject(incoming) && isPlainObject(current))) throw new StaleCopyConflictError(path);
  return incoming;
}

function mergeMaps(
  base: Record<string, StaleDigest>,
  incoming: Record<string, unknown>,
  current: Record<string, unknown>,
  path: string
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const keys = [
    ...Object.keys(incoming),
    ...Object.keys(current).filter((key) => !Object.prototype.hasOwnProperty.call(incoming, key)),
  ];
  for (const key of keys) {
    const value = mergeValue(own(base, key), own(incoming, key), own(current, key), joinPath(path, key), false);
    if (value === undefined) continue;
    // `__proto__` из JSON — обычный ключ, а не прототип результата.
    Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

function mergeRow(base: StaleDigest | undefined, incoming: IdRow, current: IdRow, path: string): unknown {
  // Строки не было при загрузке, но клиент её знает — это его же строка из
  // прошлого сохранения: правка клиента.
  if (base === undefined) return incoming;
  if (canonical(incoming) === canonical(current)) return incoming;
  if (typeof base === "object" && "m" in base) return mergeMaps(base.m, incoming, current, path);
  return mergeValue(base, incoming, current, path, true);
}

function mergeRows(base: Record<string, StaleDigest>, incoming: IdRow[], current: IdRow[], path: string): IdRow[] {
  const currentById = new Map(current.map((row) => [row.id, row]));
  const incomingIds = new Set(incoming.map((row) => row.id));
  const out: IdRow[] = [];
  for (const row of incoming) {
    const rowPath = joinPath(path, row.id);
    const stored = currentById.get(row.id);
    const rowBase = own(base, row.id);
    if (!stored) {
      // Нет в базе данных: клиент добавил — оставляем; сервер удалил
      // нетронутую клиентом — не воскрешаем; удалил изменённую — 409.
      if (rowBase === undefined) out.push(row);
      else if (staleHash(row) !== digestHash(rowBase)) throw new StaleCopyConflictError(rowPath);
      continue;
    }
    out.push(mergeRow(rowBase, row, stored, rowPath) as IdRow);
  }
  for (const row of current) {
    if (incomingIds.has(row.id)) continue;
    const rowBase = own(base, row.id);
    // Добавлена после загрузки — остаётся. Клиент её видел и не прислал —
    // удалил; если сервер её после этого менял — 409.
    if (rowBase === undefined) out.push(row);
    else if (staleHash(row) !== digestHash(rowBase)) throw new StaleCopyConflictError(joinPath(path, row.id));
  }
  return out;
}

/**
 * Итог сохранения: присланное клиентом поверх того, что записали другие
 * после загрузки страницы. Бросает `StaleCopyConflictError`, если слить нельзя.
 */
export function mergeStaleCopy(base: StaleDigest, incoming: unknown, current: unknown): unknown {
  return mergeValue(base, incoming, current, "", false);
}
