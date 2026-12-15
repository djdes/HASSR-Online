/**
 * Версии документов журналов — «Резервные копии» (2026-12-15), client-safe
 * часть: виды версий, сроки, отпечаток, сравнение версии с текущим
 * документом и план восстановления. Работа с базой —
 * `journal-versions.server.ts`.
 *
 * Версия — снимок документа целиком: шапка (поля `JournalDocument`, в том
 * числе `config`) и все ячейки (`JournalDocumentEntry`). Восстановление
 * делает документ таким, как в версии; ячейки, которых в версии нет, по
 * умолчанию остаются («оставить новые записи»).
 */

export const JOURNAL_VERSION_REASONS = ["daily", "manual", "before_ai", "before_delete", "before_restore"] as const;
export type JournalVersionReason = (typeof JOURNAL_VERSION_REASONS)[number];

export const JOURNAL_VERSION_RETENTION_DAYS = 30;
/** Подряд идущие записи ИИ одним человеком — одна точка возврата на 10 минут. */
export const BEFORE_AI_DEDUP_MS = 10 * 60 * 1000;
/** Сколько отличий показывать в окне «Посмотреть». */
export const VERSION_DIFF_SAMPLE_LIMIT = 50;

export function isJournalVersionReason(value: unknown): value is JournalVersionReason {
  return typeof value === "string" && (JOURNAL_VERSION_REASONS as readonly string[]).includes(value);
}

/**
 * Поля документа, которые хранит версия и возвращает восстановление. Список
 * явный: новое поле модели не ломает старые версии, а удалённое не мешает
 * восстановлению.
 */
export const VERSION_DOCUMENT_FIELDS = [
  "title",
  "config",
  "dateFrom",
  "dateTo",
  "responsibleUserId",
  "responsibleTitle",
  "verifierUserId",
  "verificationStatus",
  "verificationDecidedById",
  "verificationDecidedAt",
  "verificationRejectReason",
  "status",
  "autoFill",
  "createdById",
  "buildingId",
] as const;
export type VersionDocumentField = (typeof VERSION_DOCUMENT_FIELDS)[number];

/** Поля документа, которые сравниваются для «документ изменён» (без служебных). */
const COMPARED_DOCUMENT_FIELDS: readonly VersionDocumentField[] = [
  "title",
  "config",
  "dateFrom",
  "dateTo",
  "responsibleUserId",
  "responsibleTitle",
  "verifierUserId",
  "status",
  "buildingId",
];

export type VersionDocumentSnapshot = {
  id: string;
  templateId: string;
  templateCode: string;
  createdAt: string;
} & { [K in VersionDocumentField]: unknown };

export type VersionEntrySnapshot = {
  employeeId: string;
  /** ISO-время дня ячейки (полночь UTC), как в базе. */
  date: string;
  data: unknown;
  verificationStatus: string | null;
  verificationRejectReason: string | null;
  verificationDecidedById: string | null;
  verificationDecidedAt: string | null;
};

export type VersionPayload = {
  /** Версия формата снимка. */
  v: 1;
  document: VersionDocumentSnapshot;
  entries: VersionEntrySnapshot[];
};

function toIso(value: unknown): unknown {
  return value instanceof Date ? value.toISOString() : value;
}

/** Строка документа из базы → снимок (даты строками ISO). */
export function documentSnapshot(row: Record<string, unknown> & { id: string; templateId: string; createdAt: Date | string }, templateCode: string): VersionDocumentSnapshot {
  const fields = Object.fromEntries(VERSION_DOCUMENT_FIELDS.map((field) => [field, toIso(row[field] ?? null)])) as {
    [K in VersionDocumentField]: unknown;
  };
  return {
    id: row.id,
    templateId: row.templateId,
    templateCode,
    createdAt: String(toIso(row.createdAt)),
    ...fields,
  };
}

export function entrySnapshot(row: {
  employeeId: string;
  date: Date | string;
  data: unknown;
  verificationStatus?: string | null;
  verificationRejectReason?: string | null;
  verificationDecidedById?: string | null;
  verificationDecidedAt?: Date | string | null;
}): VersionEntrySnapshot {
  return {
    employeeId: row.employeeId,
    date: String(toIso(row.date)),
    data: row.data ?? null,
    verificationStatus: row.verificationStatus ?? null,
    verificationRejectReason: row.verificationRejectReason ?? null,
    verificationDecidedById: row.verificationDecidedById ?? null,
    verificationDecidedAt: (toIso(row.verificationDecidedAt ?? null) as string | null) ?? null,
  };
}

/**
 * Отпечаток документа: число ячеек, последнее изменение ячейки и документа.
 * Правка ячейки двигает её `updatedAt`, удаление меняет число, правка шапки —
 * `updatedAt` документа. Одинаковый отпечаток — документ не менялся.
 */
export function documentFingerprint(args: {
  documentUpdatedAt: Date | string;
  entryCount: number;
  lastEntryUpdatedAt: Date | string | null;
}): string {
  const ms = (value: Date | string | null) => (value === null ? 0 : new Date(value).getTime());
  return `${args.entryCount}:${ms(args.lastEntryUpdatedAt)}:${ms(args.documentUpdatedAt)}`;
}

