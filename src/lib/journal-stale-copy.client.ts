/**
 * База страницы документа для сохранений (браузер).
 *
 * ~85 клиентов журналов шлют конфиг и записи целиком прямым `fetch`, а их
 * нормализаторы выбрасывают неизвестные ключи — метку внутри `config` до
 * сервера не донести. Поэтому страница документа регистрирует отпечаток
 * того, что показала (`JournalStaleCopyGuard`), а этот модуль добавляет его
 * к сохранениям этого документа:
 *
 *   • `PATCH /api/journal-documents/:id` с `config` — поле `baseDigest`;
 *     сохранения конфига одного документа идут по очереди, база после
 *     сохранения берётся из ответа сервера (иначе второе сохранение подряд
 *     сравнивалось бы со старой базой);
 *   • `PUT|PATCH …/entries`, `POST …/entries/bulk` — поле `baseData` у
 *     каждой записи; после успешного ответа база записи — отправленные данные.
 *
 * База — то, что страница загрузила, плюс её собственные сохранения.
 * Повторный рендер (живое обновление, `router.refresh()`) базу НЕ меняет:
 * большинство клиентов держат состояние, взятое из пропсов при монтировании,
 * и свежих строк не показывают — база «с ними» разрешила бы их стереть.
 * Цена — строку или значение, пришедшие живым обновлением, удалить можно
 * после перезагрузки страницы (до неё сервер их сохраняет).
 *
 * Ответ 409 `DOCUMENT_CHANGED` показывается тостом (`setStaleCopyConflictHandler`).
 * Сам запрос клиент получает как был: модуль ничего не ломает, если
 * документа нет в реестре или тело не JSON, — запрос уходит без изменений.
 */

import {
  STALE_EMPTY_HASH,
  buildEntryDataDigest,
  parseStaleDigest,
  staleEntryKey,
  type StaleDigest,
  type StaleEntryDigests,
} from "@/lib/stale-copy-merge";

type DocumentBase = {
  config: StaleDigest | null;
  /** «сотрудник|день» → отпечаток данных; `null` — записей не знаем. */
  entries: Map<string, StaleDigest> | null;
  entryKeyById: Map<string, string>;
  queue: Promise<unknown>;
};

const documents = new Map<string, DocumentBase>();
const removals = new Map<string, ReturnType<typeof setTimeout>>();
let conflictHandler: ((message: string | null) => void) | null = null;

/** Дольше ждать предыдущее сохранение конфига не будем. */
const QUEUE_WAIT_MS = 15_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export type StaleCopyBaseInput = {
  documentId: string;
  config: StaleDigest | null;
  entries: StaleEntryDigests | null;
};

/**
 * Зарегистрировать отпечаток, отданный рендером страницы. Возвращает снятие.
 * Действует только первая регистрация (загрузка страницы); повторные
 * рендеры базу не трогают — см. комментарий модуля.
 */
export function registerStaleCopyBase(input: StaleCopyBaseInput): () => void {
  const pending = removals.get(input.documentId);
  if (pending) {
    clearTimeout(pending);
    removals.delete(input.documentId);
  }
  if (!documents.has(input.documentId)) {
    documents.set(input.documentId, {
      config: input.config,
      entries: input.entries ? new Map(Object.entries(input.entries).map(([key, value]) => [key, value.d])) : null,
      entryKeyById: new Map(
        input.entries ? Object.entries(input.entries).map(([key, value]) => [value.id, key]) : []
      ),
      queue: Promise.resolve(),
    });
  }
  // Снятие отложено на тик: смена пропсов — это снятие и сразу новая
  // регистрация, база при этом не теряется. Уход со страницы — забываем.
  return () => {
    const timer = setTimeout(() => {
      removals.delete(input.documentId);
      documents.delete(input.documentId);
    }, 0);
    removals.set(input.documentId, timer);
  };
}

export function setStaleCopyConflictHandler(handler: ((message: string | null) => void) | null): void {
  conflictHandler = handler;
}

type EntryItem = Record<string, unknown> & { employeeId?: unknown; date?: unknown; data?: unknown; entryId?: unknown };

/** Как сдвинуть базу записи, когда сервер принял сохранение. */
type EntryAdvance = { sourceKey: string; targetKey: string; digest: StaleDigest; entryId: string | null };

function entryKeys(doc: DocumentBase, item: EntryItem): { sourceKey: string; targetKey: string } | null {
  const targetKey = staleEntryKey(item.employeeId, item.date);
  if (!targetKey) return null;
  const sourceKey =
    typeof item.entryId === "string" && doc.entryKeyById.has(item.entryId)
      ? doc.entryKeyById.get(item.entryId)!
      : targetKey;
  return { sourceKey, targetKey };
}

