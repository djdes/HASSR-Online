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
 *     каждой записи; новая база записи — отпечаток отправленных данных.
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
  /** `updatedAt` документа, к которому относится `config` (мс). */
  revision: number;
  config: StaleDigest | null;
  /** «сотрудник|день» → отпечаток данных; `null` — записей не знаем. */
  entries: Map<string, StaleDigest> | null;
  entryKeyById: Map<string, string>;
  /** Когда запись сохраняли с этой страницы — свежий рендер её не перебивает. */
  entrySentAt: Map<string, number>;
  queue: Promise<unknown>;
};

const documents = new Map<string, DocumentBase>();
let conflictHandler: ((message: string | null) => void) | null = null;

/** Рендер страницы моложе отправки записи на столько — база записи остаётся своей. */
const ENTRY_SENT_GRACE_MS = 10_000;
/** Дольше ждать предыдущее сохранение конфига не будем. */
const QUEUE_WAIT_MS = 15_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export type StaleCopyBaseInput = {
  documentId: string;
  revision: number;
  config: StaleDigest | null;
  entries: StaleEntryDigests | null;
};

const removals = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Зарегистрировать отпечаток, отданный рендером страницы. Возвращает снятие.
 * Повторный рендер обновляет запись на месте: ответ на сохранение, которое
 * ещё в пути, допишет базу туда же. База конфига новее рендера (её принёс
 * ответ на сохранение) рендером не перебивается.
 */
export function registerStaleCopyBase(input: StaleCopyBaseInput): () => void {
  const pending = removals.get(input.documentId);
  if (pending) {
    clearTimeout(pending);
    removals.delete(input.documentId);
  }
  const known = documents.get(input.documentId);
  const now = Date.now();
  const entries = input.entries ? new Map(Object.entries(input.entries).map(([key, value]) => [key, value.d])) : null;
  const entryKeyById = new Map(
    input.entries ? Object.entries(input.entries).map(([key, value]) => [value.id, key]) : []
  );
  if (known && entries && known.entries) {
    for (const [key, sentAt] of known.entrySentAt) {
      if (now - sentAt > ENTRY_SENT_GRACE_MS) continue;
      const own = known.entries.get(key);
      if (own === undefined) entries.delete(key);
      else entries.set(key, own);
    }
  }
  if (known) {
    if (input.revision >= known.revision) {
      known.revision = input.revision;
      known.config = input.config;
    }
    known.entries = entries;
    known.entryKeyById = entryKeyById;
  } else {
    documents.set(input.documentId, {
      revision: input.revision,
      config: input.config,
      entries,
      entryKeyById,
      entrySentAt: new Map(),
      queue: Promise.resolve(),
    });
  }
  // Снятие отложено на тик: смена пропсов — это снятие и сразу новая
  // регистрация, база из ответа на сохранение при этом не теряется.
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

/** Проставить `baseData` записи и запомнить новую базу. `true` — тело изменено. */
function attachEntryBase(doc: DocumentBase, item: EntryItem): boolean {
  if (!doc.entries || item.baseData !== undefined || item.data === undefined) return false;
  const targetKey = staleEntryKey(item.employeeId, item.date);
  if (!targetKey) return false;
  const sourceKey =
    typeof item.entryId === "string" && doc.entryKeyById.has(item.entryId)
      ? doc.entryKeyById.get(item.entryId)!
      : targetKey;
  item.baseData = doc.entries.get(sourceKey) ?? STALE_EMPTY_HASH;
  if (sourceKey !== targetKey) doc.entries.delete(sourceKey);
  doc.entries.set(targetKey, buildEntryDataDigest(item.data));
  const now = Date.now();
  doc.entrySentAt.set(sourceKey, now);
  doc.entrySentAt.set(targetKey, now);
  if (typeof item.entryId === "string") doc.entryKeyById.set(item.entryId, targetKey);
  return true;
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
 * Удаление записей с этой страницы: их база становится пустой — иначе
 * запись, введённая заново с теми же значениями, считалась бы «не тронутой»
 * и слилась бы с удалённой (пустой) версией.
 */
function forgetDeletedEntries(doc: DocumentBase, body: Record<string, unknown>): void {
  if (!doc.entries) return;
  const keys = new Set<string>();
  if (Array.isArray(body.ids)) {
    for (const id of body.ids) {
      const key = typeof id === "string" ? doc.entryKeyById.get(id) : undefined;
      if (key) keys.add(key);
    }
  } else {
    const day = body.date === undefined ? null : staleEntryKey("_", body.date)?.slice(2) ?? null;
    const employeeId = typeof body.employeeId === "string" && body.employeeId ? body.employeeId : null;
    if (!day && !employeeId) return;
    for (const key of doc.entries.keys()) {
      const [keyEmployee, keyDay] = key.split("|");
      if ((!employeeId || keyEmployee === employeeId) && (!day || keyDay === day)) keys.add(key);
    }
  }
  const now = Date.now();
  for (const key of keys) {
    doc.entries.delete(key);
    doc.entrySentAt.set(key, now);
  }
}

/** Базы для записей в теле; `null` — менять нечего. */
function withEntryBases(doc: DocumentBase, route: Route, body: Record<string, unknown>): Record<string, unknown> | null {
  if (route.kind === "entry") {
    const item = { ...body };
    return attachEntryBase(doc, item) ? item : null;
  }
  const listKey = route.kind === "bulk" ? "items" : "entries";
  const list = body[listKey];
  if (!Array.isArray(list)) return null;
  let changed = false;
  const items = list.map((raw) => {
    if (!isPlainObject(raw)) return raw;
    const item = { ...raw };
    if (attachEntryBase(doc, item)) changed = true;
    return item;
  });
  return changed ? { ...body, [listKey]: items } : null;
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

async function inspectResponse(doc: DocumentBase | null, response: Response): Promise<void> {
  if (response.ok && !doc) return;
  if (!response.ok && response.status !== 409) return;
  const json = (await response.json().catch(() => null)) as {
    code?: unknown;
    error?: unknown;
    baseDigest?: unknown;
    document?: { updatedAt?: unknown };
  } | null;
  if (!json) return;
  if (response.status === 409) {
    if (json.code === "DOCUMENT_CHANGED") conflictHandler?.(typeof json.error === "string" ? json.error : null);
    return;
  }
  const digest = parseStaleDigest(json.baseDigest);
  if (doc && digest) {
    const revision = typeof json.document?.updatedAt === "string" ? Date.parse(json.document.updatedAt) : NaN;
    // Рендер, пришедший позже сохранения, уже новее — его не трогаем.
    if (Number.isFinite(revision) && revision < doc.revision) return;
    doc.config = digest;
    if (Number.isFinite(revision)) doc.revision = revision;
  }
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
    forgetDeletedEntries(doc, body);
    return null;
  }

  if (route.kind !== "config") {
    const next = withEntryBases(doc, route, body);
    const requestInit = next ? { ...init, body: JSON.stringify(next) } : init;
    return () =>
      send(input, requestInit).then((response) => {
        if (response.status === 409) void inspectResponse(null, response.clone());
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
    const inspected = sent.then((response) => ({ response, done: inspectResponse(doc, response.clone()) }));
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