/** JSON с упорядоченными ключами — для сравнения содержимого. */
export function stableJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function cellKey(entry: { employeeId: string; date: string }): string {
  return `${entry.employeeId}|${new Date(entry.date).toISOString()}`;
}

function cellContent(entry: VersionEntrySnapshot): string {
  return stableJson({
    data: entry.data,
    verificationStatus: entry.verificationStatus,
    verificationRejectReason: entry.verificationRejectReason,
    verificationDecidedById: entry.verificationDecidedById,
    verificationDecidedAt: entry.verificationDecidedAt ? new Date(entry.verificationDecidedAt).toISOString() : null,
  });
}

export type VersionDiffSample = {
  employeeId: string;
  /** YYYY-MM-DD */
  date: string;
  /** changed — разное содержимое; missing — в версии есть, сейчас нет; added — появилась после версии. */
  kind: "changed" | "missing" | "added";
  before: unknown;
  now: unknown;
};

export type VersionDiff = {
  /** Документа сейчас нет — удалён. */
  documentDeleted: boolean;
  /** Шапка или config документа отличаются. */
  documentChanged: boolean;
  changedFields: VersionDocumentField[];
  changed: number;
  missing: number;
  added: number;
  same: number;
  samples: VersionDiffSample[];
};

/** Что изменилось в документе с момента версии. `current` null — документ удалён. */
export function diffVersion(
  version: VersionPayload,
  current: { document: VersionDocumentSnapshot; entries: VersionEntrySnapshot[] } | null,
  limit = VERSION_DIFF_SAMPLE_LIMIT
): VersionDiff {
  const currentEntries = current?.entries ?? [];
  const now = new Map(currentEntries.map((entry) => [cellKey(entry), entry]));
  const then = new Map(version.entries.map((entry) => [cellKey(entry), entry]));
  const samples: VersionDiffSample[] = [];
  const push = (sample: VersionDiffSample) => {
    if (samples.length < limit) samples.push(sample);
  };
  let changed = 0;
  let missing = 0;
  let same = 0;
  for (const [key, entry] of then) {
    const present = now.get(key);
    if (!present) {
      missing += 1;
      push({ employeeId: entry.employeeId, date: entry.date.slice(0, 10), kind: "missing", before: entry.data, now: null });
    } else if (cellContent(present) !== cellContent(entry)) {
      changed += 1;
      push({ employeeId: entry.employeeId, date: entry.date.slice(0, 10), kind: "changed", before: entry.data, now: present.data });
    } else {
      same += 1;
    }
  }
  let added = 0;
  for (const [key, entry] of now) {
    if (then.has(key)) continue;
    added += 1;
    push({ employeeId: entry.employeeId, date: entry.date.slice(0, 10), kind: "added", before: null, now: entry.data });
  }
  const changedFields = current
    ? COMPARED_DOCUMENT_FIELDS.filter((field) => stableJson(version.document[field]) !== stableJson(current.document[field]))
    : [];
  return {
    documentDeleted: current === null,
    documentChanged: changedFields.length > 0,
    changedFields,
    changed,
    missing,
    added,
    same,
    samples,
  };
}

export type RestorePlan = {
  /** Ячейки версии, которых сейчас нет, — создать. */
  create: VersionEntrySnapshot[];
  /** Ячейки, отличающиеся от версии, — вернуть содержимое (id текущей строки). */
  update: Array<{ id: string; entry: VersionEntrySnapshot }>;
  /** Ячейки, появившиеся после версии, — удалить (только без «оставить новые»). */
  remove: string[];
  /** Ячейки версии, чьих сотрудников больше нет в организации, — пропущены. */
  skipped: number;
};

/**
 * План восстановления ячеек: вернуть всё, что в версии, и (без `keepNewer`)
 * убрать то, что появилось после. `employeeExists` — сотрудник ещё есть в
 * организации (удалённого человека ячейка не воскресит).
 */
export function planRestore(args: {
  version: VersionEntrySnapshot[];
  current: Array<VersionEntrySnapshot & { id: string }>;
  keepNewer: boolean;
  employeeExists: (employeeId: string) => boolean;
}): RestorePlan {
  const now = new Map(args.current.map((entry) => [cellKey(entry), entry]));
  const inVersion = new Set<string>();
  const plan: RestorePlan = { create: [], update: [], remove: [], skipped: 0 };
  for (const entry of args.version) {
    const key = cellKey(entry);
    inVersion.add(key);
    if (!args.employeeExists(entry.employeeId)) {
      plan.skipped += 1;
      continue;
    }
    const present = now.get(key);
    if (!present) plan.create.push(entry);
    else if (cellContent(present) !== cellContent(entry)) plan.update.push({ id: present.id, entry });
  }
  if (!args.keepNewer) {
    for (const [key, entry] of now) if (!inVersion.has(key)) plan.remove.push(entry.id);
  }
  return plan;
}

export type JournalVersionView = {
  id: string;
  documentId: string;
  templateCode: string;
  journalName: string;
  title: string;
  buildingId: string | null;
  buildingName: string | null;
  reason: JournalVersionReason;
  actorName: string | null;
  entryCount: number;
  sizeBytes: number;
  createdAt: string;
  /** Документа сейчас нет — удалён. */
  documentDeleted: boolean;
};