/** Проставить `baseData` записи, если его ещё нет. `true` — тело изменено. */
function attachEntryBase(doc: DocumentBase, item: EntryItem): boolean {
  if (!doc.entries || item.baseData !== undefined || item.data === undefined) return false;
  const keys = entryKeys(doc, item);
  if (!keys) return false;
  item.baseData = doc.entries.get(keys.sourceKey) ?? STALE_EMPTY_HASH;
  return true;
}

function entryAdvance(doc: DocumentBase, item: EntryItem): EntryAdvance | null {
  if (!doc.entries || item.data === undefined) return null;
  const keys = entryKeys(doc, item);
  if (!keys) return null;
  return {
    ...keys,
    digest: buildEntryDataDigest(item.data),
    entryId: typeof item.entryId === "string" ? item.entryId : null,
  };
}

function applyEntryAdvances(doc: DocumentBase, advances: EntryAdvance[]): void {
  if (!doc.entries) return;
  for (const advance of advances) {
    if (advance.sourceKey !== advance.targetKey) doc.entries.delete(advance.sourceKey);
    doc.entries.set(advance.targetKey, advance.digest);
    if (advance.entryId) doc.entryKeyById.set(advance.entryId, advance.targetKey);
  }
}

type Route = { documentId: string; kind: "config" | "entry" | "entries" | "bulk" | "delete" };

function routeOf(method: string, url: string): Route | null {
  let pathname: string;
  try {
    const parsed = new URL(url, typeof window !== "undefined" ? window.location.href : "http://localhost");
    if (typeof window !== "undefined" && parsed.origin !== window.location.origin) return null;
    pathname = parsed.pathname;
  } catch {
    return null;
  }
  const match = /^\/api\/journal-documents\/([^/]+)(\/entries(?:\/bulk)?)?\/?$/.exec(pathname);
  if (!match) return null;
  const documentId = decodeURIComponent(match[1]);
  const upper = method.toUpperCase();
  if (!match[2]) return upper === "PATCH" ? { documentId, kind: "config" } : null;
  if (match[2] === "/entries/bulk") return upper === "POST" ? { documentId, kind: "bulk" } : null;
  if (upper === "PUT") return { documentId, kind: "entry" };
  if (upper === "PATCH") return { documentId, kind: "entries" };
  if (upper === "DELETE") return { documentId, kind: "delete" };
  return null;
}

/**
 * Записи, удалённые с этой страницы: их база становится пустой — иначе
 * запись, введённая заново с теми же значениями, считалась бы «не тронутой»
 * и слилась бы с удалённой (пустой) версией.
 */
function deletedEntryKeys(doc: DocumentBase, body: Record<string, unknown>): string[] {
  if (!doc.entries) return [];
  const keys = new Set<string>();
  if (Array.isArray(body.ids)) {
    for (const id of body.ids) {
      const key = typeof id === "string" ? doc.entryKeyById.get(id) : undefined;
      if (key) keys.add(key);
    }
  } else {
    const day = body.date === undefined ? null : staleEntryKey("_", body.date)?.slice(2) ?? null;
    const employeeId = typeof body.employeeId === "string" && body.employeeId ? body.employeeId : null;
    if (!day && !employeeId) return [];
    for (const key of doc.entries.keys()) {
      const [keyEmployee, keyDay] = key.split("|");
      if ((!employeeId || keyEmployee === employeeId) && (!day || keyDay === day)) keys.add(key);
    }
  }
  return [...keys];
}

function entryItems(route: Route, body: Record<string, unknown>): { listKey: string | null; items: unknown[] } {
  if (route.kind === "entry") return { listKey: null, items: [body] };
  const listKey = route.kind === "bulk" ? "items" : "entries";
  const list = body[listKey];
  return { listKey, items: Array.isArray(list) ? list : [] };
}

/** Базы для записей в теле; `null` — менять нечего. */
function withEntryBases(doc: DocumentBase, route: Route, body: Record<string, unknown>): Record<string, unknown> | null {
  const { listKey, items } = entryItems(route, body);
  let changed = false;
  const next = items.map((raw) => {
    if (!isPlainObject(raw)) return raw;
    const item = { ...raw };
    if (attachEntryBase(doc, item)) changed = true;
    return item;
  });
  if (!changed) return null;
  return listKey ? { ...body, [listKey]: next } : (next[0] as Record<string, unknown>);
}

/**
 * Для офлайн-очереди: база записи снимается в момент сохранения и едет в
 * очередь вместе с телом — при повторе позже она та же.
 */
