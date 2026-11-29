/**
 * «Вернуть как было» после выключения автозаполнения.
 *
 * Автозаполнение пишет только в ПУСТЫЕ клетки, но следа за собой не
 * оставляло: выключив тумблер, человек оставался с журналом, в котором
 * стоят отметки, которые он не ставил, и убрать их можно было только
 * руками по одной.
 *
 * Поэтому каждый автоматический прогон (ночной крон и догон при
 * включении) снимает снимок ДО и записывает в `JournalDocument.config`
 * ключ `autoFillUndo`: какие строки появились и какие клетки изменились
 * (с прежним значением). Выключение тумблера с галочкой «убрать
 * заполненное» проигрывает это в обратную сторону.
 *
 * Откат снимает ТОЛЬКО то, что до сих пор лежит ровно в том виде, в каком
 * его оставило автозаполнение (2026-11-26). Раньше он удалял строку и
 * возвращал клетку вслепую — вместе с QR-декларацией гигиены и допуском
 * руководителя, правкой температуры на сайте, отметкой уборки, сделанными
 * уже после прогона. Для этого лог хранит отпечаток данных строки после
 * прогона (`createdAfter`, `changedEntries[].after`) и «было/стало» каждой
 * клетки матрицы уборки (`matrixCells`). В старых логах отпечатков нет —
 * там удаляем только строки, которые после создания никто не менял, а
 * изменённые строки и `prevMatrix` оставляем: в сомнении — в пользу данных.
 *
 * Ручное «Закрыть день» в лог НЕ попадает: человек сделал это сам и
 * ждёт, что запись останется.
 *
 * Размер лога ограничен: журнал на месяц с ростером в 30 человек даёт
 * ~900 строк, поэтому берём с запасом и дальше просто перестаём
 * накапливать (что не попало в лог — остаётся в журнале).
 */
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";

/** Клиент Prisma в объёме, который нужен логу (тот же приём, что в движке). */
type UndoDb = Pick<PrismaClient, "journalDocumentEntry" | "journalDocument">;

export const AUTO_FILL_UNDO_KEY = "autoFillUndo";

const MAX_CREATED = 4000;
const MAX_CHANGED = 3000;
const MAX_MATRIX_CELLS = 5000;
/** createMany ставит `createdAt` и `updatedAt` в один момент. */
const UNTOUCHED_TOLERANCE_MS = 2000;
const DELETE_CHUNK = 500;

export type MatrixCellUndo = { before: string; after: string };

export type AutoFillUndoLog = {
  /** Когда дописывали лог последний раз. */
  at: string;
  /** Строки, созданные автозаполнением, БЕЗ отпечатка (старый лог). */
  createdEntryIds: string[];
  /** Созданные строки: id → отпечаток `data`, которые оставило автозаполнение. */
  createdAfter?: Record<string, string>;
  /**
   * Строки, которые автозаполнение изменило: прежние `data` и отпечаток
   * того, что оно оставило (`after`; в старом логе его нет).
   */
  changedEntries: { id: string; data: unknown; after?: string }[];
  /** Старый лог журнала уборки: матрица до прогона целиком. Откат её не накатывает. */
  prevMatrix?: unknown;
  /** Журнал уборки: строка матрицы → день → что было и что поставило автозаполнение. */
  matrixCells?: Record<string, Record<string, MatrixCellUndo>>;
};

