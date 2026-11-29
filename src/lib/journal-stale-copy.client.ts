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
 *     каждой записи. База записи сдвигается В МОМЕНТ ОТПРАВКИ (и постановки
 *     в офлайн-очередь) на отправленные данные, а не после ответа: иначе
 *     быстрое «поставил → снял» (или правка офлайн) шло со старой базой, и
 *     сервер оставлял первую отметку (ревью #376). Сервер отказал (не 2xx) —
 *     база возвращается, если её не сдвинуло следующее сохранение; повтор из
 *     офлайн-очереди базу не откатывает — он ещё будет доставлен.
 *
 * База — то, что страница загрузила, плюс её собственные сохранения.
 * Повторный рендер (живое обновление, `router.refresh()`) базу НЕ меняет:
 * большинство клиентов держат состояние, взятое из пропсов при монтировании,
 * и свежих строк не показывают — база «с ними» разрешила бы их стереть.
 * Исключение — после собственной записи страницы в этот документ другим
 * путём (добавить оборудование, автозаполнение, синхронизация задач): такие
 * клиенты вызывают `router.refresh()` и показывают результат — следующий
 * рендер становится новой базой, и добавленное можно удалить без
 * перезагрузки. Строку, пришедшую от других живым обновлением, удалить
 * можно после перезагрузки страницы (до неё сервер её сохраняет).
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
  /** Клетка → номер отправки, которая сдвинула её базу последней (откат — только её). */
  claimSeq: Map<string, number>;
  /** Номер отправки → её сдвиг: повторное звено той же отправки берёт его, а не пересчитывает ключи. */
  claimsBySeq: Map<number, EntryClaim>;
  queue: Promise<unknown>;
  /** Страница сама записала в документ другим путём — следующий рендер станет базой. */
  rebasePending: boolean;
  /** Сохранений этой страницы в полёте: пока они не вернулись, базу не пересобираем. */
  inflight: number;
};

const documents = new Map<string, DocumentBase>();
const removals = new Map<string, ReturnType<typeof setTimeout>>();
let conflictHandler: ((message: string | null) => void) | null = null;
let claimCounter = 0;

/**
 * Поколение базы документа: растёт, когда база пересобрана после своего
 * действия страницы. `JournalStaleCopyBoundary` перемонтирует по нему клиент
 * журнала — его состояние берётся из того же рендера, что и база. Иначе
 * клиент, держащий состояние первого рендера, не знал бы чужих записей,
 * попавших в новую базу, и его сохранение их стирало бы (повторное ревью #376).
 */
const generations = new Map<string, number>();
const generationListeners = new Set<() => void>();

export function getStaleCopyGeneration(documentId: string): number {
  return generations.get(documentId) ?? 0;
}

export function subscribeStaleCopyGeneration(listener: () => void): () => void {
  generationListeners.add(listener);
  return () => {
    generationListeners.delete(listener);
  };
}

function bumpGeneration(documentId: string): void {
  generations.set(documentId, getStaleCopyGeneration(documentId) + 1);
  for (const listener of [...generationListeners]) listener();
}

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

function sameDigest(left: StaleDigest | null | undefined, right: StaleDigest | null | undefined): boolean {
  if (!left || !right) return !left && !right;
  return (typeof left === "string" ? left : left.h) === (typeof right === "string" ? right : right.h);
}

/** Новый рендер даёт ту же базу, что уже есть (конфиг и все записи). */
function sameBase(doc: DocumentBase, input: StaleCopyBaseInput): boolean {
  if (!sameDigest(doc.config, input.config)) return false;
  if (!doc.entries || !input.entries) return !doc.entries && !input.entries;
  const incoming = Object.entries(input.entries);
  const known = [...doc.entries].filter(([, digest]) => !sameDigest(digest, STALE_EMPTY_HASH));
  const filled = incoming.filter(([, value]) => !sameDigest(value.d, STALE_EMPTY_HASH));
  if (known.length !== filled.length) return false;
  return filled.every(([key, value]) => sameDigest(doc.entries!.get(key), value.d));
}