export function withStaleEntryBase(method: string, url: string, body: unknown): unknown {
  try {
    const route = routeOf(method, url);
    if (!route || route.kind === "config" || route.kind === "delete" || !isPlainObject(body)) return body;
    const doc = documents.get(route.documentId);
    if (!doc) return body;
    return withEntryBases(doc, route, body) ?? body;
  } catch {
    return body;
  }
}

type ResponseBody = {
  code?: unknown;
  error?: unknown;
  baseDigest?: unknown;
  skipped?: unknown;
};

async function readJson(response: Response): Promise<ResponseBody | null> {
  return (await response.json().catch(() => null)) as ResponseBody | null;
}

function reportConflict(json: ResponseBody | null): void {
  if (json?.code === "DOCUMENT_CHANGED") conflictHandler?.(typeof json.error === "string" ? json.error : null);
}

function waitAtMost(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    promise.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      () => {
        clearTimeout(timer);
        resolve();
      }
    );
  });
}

type FetchLike = typeof window.fetch;
let installed = false;

/** Подключить добавление базы к `fetch` (один раз на вкладку). */
export function installStaleCopyFetch(): void {
  if (installed || typeof window === "undefined" || typeof window.fetch !== "function") return;
  installed = true;
  const original: FetchLike = window.fetch;
  const send = (input: RequestInfo | URL, init?: RequestInit) => original.call(window, input, init);

  window.fetch = function staleCopyFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    let plan: (() => Promise<Response>) | null = null;
    try {
      plan = planRequest(input, init, send);
    } catch {
      plan = null;
    }
    return plan ? plan() : send(input, init);
  } as FetchLike;
}

function planRequest(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  send: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
): (() => Promise<Response>) | null {
  // Тело — только строка JSON; keepalive ограничен 64 КБ — такие не трогаем.
  if (!init || typeof init.body !== "string" || init.keepalive) return null;
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : null;
  if (!url) return null;
  const route = routeOf(init.method ?? "GET", url);
  if (!route) return null;
  const doc = documents.get(route.documentId);
  if (!doc) return null;
  const body = JSON.parse(init.body) as unknown;
  if (!isPlainObject(body)) return null;

  if (route.kind === "delete") {
    const keys = deletedEntryKeys(doc, body);
    if (keys.length === 0) return null;
    return () =>
      send(input, init).then((response) => {
        if (response.ok) for (const key of keys) doc.entries?.delete(key);
        return response;
      });
  }

  if (route.kind !== "config") {
    const next = withEntryBases(doc, route, body);
    const requestInit = next ? { ...init, body: JSON.stringify(next) } : init;
    // Базу записи сдвигаем только когда сервер принял сохранение: после
    // отказа (409, 403, сеть) повтор той же правки остаётся правкой.
    const advances = entryItems(route, body).items
      .map((raw) => (isPlainObject(raw) ? entryAdvance(doc, raw) : null))
      .filter((item): item is EntryAdvance => item !== null);
    return () =>
      send(input, requestInit).then((response) => {
        if (response.ok && advances.length > 0) {
          const copy = response.clone();
          void (async () => {
            // Штрих по сетке молча пропускает запертые дни — тогда не знаем,
            // какие ячейки записаны, и базу не трогаем.
            const json = route.kind === "bulk" ? await readJson(copy) : null;
            if (route.kind === "bulk" && (!json || (typeof json.skipped === "number" && json.skipped > 0))) return;
            applyEntryAdvances(doc, advances);
          })();
        } else if (response.status === 409) {
          void readJson(response.clone()).then(reportConflict);
        }
        return response;
      });
  }

  if (!isPlainObject(body.config) || body.baseDigest !== undefined) return null;
  return () => {
    const sent = waitAtMost(doc.queue, QUEUE_WAIT_MS).then(() => {
      // База читается в момент отправки — после ответа на предыдущее сохранение.
      const requestBody = doc.config ? { ...body, baseDigest: doc.config } : body;
      return send(input, { ...init, body: JSON.stringify(requestBody) });
    });
    const inspected = sent.then((response) => {
      const copy = response.clone();
      const done = (async () => {
        if (!response.ok && response.status !== 409) return;
        const json = await readJson(copy);
        if (response.status === 409) return reportConflict(json);
        const digest = parseStaleDigest(json?.baseDigest);
        if (digest) doc.config = digest;
      })();
      return { response, done };
    });
    doc.queue = inspected.then((item) => item.done).catch(() => undefined);
    return inspected.then((item) => item.response);
  };
}

/** Для тестов: забыть все документы. */
export function resetStaleCopyBasesForTest(): void {
  for (const timer of removals.values()) clearTimeout(timer);
  removals.clear();
  documents.clear();
  conflictHandler = null;
}