export type AutoFillSnapshot = {
  /** id → JSON прежнего `data`; по нему считаем «создано» и «изменено». */
  entries: Map<string, string>;
  prevMatrix?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** JSON с отсортированными ключами: порядок ключей jsonb не влияет на отпечаток. */
function stableStringify(value: unknown): string {
  if (value === undefined || value === null || typeof value !== "object") {
    return JSON.stringify(value ?? null);
  }
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

/** Отпечаток `data` строки: сравниваем «сейчас» с тем, что оставило автозаполнение. */
function fingerprint(data: unknown): string {
  return createHash("sha256").update(stableStringify(data)).digest("base64url").slice(0, 22);
}

/**
 * Следы человеческих путей записи в `data`: QR-декларация и допуск
 * (`confirmations`, `verification`, `source`), правка руководителем
 * (`editedById`), фото замера, комментарии к отклонениям, подписи.
 * Автозаполнение таких ключей не пишет.
 */
const HUMAN_MARK_KEYS = [
  "confirmations",
  "confirmedAt",
  "verification",
  "source",
  "editedById",
  "editedByName",
  "readingPhotos",
  "corrections",
  "signatures",
  "signedAt",
  "signedById",
  "signedByName",
  "comment",
  "note",
] as const;

function isBlank(value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  return isRecord(value) && Object.keys(value).length === 0;
}

/** В `current` есть человеческая отметка, которой не было в `before`. */
function hasNewHumanMarks(current: unknown, before: unknown): boolean {
  if (!isRecord(current)) return false;
  const previous = isRecord(before) ? before : {};
  return HUMAN_MARK_KEYS.some(
    (key) =>
      !isBlank(current[key]) && stableStringify(current[key]) !== stableStringify(previous[key])
  );
}

function readStringMap(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") out[key] = item;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function readMatrixCells(
  value: unknown
): Record<string, Record<string, MatrixCellUndo>> | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, Record<string, MatrixCellUndo>> = {};
  for (const [rowId, row] of Object.entries(value)) {
    if (!isRecord(row)) continue;
    for (const [dateKey, cell] of Object.entries(row)) {
      if (!isRecord(cell) || typeof cell.before !== "string" || typeof cell.after !== "string") {
        continue;
      }
      (out[rowId] ??= {})[dateKey] = { before: cell.before, after: cell.after };
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function readAutoFillUndo(config: unknown): AutoFillUndoLog | null {
  if (!isRecord(config)) return null;
  const raw = config[AUTO_FILL_UNDO_KEY];
  if (!isRecord(raw)) return null;
  const createdEntryIds = Array.isArray(raw.createdEntryIds)
    ? raw.createdEntryIds.filter((id): id is string => typeof id === "string")
    : [];
  const createdAfter = readStringMap(raw.createdAfter);
  const changedEntries: AutoFillUndoLog["changedEntries"] = [];
  for (const row of Array.isArray(raw.changedEntries) ? raw.changedEntries : []) {
    if (!isRecord(row) || typeof row.id !== "string") continue;
    changedEntries.push({
      id: row.id,
      data: row.data,
      ...(typeof row.after === "string" ? { after: row.after } : {}),
    });
  }
  const matrixCells = readMatrixCells(raw.matrixCells);
  if (
    createdEntryIds.length === 0 &&
    !createdAfter &&
    changedEntries.length === 0 &&
    raw.prevMatrix === undefined &&
    !matrixCells
  ) {
    return null;
  }
  return {
    at: typeof raw.at === "string" ? raw.at : "",
    createdEntryIds,
    ...(createdAfter ? { createdAfter } : {}),
    changedEntries,
    ...(raw.prevMatrix !== undefined ? { prevMatrix: raw.prevMatrix } : {}),
    ...(matrixCells ? { matrixCells } : {}),
  };
}

/**
 * Лог отката ведёт только сервер (автозаполнение и откат). Любая другая
 * запись конфига — сохранение с сайта, нормализатор журнала — берёт его из
 * конфига в БД: копия клиента устаревшая, а нормализатор его выбрасывает.
 */
export function carryAutoFillUndo(previousConfig: unknown, nextConfig: unknown): unknown {
  if (!isRecord(nextConfig)) return nextConfig;
  const stored = isRecord(previousConfig) ? previousConfig[AUTO_FILL_UNDO_KEY] : undefined;
  if (stored === undefined) {
    if (!(AUTO_FILL_UNDO_KEY in nextConfig)) return nextConfig;
    const copy = { ...nextConfig };
    delete copy[AUTO_FILL_UNDO_KEY];
    return copy;
  }
  if (nextConfig[AUTO_FILL_UNDO_KEY] === stored) return nextConfig;
  return { ...nextConfig, [AUTO_FILL_UNDO_KEY]: stored };
}

/**
 * Человек подтвердил клетку матрицы уборки тем же значением, что поставило
 * автозаполнение (задача TasksFlow закрыта по плановой «Т»): матрица не
 * меняется, поэтому откат по сравнению значений снял бы и это подтверждение.
 * Убираем клетку из лога. Возвращает новый лог или null, если клетки в нём нет.
 */
export function forgetAutoFillMatrixCell(
  config: unknown,
  rowId: string,
  dateKey: string
): AutoFillUndoLog | null {
  const log = readAutoFillUndo(config);
  const cells = log?.matrixCells;
  if (!log || !cells?.[rowId]?.[dateKey]) return null;
  const matrixCells = { ...cells };
  const row = { ...cells[rowId] };
  delete row[dateKey];
  if (Object.keys(row).length > 0) matrixCells[rowId] = row;
  else delete matrixCells[rowId];
  const { matrixCells: _previous, ...rest } = log;
  void _previous;
  return Object.keys(matrixCells).length > 0 ? { ...rest, matrixCells } : rest;
}

// ---------------------------------------------------------------------------
// Матрица уборки
// ---------------------------------------------------------------------------

function cellValue(matrix: unknown, rowId: string, dateKey: string): string {
  if (!isRecord(matrix)) return "";
  const row = matrix[rowId];
  if (!isRecord(row)) return "";
  const value = row[dateKey];
  if (typeof value === "string") return value;
  return value === null || value === undefined ? "" : String(value);
}

/** Клетки, которые различаются между двумя матрицами (пусто = нет значения). */
export function diffMatrixCells(
  before: unknown,
  after: unknown
): { rowId: string; dateKey: string; before: string; after: string }[] {
  const keys = new Map<string, Set<string>>();
  for (const matrix of [before, after]) {
    if (!isRecord(matrix)) continue;
    for (const [rowId, row] of Object.entries(matrix)) {
      if (!isRecord(row)) continue;
      const dates = keys.get(rowId) ?? new Set<string>();
      for (const dateKey of Object.keys(row)) dates.add(dateKey);
      keys.set(rowId, dates);
    }
  }
  const out: { rowId: string; dateKey: string; before: string; after: string }[] = [];
  for (const [rowId, dates] of keys) {
    for (const dateKey of dates) {
      const was = cellValue(before, rowId, dateKey);
      const now = cellValue(after, rowId, dateKey);
      if (was !== now) out.push({ rowId, dateKey, before: was, after: now });
    }
  }
  return out;
}

function countCells(cells: Record<string, Record<string, MatrixCellUndo>>): number {
  return Object.values(cells).reduce((sum, row) => sum + Object.keys(row).length, 0);
}

// ---------------------------------------------------------------------------
// Запись лога
// ---------------------------------------------------------------------------

/** Снимок ДО прогона: строки документа за нужные дни и матрица уборки. */
export async function snapshotBeforeAutoFill(
  db: UndoDb,
  params: { documentId: string; dateKeys: string[]; config: unknown }
): Promise<AutoFillSnapshot> {
  const dates = params.dateKeys.map((key) => new Date(`${key}T00:00:00.000Z`));
  const rows = await db.journalDocumentEntry.findMany({
    where: { documentId: params.documentId, date: { in: dates } },
    select: { id: true, data: true },
  });
  const entries = new Map<string, string>();
  for (const row of rows) entries.set(row.id, JSON.stringify(row.data ?? null));
  // Матрицу берём из БД, а не из конфига, который крон загрузил в начале
  // прохода: отметка, поставленная человеком после загрузки, иначе попала
  // бы в лог как поставленная автозаполнением — и откат бы её снял.
  const stored = await db.journalDocument.findUnique({
    where: { id: params.documentId },
    select: { config: true },
  });
  const source = stored ? stored.config : params.config;
  const config = isRecord(source) ? source : null;
  return {
    entries,
    // Старые конфиги уборки держат отметки только в `marks`.
    prevMatrix: config ? (config.matrix ?? config.marks) : undefined,
  };
}

/**
 * Дописать лог после прогона. Возвращает число пунктов в логе — ноль
 * означает, что автозаполнению нечего было делать.
 *
 * Строка или клетка, которую человек успел поменять между прогонами, а
 * следующий прогон дописал в неё ещё, получает новую точку отката —
 * состояние, оставленное человеком: откат не должен вернуть её к болванке.
 */
export async function recordAutoFillUndo(
  db: UndoDb,
  params: {
    documentId: string;
    dateKeys: string[];
    before: AutoFillSnapshot;
    /** Конфиг документа ПОСЛЕ прогона — из него берём накопленный лог. */
    configAfter: unknown;
  }
): Promise<number> {
  const dates = params.dateKeys.map((key) => new Date(`${key}T00:00:00.000Z`));
  const rows = await db.journalDocumentEntry.findMany({
    where: { documentId: params.documentId, date: { in: dates } },
    select: { id: true, data: true },
  });

  const config = isRecord(params.configAfter) ? { ...params.configAfter } : {};
  const previous = readAutoFillUndo(config);

  // Прежний лог сохраняем: откат должен вернуть журнал к состоянию до
  // ПЕРВОГО автоматического прогона, а не только до последней ночи.
  const legacyCreated = new Set(previous?.createdEntryIds ?? []);
  const createdAfter = new Map(Object.entries(previous?.createdAfter ?? {}));
  const changed = new Map<string, AutoFillUndoLog["changedEntries"][number]>(
    (previous?.changedEntries ?? []).map((row) => [row.id, { ...row }])
  );
  const matrixCells: Record<string, Record<string, MatrixCellUndo>> = {};
  for (const [rowId, row] of Object.entries(previous?.matrixCells ?? {})) {
    matrixCells[rowId] = Object.fromEntries(
      Object.entries(row).map(([dateKey, cell]) => [dateKey, { ...cell }])
    );
  }

  let recorded = 0;
  for (const row of rows) {
    const after = fingerprint(row.data ?? null);
    const beforeJson = params.before.entries.get(row.id);
    if (beforeJson === undefined) {
      if (legacyCreated.size + createdAfter.size >= MAX_CREATED) continue;
      createdAfter.set(row.id, after);
      recorded += 1;
      continue;
    }
    if (beforeJson === JSON.stringify(row.data ?? null)) continue;
    const beforeData = JSON.parse(beforeJson) as unknown;
    const beforePrint = fingerprint(beforeData);
    recorded += 1;

    const createdPrint = createdAfter.get(row.id);
    if (createdPrint !== undefined) {
      if (createdPrint === beforePrint) {
        createdAfter.set(row.id, after);
        continue;
      }
      // В созданную строку успел записать человек: удалять её при откате
      // нельзя — вернём то, что он оставил.
      createdAfter.delete(row.id);
    } else if (legacyCreated.has(row.id)) {
      // Старый лог без отпечатка: кто писал в строку до этого прогона,
      // неизвестно — откат вернёт её к состоянию перед этим прогоном.
      legacyCreated.delete(row.id);
    } else {
      const known = changed.get(row.id);
      if (known?.after !== undefined && known.after === beforePrint) {
        known.after = after;
        continue;
      }
    }
    if (!changed.has(row.id) && changed.size >= MAX_CHANGED) continue;
    changed.set(row.id, { id: row.id, data: beforeData, after });
  }

  for (const cell of diffMatrixCells(params.before.prevMatrix, config.matrix)) {
    const known = matrixCells[cell.rowId]?.[cell.dateKey];
    if (known && known.after === cell.before) {
      if (known.before === cell.after) delete matrixCells[cell.rowId][cell.dateKey];
      else known.after = cell.after;
    } else {
      if (!known && countCells(matrixCells) >= MAX_MATRIX_CELLS) continue;
      (matrixCells[cell.rowId] ??= {})[cell.dateKey] = {
        before: cell.before,
        after: cell.after,
      };
    }
    recorded += 1;
  }
  for (const rowId of Object.keys(matrixCells)) {
    if (Object.keys(matrixCells[rowId]).length === 0) delete matrixCells[rowId];
  }

  if (recorded === 0) return 0;

  const cellCount = countCells(matrixCells);
  const log: AutoFillUndoLog = {
    at: new Date().toISOString(),
    createdEntryIds: [...legacyCreated],
    ...(createdAfter.size > 0 ? { createdAfter: Object.fromEntries(createdAfter) } : {}),
    changedEntries: [...changed.values()],
    ...(previous?.prevMatrix !== undefined ? { prevMatrix: previous.prevMatrix } : {}),
    ...(cellCount > 0 ? { matrixCells } : {}),
  };

  await db.journalDocument.update({
    where: { id: params.documentId },
    data: {
      config: { ...config, [AUTO_FILL_UNDO_KEY]: log } as unknown as Prisma.InputJsonValue,
    },
  });
  return legacyCreated.size + createdAfter.size + changed.size + cellCount;
}

// ---------------------------------------------------------------------------
// Откат
// ---------------------------------------------------------------------------

export type AutoFillRevertRow = {
  id: string;
  data: unknown;
  createdAt: Date;
  updatedAt: Date;
  verificationStatus: string | null;
};

export type AutoFillRevertPlan = {
  /** Строки к удалению (с `updatedAt` на момент чтения). */
  remove: AutoFillRevertRow[];
  /** Строки, которым возвращаем прежние `data`. */
  restore: { row: AutoFillRevertRow; data: unknown }[];
  /** Матрица уборки после отката или null, если клетки не меняются. */
  matrix: Record<string, unknown> | null;
  /** Пункты лога, оставленные как есть: в них уже писали люди. */
  kept: number;
};

/**
 * Что можно откатить, не задев чужих записей. Чистая функция: строки
 * документа и текущая матрица — на входе, решения — на выходе.
 */
export function planAutoFillRevert(
  log: AutoFillUndoLog,
  rows: ReadonlyMap<string, AutoFillRevertRow>,
  currentMatrix: unknown
): AutoFillRevertPlan {
  const plan: AutoFillRevertPlan = { remove: [], restore: [], matrix: null, kept: 0 };
  // Проверяющий уже принял решение по строке — это действие человека.
  const reviewed = (row: AutoFillRevertRow) => row.verificationStatus != null;
  // Старый код клал строку, созданную одним прогоном и дописанную другим,
  // в оба списка: решаем по ней один раз.
  const handled = new Set<string>();

  for (const [id, after] of Object.entries(log.createdAfter ?? {})) {
    const row = rows.get(id);
    if (!row) continue;
    handled.add(id);
    if (reviewed(row) || hasNewHumanMarks(row.data, undefined) || fingerprint(row.data ?? null) !== after) {
      plan.kept += 1;
    } else {
      plan.remove.push(row);
    }
  }

  for (const id of log.createdEntryIds) {
    if (handled.has(id)) continue;
    const row = rows.get(id);
    if (!row) continue;
    handled.add(id);
    const untouched =
      row.updatedAt.getTime() - row.createdAt.getTime() <= UNTOUCHED_TOLERANCE_MS;
    if (!untouched || reviewed(row) || hasNewHumanMarks(row.data, undefined)) {
      plan.kept += 1;
    } else {
      plan.remove.push(row);
    }
  }

  for (const entry of log.changedEntries) {
    if (handled.has(entry.id)) continue;
    const row = rows.get(entry.id);
    if (!row) continue;
    handled.add(entry.id);
    if (
      entry.after === undefined ||
      reviewed(row) ||
      hasNewHumanMarks(row.data, entry.data) ||
      fingerprint(row.data ?? null) !== entry.after
    ) {
      plan.kept += 1;
    } else {
      plan.restore.push({ row, data: entry.data });
    }
  }

  // Старый `prevMatrix` не накатываем: какие клетки после него поставили
  // люди, из него не понять.
  if (log.matrixCells && isRecord(currentMatrix)) {
    const matrix = JSON.parse(JSON.stringify(currentMatrix)) as Record<string, unknown>;
    let changedAny = false;
    for (const [rowId, cells] of Object.entries(log.matrixCells)) {
      for (const [dateKey, cell] of Object.entries(cells)) {
        if (cellValue(matrix, rowId, dateKey) !== cell.after) {
          plan.kept += 1;
          continue;
        }
        if (cell.before === "") {
          const row = matrix[rowId] as Record<string, unknown>;
          delete row[dateKey];
          if (Object.keys(row).length === 0) delete matrix[rowId];
        } else {
          const row = isRecord(matrix[rowId]) ? (matrix[rowId] as Record<string, unknown>) : {};
          row[dateKey] = cell.before;
          matrix[rowId] = row;
        }
        changedAny = true;
      }
    }
    if (changedAny) plan.matrix = matrix;
  } else if (log.matrixCells) {
    plan.kept += countCells(log.matrixCells);
  }

  return plan;
}

/** Откатить то, что записало автозаполнение и что люди не трогали, и стереть лог. */
export async function revertAutoFill(
  db: UndoDb,
  params: { documentId: string; config: unknown }
): Promise<{ removed: number; restored: number; kept: number }> {
  const fresh = await db.journalDocument.findUnique({
    where: { id: params.documentId },
    select: { config: true },
  });
  const config = fresh ? fresh.config : params.config;
  const log = readAutoFillUndo(config);
  if (!log) return { removed: 0, restored: 0, kept: 0 };

  const ids = [
    ...new Set([
      ...log.createdEntryIds,
      ...Object.keys(log.createdAfter ?? {}),
      ...log.changedEntries.map((row) => row.id),
    ]),
  ];
  const rows =
    ids.length > 0
      ? await db.journalDocumentEntry.findMany({
          where: { documentId: params.documentId, id: { in: ids } },
          select: {
            id: true,
            data: true,
            createdAt: true,
            updatedAt: true,
            verificationStatus: true,
          },
        })
      : [];
  const plan = planAutoFillRevert(
    log,
    new Map(rows.map((row) => [row.id, row as AutoFillRevertRow])),
    isRecord(config) ? config.matrix : undefined
  );
  let kept = plan.kept;

  // Условие по `updatedAt`: строку, в которую записали после чтения
  // (QR-отметка прямо во время отката), не трогаем.
  let removed = 0;
  for (let index = 0; index < plan.remove.length; index += DELETE_CHUNK) {
    const chunk = plan.remove.slice(index, index + DELETE_CHUNK);
    const result = await db.journalDocumentEntry.deleteMany({
      where: {
        documentId: params.documentId,
        OR: chunk.map((row) => ({ id: row.id, updatedAt: row.updatedAt })),
      },
    });
    removed += result.count;
  }
  kept += plan.remove.length - removed;

  let restored = 0;
  for (const item of plan.restore) {
    const result = await db.journalDocumentEntry.updateMany({
      where: {
        id: item.row.id,
        documentId: params.documentId,
        updatedAt: item.row.updatedAt,
      },
      data: { data: (item.data ?? {}) as Prisma.InputJsonValue },
    });
    restored += result.count;
  }
  kept += plan.restore.length - restored;

  const nextConfig = isRecord(config) ? { ...config } : {};
  delete nextConfig[AUTO_FILL_UNDO_KEY];
  if (plan.matrix) {
    nextConfig.matrix = plan.matrix;
    if ("marks" in nextConfig) nextConfig.marks = plan.matrix;
  }

  await db.journalDocument.update({
    where: { id: params.documentId },
    data: { config: nextConfig as unknown as Prisma.InputJsonValue },
  });

  return { removed, restored, kept };
}