function entryBases(
  input: StaleCopyBaseInput
): Pick<DocumentBase, "entries" | "entryKeyById" | "claimSeq" | "claimsBySeq"> {
  return {
    entries: input.entries ? new Map(Object.entries(input.entries).map(([key, value]) => [key, value.d])) : null,
    entryKeyById: new Map(input.entries ? Object.entries(input.entries).map(([key, value]) => [value.id, key]) : []),
    claimSeq: new Map(),
    claimsBySeq: new Map(),
  };
}

/**
 * Зарегистрировать отпечаток, отданный рендером страницы. Возвращает снятие.
 * Действует первая регистрация (загрузка страницы); повторные рендеры базу
 * не трогают — кроме рендера после собственной записи страницы другим путём
 * (`rebasePending`, см. комментарий модуля): тогда база — этот рендер, а
 * клиент журнала перемонтируется с теми же пропсами (`bumpGeneration`).
 */
export function registerStaleCopyBase(input: StaleCopyBaseInput): () => void {
  const pending = removals.get(input.documentId);
  if (pending) {
    clearTimeout(pending);
    removals.delete(input.documentId);
  }
  const existing = documents.get(input.documentId);
  if (!existing) {
    documents.set(input.documentId, {
      config: input.config,
      ...entryBases(input),
      queue: Promise.resolve(),
      rebasePending: false,
      inflight: 0,
    });
  } else if (existing.rebasePending && existing.inflight === 0) {
    // Сохранение в полёте — ждём следующего рендера: этот мог быть прочитан
    // до него, и перемонтирование показало бы старое значение.
    existing.rebasePending = false;
    // База не изменилась — перемонтировать незачем. Это и гасит цикл: клиент,
    // который на монтировании синхронизирует задачи и обновляется, после
    // одного круга получает ту же базу (повторная проверка #376).
    if (!sameBase(existing, input)) {
      existing.config = input.config;
      Object.assign(existing, entryBases(input));
      bumpGeneration(input.documentId);
    }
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

/**
 * База записи, сдвинутая отправкой: `prev` — что было до неё (для отката,
 * если сервер откажет), `digest` — отправленные данные.
 */
type EntryClaim = {
  sourceKey: string;
  targetKey: string;
  prev: StaleDigest;
  digest: StaleDigest;
  entryId: string | null;
  /** Номер отправки: откат — только если базу клетки после неё никто не сдвигал (A→B→A). */
  seq: number;
};

function headOf(digest: StaleDigest): string {
  return typeof digest === "string" ? digest : digest.h;
}

function currentEntryBase(doc: DocumentBase, key: string): StaleDigest {
  return doc.entries?.get(key) ?? STALE_EMPTY_HASH;
}

function entryKeys(doc: DocumentBase, item: EntryItem): { sourceKey: string; targetKey: string } | null {
  const targetKey = staleEntryKey(item.employeeId, item.date);
  if (!targetKey) return null;
  const sourceKey =
    typeof item.entryId === "string" && doc.entryKeyById.has(item.entryId)
      ? doc.entryKeyById.get(item.entryId)!
      : targetKey;
  return { sourceKey, targetKey };
}

function moveEntryBase(
  doc: DocumentBase,
  from: string,
  to: string,
  digest: StaleDigest,
  entryId: string | null,
  seq: number | null
): void {
  if (!doc.entries) return;
  if (from !== to) {
    doc.entries.delete(from);
    doc.claimSeq.delete(from);
  }
  doc.entries.set(to, digest);
  if (seq === null) doc.claimSeq.delete(to);
  else doc.claimSeq.set(to, seq);
  if (entryId) doc.entryKeyById.set(entryId, to);
}

/**
 * Проставить `baseData` записи и сразу сдвинуть её базу на отправляемые
 * данные. `baseData` уже есть (тело из офлайн-очереди или из
 * `withStaleEntryBase`): база сдвигается, только если это следующее звено
 * цепочки этой клетки, а откат возможен, пока база — эта отправка.
 * `null` — клетку не знаем или база ушла дальше (её не трогаем).
 */
function claimEntryBase(doc: DocumentBase, item: EntryItem): EntryClaim | null {
  if (!doc.entries || item.data === undefined) return null;
  const keys = entryKeys(doc, item);
  if (!keys) return null;
  const digest = buildEntryDataDigest(item.data);
  const entryId = typeof item.entryId === "string" ? item.entryId : null;
  if (item.baseData === undefined) {
    const prev = currentEntryBase(doc, keys.sourceKey);
    item.baseData = prev;
    const seq = ++claimCounter;
    moveEntryBase(doc, keys.sourceKey, keys.targetKey, digest, entryId, seq);
    return rememberClaim(doc, { ...keys, prev, digest, entryId, seq });
  }
  const attached = parseStaleDigest(item.baseData);
  if (!attached) return null;
  // Уже сдвинута этой же отправкой (офлайн-обёртка) — её сдвиг для отката как
  // есть: перенос строки уже переназначил id на новую клетку, пересчёт ключей
  // вернул бы базу не туда (четвёртая проверка #376).
  const claimedSeq = doc.claimSeq.get(keys.targetKey);
  if (claimedSeq !== undefined && headOf(currentEntryBase(doc, keys.targetKey)) === headOf(digest)) {
    return doc.claimsBySeq.get(claimedSeq) ?? { ...keys, prev: attached, digest, entryId, seq: claimedSeq };
  }
  if (headOf(currentEntryBase(doc, keys.sourceKey)) !== headOf(attached)) return null;
  const seq = ++claimCounter;
  moveEntryBase(doc, keys.sourceKey, keys.targetKey, digest, entryId, seq);
  return rememberClaim(doc, { ...keys, prev: attached, digest, entryId, seq });
}

/** Сдвиг запоминается до следующего сдвига той же клетки (откат возможен только последнему). */
function rememberClaim(doc: DocumentBase, claim: EntryClaim): EntryClaim {
  doc.claimsBySeq.set(claim.seq, claim);
  for (const [seq, stored] of doc.claimsBySeq) {
    if (seq !== claim.seq && stored.targetKey === claim.targetKey) doc.claimsBySeq.delete(seq);
  }
  return claim;
}

/** Сервер не записал — вернуть базу, если её не сдвинуло следующее сохранение. */
function releaseEntryBase(doc: DocumentBase, claim: EntryClaim): void {
  if (!doc.entries || doc.claimSeq.get(claim.targetKey) !== claim.seq) return;
  doc.claimsBySeq.delete(claim.seq);
  moveEntryBase(doc, claim.targetKey, claim.sourceKey, claim.prev, claim.entryId, null);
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

/** Базы для записей в теле (и сдвиг их на отправляемые данные); `body: null` — тело не менялось. */
function withEntryBases(
  doc: DocumentBase,
  route: Route,
  body: Record<string, unknown>
): { body: Record<string, unknown> | null; claims: EntryClaim[] } {
  const { listKey, items } = entryItems(route, body);
  let changed = false;
  const claims: EntryClaim[] = [];
  const next = items.map((raw) => {
    if (!isPlainObject(raw)) return raw;
    const item = { ...raw };
    const hadBase = item.baseData !== undefined;
    const claim = claimEntryBase(doc, item);
    if (claim) claims.push(claim);
    if (!hadBase && item.baseData !== undefined) changed = true;
    return item;
  });
  if (!changed) return { body: null, claims };
  return { body: listKey ? { ...body, [listKey]: next } : (next[0] as Record<string, unknown>), claims };
}

/** Сдвиги баз, сделанные `withStaleEntryBase`, — по телу, которое оно вернуло. */
const preparedClaims = new WeakMap<object, { doc: DocumentBase; claims: EntryClaim[] }>();

/**
 * Для офлайн-очереди: база записи снимается в момент сохранения и едет в
 * очередь вместе с телом — при повторе позже она та же; база клетки сразу
 * сдвигается на сохранённое, чтобы следующая правка той же клетки шла от него.
 */
export function withStaleEntryBase(method: string, url: string, body: unknown): unknown {
  try {
    const route = routeOf(method, url);
    if (!route || route.kind === "config" || route.kind === "delete" || !isPlainObject(body)) return body;
    const doc = documents.get(route.documentId);
    if (!doc) return body;
    const prepared = withEntryBases(doc, route, body);
    const out = prepared.body ?? body;
    if (prepared.claims.length > 0) preparedClaims.set(out, { doc, claims: prepared.claims });
    return out;
  } catch {
    return body;
  }
}

/**
 * Тело, которое `withStaleEntryBase` подготовило для очереди, не удалось ни
 * отправить, ни положить в очередь (IndexedDB недоступна): база его клеток
 * возвращается — те же сдвиги, по номеру отправки, а не пересчётом ключей
 * (перенос строки уже переназначил её id на новую клетку).
 */
export function releaseStaleEntryBase(_method: string, _url: string, body: unknown): void {
  try {
    if (!body || typeof body !== "object") return;
    const prepared = preparedClaims.get(body);
    if (!prepared) return;
    preparedClaims.delete(body);
    for (const claim of prepared.claims) releaseEntryBase(prepared.doc, claim);
  } catch {
    // база — подсказка серверу; сбой здесь не должен ломать сохранение
  }
}

/**
 * Отправка — из офлайн-очереди: `Idempotency-Key` — повтор из очереди,
 * `X-Offline-Fallback: 1` — первая попытка `submitWithOfflineFallback` (при
 * обрыве сети тело уйдёт в очередь). Такие отправки базу при обрыве не
 * откатывают — они ещё будут доставлены; повтор из очереди не откатывает и
 * при отказе сервера — очередь его повторит.
 */
function queueMarkers(init: RequestInit): { queued: boolean; replay: boolean } {
  try {
    const headers = new Headers(init.headers);
    const replay = headers.has("Idempotency-Key");
    return { queued: replay || headers.get("X-Offline-Fallback") === "1", replay };
  } catch {
    return { queued: false, replay: false };
  }
}

type ResponseBody = {
  code?: unknown;
  error?: unknown;
  baseDigest?: unknown;
  skipped?: unknown;
  skippedKeys?: unknown;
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
    if (plan) return plan();
    let sideWrite: string[] = [];
    try {
      sideWrite = sideWriteDocuments(input, init);
    } catch {
      sideWrite = [];
    }
    if (sideWrite.length === 0) return send(input, init);
    return send(input, init).then((response) => {
      if (response.ok) for (const id of sideWrite) markRebase(id);
      return response;
    });
  } as FetchLike;
}

function markRebase(documentId: string): void {
  const doc = documents.get(documentId);
  if (doc) doc.rebasePending = true;
}

/**
 * Собственная запись страницы в документ другим путём: действия документа
 * (`/api/journal-documents/:id/…` кроме сохранений конфига и записей —
 * добавить оборудование, автозаполнение, «как вчера»…) и синхронизация задач
 * TasksFlow, которую страница запускает сама. После них клиент вызывает
 * `router.refresh()` и показывает результат — следующий рендер станет базой
 * (`registerStaleCopyBase`). Возвращает id документов, которым пересобрать базу.
 */
export function sideWriteDocuments(input: RequestInfo | URL, init: RequestInit | undefined): string[] {
  if (documents.size === 0) return [];
  const isRequest = typeof Request !== "undefined" && input instanceof Request;
  const method = (init?.method ?? (isRequest ? (input as Request).method : "GET")).toUpperCase();
  if (method === "GET" || method === "HEAD") return [];
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : isRequest ? (input as Request).url : null;
  if (!raw) return [];
  const parsed = new URL(raw, typeof window !== "undefined" ? window.location.href : "http://localhost");
  if (typeof window !== "undefined" && parsed.origin !== window.location.origin) return [];
  if (parsed.pathname.startsWith("/api/integrations/tasksflow/")) return [...documents.keys()];
  const match = /^\/api\/journal-documents\/([^/]+)(?:\/.*)?$/.exec(parsed.pathname);
  if (!match) return [];
  const documentId = decodeURIComponent(match[1]);
  // Сохранения конфига и записей ведут базу сами (`planRequest`).
  if (routeOf(method, raw)) return [];
  return documents.has(documentId) ? [documentId] : [];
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
      track(
        doc,
        send(input, init).then((response) => {
          if (response.ok) {
            for (const key of keys) {
              doc.entries?.delete(key);
              doc.claimSeq.delete(key);
            }
          }
          return response;
        })
      );
  }

  if (route.kind !== "config") {
    // База клеток сдвигается сейчас, в момент отправки (см. комментарий модуля).
    const { body: next, claims } = withEntryBases(doc, route, body);
    const requestInit = next ? { ...init, body: JSON.stringify(next) } : init;
    const markers = queueMarkers(init);
    const release = (selected: EntryClaim[]) => {
      for (const claim of selected) releaseEntryBase(doc, claim);
    };
    return () =>
      track(doc, send(input, requestInit)).then(
        (response) => {
          if (!response.ok) {
            // Отказ (409, 403, 400): правка не записана — её повтор должен
            // остаться правкой. Повтор из очереди не откатываем: очередь его
            // ещё отправит.
            if (!markers.replay) release(claims);
            if (response.status === 409) void readJson(response.clone()).then(reportConflict);
          } else if (route.kind === "bulk" && claims.length > 0) {
            // Штрих по сетке молча пропускает запертые дни: их клетки не
            // записаны — их базу возвращаем (сервер называет их `skippedKeys`).
            void readJson(response.clone()).then((json) => {
              const skipped = typeof json?.skipped === "number" ? json.skipped : 0;
              if (skipped === 0) return;
              const keys = Array.isArray(json?.skippedKeys)
                ? new Set(json.skippedKeys.filter((key): key is string => typeof key === "string"))
                : null;
              release(keys ? claims.filter((claim) => keys.has(claim.targetKey)) : claims);
            });
          }
          return response;
        },
        (error: unknown) => {
          if (!markers.queued) release(claims);
          throw error;
        }
      );
  }

  if (!isPlainObject(body.config) || body.baseDigest !== undefined) return null;
  return () => {
    doc.inflight += 1;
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
        // `baseDigest: null` — конфиг не уложился в бюджет отпечатка: дальше
        // страница сохраняет по-старому, без базы (ревью #376).
        if (json && Object.prototype.hasOwnProperty.call(json, "baseDigest")) {
          doc.config = parseStaleDigest(json.baseDigest);
        }
      })();
      return { response, done };
    });
    doc.queue = inspected.then((item) => item.done).catch(() => undefined);
    void doc.queue.finally(() => {
      doc.inflight = Math.max(0, doc.inflight - 1);
    });
    return inspected.then((item) => item.response);
  };
}

/** Сохранение страницы в полёте — счётчик для отложенной пересборки базы. */
function track<T>(doc: DocumentBase, promise: Promise<T>): Promise<T> {
  doc.inflight += 1;
  const settle = () => {
    doc.inflight = Math.max(0, doc.inflight - 1);
  };
  promise.then(settle, settle);
  return promise;
}

/** Для тестов: забыть все документы. */
export function resetStaleCopyBasesForTest(): void {
  for (const timer of removals.values()) clearTimeout(timer);
  removals.clear();
  documents.clear();
  generations.clear();
  conflictHandler = null;
}
