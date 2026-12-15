import { promisify } from "node:util";
import zlib from "node:zlib";
import { Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { journalTitle } from "@/i18n/journal-presentation";
import type { Locale } from "@/i18n/locales";
import { loadMessages } from "@/i18n/messages";
import {
  BEFORE_AI_DEDUP_MS,
  diffVersion,
  documentFingerprint,
  documentSnapshot,
  entrySnapshot,
  isJournalVersionReason,
  JOURNAL_VERSION_RETENTION_DAYS,
  planRestore,
  VERSION_DOCUMENT_FIELDS,
  type JournalVersionReason,
  type JournalVersionView,
  type VersionDiff,
  type VersionDocumentSnapshot,
  type VersionEntrySnapshot,
  type VersionPayload,
} from "@/lib/journal-versions";

/**
 * Версии документов журналов — «Резервные копии» (2026-12-15).
 * Снимок документа целиком в `JournalDocumentVersion` (gzip JSON), список,
 * сравнение с текущим документом и восстановление. Чистые части —
 * `journal-versions.ts`.
 */

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

export type VersionActor = { id: string; name: string | null } | null;

/** Сколько версий читать для одной страницы списка (фильтры — в памяти). */
const LIST_WINDOW = 1000;
const LIST_PAGE = 100;
/** Документы, изменённые за столько дней, ночная копия проверяет даже закрытыми. */
const NIGHTLY_LOOKBACK_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function encodeVersionPayload(payload: VersionPayload): Promise<Uint8Array<ArrayBuffer>> {
  const packed = await gzip(Buffer.from(JSON.stringify(payload), "utf8"));
  return new Uint8Array(packed);
}

export async function decodeVersionPayload(bytes: Uint8Array): Promise<VersionPayload> {
  const raw = await gunzip(Buffer.from(bytes));
  return JSON.parse(raw.toString("utf8")) as VersionPayload;
}

const ENTRY_SELECT = {
  id: true,
  employeeId: true,
  date: true,
  data: true,
  verificationStatus: true,
  verificationRejectReason: true,
  verificationDecidedById: true,
  verificationDecidedAt: true,
  updatedAt: true,
} as const;

type LoadedDocument = {
  row: Prisma.JournalDocumentGetPayload<{ include: { template: { select: { code: true } } } }>;
  entries: Array<Prisma.JournalDocumentEntryGetPayload<{ select: typeof ENTRY_SELECT }>>;
};

async function loadDocument(documentId: string, organizationId?: string): Promise<LoadedDocument | null> {
  const row = await db.journalDocument.findUnique({
    where: { id: documentId },
    include: { template: { select: { code: true } } },
  });
  if (!row || (organizationId && row.organizationId !== organizationId)) return null;
  const entries = await db.journalDocumentEntry.findMany({
    where: { documentId },
    select: ENTRY_SELECT,
    orderBy: [{ date: "asc" }, { employeeId: "asc" }],
  });
  return { row, entries };
}

function fingerprintOf(loaded: LoadedDocument): string {
  const last = loaded.entries.reduce<Date | null>(
    (max, entry) => (max === null || entry.updatedAt > max ? entry.updatedAt : max),
    null
  );
  return documentFingerprint({
    documentUpdatedAt: loaded.row.updatedAt,
    entryCount: loaded.entries.length,
    lastEntryUpdatedAt: last,
  });
}

function payloadOf(loaded: LoadedDocument): VersionPayload {
  return {
    v: 1,
    document: documentSnapshot(loaded.row as unknown as Parameters<typeof documentSnapshot>[0], loaded.row.template.code),
    entries: loaded.entries.map(entrySnapshot),
  };
}

export type SnapshotResult =
  | { status: "created"; id: string }
  | { status: "unchanged" }
  | { status: "missing" };

/**
 * Сохранить версию документа. Ночная и ручная копия не пишется, если
 * документ не менялся с прошлой версии; «перед записью ИИ» — ещё и если
 * тот же человек уже получил такую точку возврата за последние 10 минут.
 * Перед удалением и восстановлением версия пишется всегда.
 */
export async function snapshotDocument(args: {
  documentId: string;
  reason: JournalVersionReason;
  actor?: VersionActor;
  organizationId?: string;
  now?: Date;
}): Promise<SnapshotResult> {
  const loaded = await loadDocument(args.documentId, args.organizationId);
  if (!loaded) return { status: "missing" };
  const fingerprint = fingerprintOf(loaded);
  const now = args.now ?? new Date();

  if (args.reason === "daily" || args.reason === "manual" || args.reason === "before_ai") {
    const latest = await db.journalDocumentVersion.findFirst({
      where: { organizationId: loaded.row.organizationId, documentId: loaded.row.id },
      orderBy: { createdAt: "desc" },
      select: { fingerprint: true, reason: true, actorId: true, createdAt: true },
    });
    if (latest?.fingerprint === fingerprint) return { status: "unchanged" };
    if (
      args.reason === "before_ai" &&
      latest?.reason === "before_ai" &&
      latest.actorId === (args.actor?.id ?? null) &&
      now.getTime() - latest.createdAt.getTime() < BEFORE_AI_DEDUP_MS
    ) {
      return { status: "unchanged" };
    }
  }

  const payload = await encodeVersionPayload(payloadOf(loaded));
  const created = await db.journalDocumentVersion.create({
    data: {
      organizationId: loaded.row.organizationId,
      documentId: loaded.row.id,
      templateCode: loaded.row.template.code,
      title: loaded.row.title,
      buildingId: loaded.row.buildingId,
      reason: args.reason,
      actorId: args.actor?.id ?? null,
      actorName: args.actor?.name ?? null,
      fingerprint,
      entryCount: loaded.entries.length,
      payload,
      sizeBytes: payload.byteLength,
      createdAt: now,
    },
    select: { id: true },
  });
  return { status: "created", id: created.id };
}

/** То же, но без исключений: точка возврата не должна ломать исходное действие. */
export async function snapshotDocumentSafe(args: Parameters<typeof snapshotDocument>[0]): Promise<SnapshotResult | null> {
  try {
    return await snapshotDocument(args);
  } catch (error) {
    console.error("[journal-versions] snapshot failed", args.documentId, args.reason, error);
    return null;
  }
}

/**
 * Документы организации, которые стоит проверить: активные и изменённые за
 * последние дни (закрытые тоже правят задним числом).
 */
async function candidateDocuments(organizationId: string | null, now: Date) {
  const since = new Date(now.getTime() - NIGHTLY_LOOKBACK_DAYS * DAY_MS);
  return db.journalDocument.findMany({
    where: {
      ...(organizationId ? { organizationId } : {}),
      OR: [{ status: "active" }, { updatedAt: { gte: since } }, { entries: { some: { updatedAt: { gte: since } } } }],
    },
    select: { id: true, organizationId: true, buildingId: true, updatedAt: true },
  });
}

/**
 * Копия всех изменившихся документов организации: ночью (`daily`) и по
 * кнопке «Сохранить копию сейчас» (`manual`). `canSee` — точка документа
 * доступна человеку (руководитель точки сохраняет только свои).
 */
export async function snapshotChangedDocuments(args: {
  organizationId: string;
  reason: "daily" | "manual";
  actor?: VersionActor;
  canSee?: (buildingId: string | null) => boolean;
  now?: Date;
}): Promise<{ created: number; unchanged: number; failed: number }> {
  const now = args.now ?? new Date();
  const docs = (await candidateDocuments(args.organizationId, now)).filter(
    (doc) => !args.canSee || args.canSee(doc.buildingId)
  );
  const result = { created: 0, unchanged: 0, failed: 0 };
  if (docs.length === 0) return result;

  // Быстрый отсев без чтения ячеек: отпечаток считается группировкой в базе.
  const [stats, latest] = await Promise.all([
    db.journalDocumentEntry.groupBy({
      by: ["documentId"],
      where: { documentId: { in: docs.map((doc) => doc.id) } },
      _count: { _all: true },
      _max: { updatedAt: true },
    }),
    db.journalDocumentVersion.findMany({
      where: { organizationId: args.organizationId, documentId: { in: docs.map((doc) => doc.id) } },
      orderBy: { createdAt: "desc" },
      distinct: ["documentId"],
      select: { documentId: true, fingerprint: true },
    }),
  ]);
  const statByDoc = new Map(stats.map((row) => [row.documentId, row]));
  const latestByDoc = new Map(latest.map((row) => [row.documentId, row.fingerprint]));

  for (const doc of docs) {
    const stat = statByDoc.get(doc.id);
    const fingerprint = documentFingerprint({
      documentUpdatedAt: doc.updatedAt,
      entryCount: stat?._count._all ?? 0,
      lastEntryUpdatedAt: stat?._max.updatedAt ?? null,
    });
    if (latestByDoc.get(doc.id) === fingerprint) {
      result.unchanged += 1;
      continue;
    }
    const saved = await snapshotDocumentSafe({
      documentId: doc.id,
      organizationId: args.organizationId,
      reason: args.reason,
      actor: args.actor ?? null,
      now,
    });
    if (saved === null) result.failed += 1;
    else if (saved.status === "created") result.created += 1;
    else result.unchanged += 1;
  }
  return result;
}

/** Удалить версии старше 30 дней (всех организаций или одной). */
export async function purgeExpiredJournalVersions(now = new Date(), organizationId?: string): Promise<number> {
  const cutoff = new Date(now.getTime() - JOURNAL_VERSION_RETENTION_DAYS * DAY_MS);
  const result = await db.journalDocumentVersion.deleteMany({
    where: { createdAt: { lt: cutoff }, ...(organizationId ? { organizationId } : {}) },
  });
  return result.count;
}

/** Ночной проход по всем организациям: копии изменившихся документов и уборка старых. */
export async function runNightlyJournalVersions(now = new Date()): Promise<{
  organizations: number;
  created: number;
  unchanged: number;
  failed: number;
  purged: number;
}> {
  const purged = await purgeExpiredJournalVersions(now);
  const docs = await candidateDocuments(null, now);
  const orgIds = [...new Set(docs.map((doc) => doc.organizationId))];
  const totals = { organizations: orgIds.length, created: 0, unchanged: 0, failed: 0, purged };
  for (const organizationId of orgIds) {
    try {
      const result = await snapshotChangedDocuments({ organizationId, reason: "daily", now });
      totals.created += result.created;
      totals.unchanged += result.unchanged;
      totals.failed += result.failed;
    } catch (error) {
      totals.failed += 1;
      console.error("[journal-versions] nightly failed", organizationId, error);
    }
  }
  return totals;
}

type VisibleWhere = { OR?: Array<{ buildingId: string | null | { in: string[] } }> };

type VersionListRow = {
  id: string;
  documentId: string;
  templateCode: string;
  title: string;
  buildingId: string | null;
  reason: string;
  actorName: string | null;
  entryCount: number;
  sizeBytes: number;
  createdAt: Date;
};

const VERSION_LIST_SELECT = {
  id: true,
  documentId: true,
  templateCode: true,
  title: true,
  buildingId: true,
  reason: true,
  actorName: true,
  entryCount: true,
  sizeBytes: true,
  createdAt: true,
} as const;

/** Строки версий → вид для списка: название журнала, точка, удалён ли документ. */
async function toViews(rows: readonly VersionListRow[], organizationId: string, locale: Locale): Promise<JournalVersionView[]> {
  const documentIds = [...new Set(rows.map((row) => row.documentId))];
  const codes = [...new Set(rows.map((row) => row.templateCode))];
  const buildingIds = [...new Set(rows.map((row) => row.buildingId).filter((id): id is string => Boolean(id)))];
  const [existing, templates, buildings, messages] = await Promise.all([
    documentIds.length
      ? db.journalDocument.findMany({ where: { id: { in: documentIds }, organizationId }, select: { id: true } })
      : Promise.resolve([]),
    codes.length ? db.journalTemplate.findMany({ where: { code: { in: codes } }, select: { code: true, name: true } }) : Promise.resolve([]),
    buildingIds.length
      ? db.building.findMany({ where: { id: { in: buildingIds }, organizationId }, select: { id: true, name: true } })
      : Promise.resolve([]),
    loadMessages(locale),
  ]);
  const alive = new Set(existing.map((doc) => doc.id));
  const templateName = new Map(templates.map((tpl) => [tpl.code, tpl.name]));
  const buildingName = new Map(buildings.map((building) => [building.id, building.name]));
  return rows.map((row) => ({
    id: row.id,
    documentId: row.documentId,
    templateCode: row.templateCode,
    journalName: journalTitle(locale, messages.journals.names, row.templateCode, templateName.get(row.templateCode) ?? row.templateCode),
    title: row.title,
    buildingId: row.buildingId,
    buildingName: row.buildingId ? (buildingName.get(row.buildingId) ?? null) : null,
    reason: isJournalVersionReason(row.reason) ? row.reason : "daily",
    actorName: row.actorName,
    entryCount: row.entryCount,
    sizeBytes: row.sizeBytes,
    createdAt: row.createdAt.toISOString(),
    documentDeleted: !alive.has(row.documentId),
  }));
}

/**
 * Версии организации для раздела «Резервные копии», свежие сверху. Фильтры:
 * документ, «только удалённые документы», поиск по названию документа и
 * журнала; `visibleWhere` — точки, доступные человеку.
 */
export async function listJournalVersions(args: {
  organizationId: string;
  locale: Locale;
  visibleWhere?: VisibleWhere;
  documentId?: string | null;
  deletedOnly?: boolean;
  query?: string | null;
  before?: Date | null;
  limit?: number;
}): Promise<{ items: JournalVersionView[]; hasMore: boolean }> {
  const rows = await db.journalDocumentVersion.findMany({
    where: {
      organizationId: args.organizationId,
      ...(args.visibleWhere ?? {}),
      ...(args.documentId ? { documentId: args.documentId } : {}),
      ...(args.before ? { createdAt: { lt: args.before } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: LIST_WINDOW,
    select: VERSION_LIST_SELECT,
  });
  const views = (await toViews(rows, args.organizationId, args.locale)).filter((view) => {
    if (args.deletedOnly && !view.documentDeleted) return false;
    const needle = args.query?.trim().toLocaleLowerCase("ru") ?? "";
    return !needle || `${view.title} ${view.journalName}`.toLocaleLowerCase("ru").includes(needle);
  });
  const limit = args.limit ?? LIST_PAGE;
  return { items: views.slice(0, limit), hasMore: views.length > limit || rows.length === LIST_WINDOW };
}

async function currentState(documentId: string, organizationId: string) {
  const loaded = await loadDocument(documentId, organizationId);
  if (!loaded) return null;
  return { loaded, snapshot: payloadOf(loaded) };
}

export type JournalVersionDetail = {
  version: JournalVersionView;
  diff: VersionDiff;
  employees: Record<string, string>;
};

/** Версия и что изменилось с неё. null — нет такой версии (или чужая точка). */
export async function getJournalVersionDetail(args: {
  organizationId: string;
  versionId: string;
  locale: Locale;
  canSee?: (buildingId: string | null) => boolean;
}): Promise<JournalVersionDetail | null> {
  const row = await db.journalDocumentVersion.findFirst({
    where: { id: args.versionId, organizationId: args.organizationId },
  });
  if (!row || (args.canSee && !args.canSee(row.buildingId))) return null;
  const payload = await decodeVersionPayload(row.payload);
  const current = await currentState(row.documentId, args.organizationId);
  const diff = diffVersion(payload, current ? { document: current.snapshot.document, entries: current.snapshot.entries } : null);
  const employeeIds = [...new Set(diff.samples.map((sample) => sample.employeeId))];
  const people = employeeIds.length
    ? await db.user.findMany({ where: { id: { in: employeeIds } }, select: { id: true, name: true } })
    : [];
  const [version] = await toViews([row], args.organizationId, args.locale);
  return { version, diff, employees: Object.fromEntries(people.map((person) => [person.id, person.name])) };
}

export type RestoreResult =
  | {
      ok: true;
      recreated: boolean;
      created: number;
      updated: number;
      removed: number;
      skipped: number;
      backupVersionId: string | null;
    }
  | { ok: false; code: "notFound" | "templateMissing" | "backupFailed"; error: string };

function documentData(document: VersionDocumentSnapshot, alive: { building: boolean; users: Set<string> }) {
  const date = (value: unknown) => (value ? new Date(String(value)) : null);
  const user = (value: unknown) => (typeof value === "string" && alive.users.has(value) ? value : null);
  const fields = Object.fromEntries(VERSION_DOCUMENT_FIELDS.map((field) => [field, document[field] ?? null])) as Record<string, unknown>;
  return {
    title: String(fields.title ?? ""),
    config: fields.config === null || fields.config === undefined ? Prisma.DbNull : (fields.config as Prisma.InputJsonValue),
    dateFrom: date(fields.dateFrom) ?? new Date(),
    dateTo: date(fields.dateTo) ?? new Date(),
    responsibleUserId: user(fields.responsibleUserId),
    responsibleTitle: (fields.responsibleTitle as string | null) ?? null,
    verifierUserId: user(fields.verifierUserId),
    verificationStatus: (fields.verificationStatus as string | null) ?? null,
    verificationDecidedById: user(fields.verificationDecidedById),
    verificationDecidedAt: date(fields.verificationDecidedAt),
    verificationRejectReason: (fields.verificationRejectReason as string | null) ?? null,
    status: (fields.status as string | null) ?? "active",
    autoFill: fields.autoFill === true,
    createdById: user(fields.createdById),
    buildingId: alive.building ? ((fields.buildingId as string | null) ?? null) : null,
  };
}

function entryData(entry: VersionEntrySnapshot, users: Set<string>) {
  return {
    data: (entry.data ?? {}) as Prisma.InputJsonValue,
    verificationStatus: entry.verificationStatus,
    verificationRejectReason: entry.verificationRejectReason,
    verificationDecidedById: entry.verificationDecidedById && users.has(entry.verificationDecidedById) ? entry.verificationDecidedById : null,
    verificationDecidedAt: entry.verificationDecidedAt ? new Date(entry.verificationDecidedAt) : null,
  };
}

/**
 * Восстановить документ из версии: шапка и config как в версии, ячейки
 * версии возвращаются; без `keepNewer` ячейки, появившиеся после версии,
 * удаляются. Удалённый документ создаётся заново с тем же id. Перед этим
 * текущее состояние сохраняется версией «перед восстановлением» — без неё
 * восстановление не выполняется.
 */
export async function restoreJournalVersion(args: {
  organizationId: string;
  versionId: string;
  actor: { id: string; name: string | null };
  keepNewer: boolean;
  canSee?: (buildingId: string | null) => boolean;
}): Promise<RestoreResult> {
  const row = await db.journalDocumentVersion.findFirst({
    where: { id: args.versionId, organizationId: args.organizationId },
  });
  if (!row || (args.canSee && !args.canSee(row.buildingId))) {
    return { ok: false, code: "notFound", error: "Версия не найдена" };
  }
  const payload = await decodeVersionPayload(row.payload);
  const template = await db.journalTemplate.findFirst({
    where: { OR: [{ id: payload.document.templateId }, { code: row.templateCode }] },
    select: { id: true },
  });
  if (!template) return { ok: false, code: "templateMissing", error: "Журнала этой версии больше нет" };

  const existing = await db.journalDocument.findUnique({ where: { id: row.documentId }, select: { id: true, organizationId: true } });
  if (existing && existing.organizationId !== args.organizationId) {
    return { ok: false, code: "notFound", error: "Версия не найдена" };
  }
  let backupVersionId: string | null = null;
  if (existing) {
    const backup = await snapshotDocumentSafe({
      documentId: row.documentId,
      organizationId: args.organizationId,
      reason: "before_restore",
      actor: args.actor,
    });
    if (!backup || backup.status === "missing") {
      return { ok: false, code: "backupFailed", error: "Не удалось сохранить текущее состояние — восстановление отменено" };
    }
    backupVersionId = backup.status === "created" ? backup.id : null;
  }

  // Люди и точка из версии могли исчезнуть: ссылки на них обнуляются,
  // ячейки удалённых сотрудников пропускаются.
  const referencedUsers = new Set<string>(
    [
      ...payload.entries.flatMap((entry) => [entry.employeeId, entry.verificationDecidedById]),
      payload.document.responsibleUserId,
      payload.document.verifierUserId,
      payload.document.verificationDecidedById,
      payload.document.createdById,
    ].filter((id): id is string => typeof id === "string")
  );
  const [users, building] = await Promise.all([
    db.user.findMany({ where: { id: { in: [...referencedUsers] } }, select: { id: true } }),
    typeof payload.document.buildingId === "string"
      ? db.building.findFirst({ where: { id: payload.document.buildingId, organizationId: args.organizationId }, select: { id: true } })
      : Promise.resolve(null),
  ]);
  const aliveUsers = new Set(users.map((user) => user.id));
  const docData = documentData(payload.document, { building: Boolean(building), users: aliveUsers });

  const current = existing
    ? await db.journalDocumentEntry.findMany({ where: { documentId: row.documentId }, select: ENTRY_SELECT })
    : [];
  const plan = planRestore({
    version: payload.entries,
    current: current.map((entry) => ({ id: entry.id, ...entrySnapshot(entry) })),
    keepNewer: args.keepNewer,
    employeeExists: (employeeId) => aliveUsers.has(employeeId),
  });

  await db.$transaction(
    async (tx) => {
      if (existing) {
        await tx.journalDocument.update({ where: { id: row.documentId }, data: docData });
      } else {
        await tx.journalDocument.create({
          data: {
            id: row.documentId,
            organizationId: args.organizationId,
            templateId: template.id,
            createdAt: new Date(payload.document.createdAt),
            ...docData,
          },
        });
      }
      if (plan.remove.length) {
        await tx.journalDocumentEntry.deleteMany({ where: { id: { in: plan.remove }, documentId: row.documentId } });
      }
      for (const item of plan.update) {
        await tx.journalDocumentEntry.update({ where: { id: item.id }, data: entryData(item.entry, aliveUsers) });
      }
      if (plan.create.length) {
        await tx.journalDocumentEntry.createMany({
          data: plan.create.map((entry) => ({
            documentId: row.documentId,
            employeeId: entry.employeeId,
            date: new Date(entry.date),
            ...entryData(entry, aliveUsers),
          })),
          skipDuplicates: true,
        });
      }
    },
    { timeout: 120_000, maxWait: 10_000 }
  );

  await db.auditLog
    .create({
      data: {
        organizationId: args.organizationId,
        userId: args.actor.id,
        userName: args.actor.name,
        action: "journal_version.restored",
        entity: "JournalDocument",
        entityId: row.documentId,
        details: {
          versionId: row.id,
          versionCreatedAt: row.createdAt.toISOString(),
          reason: row.reason,
          keepNewer: args.keepNewer,
          recreated: !existing,
          created: plan.create.length,
          updated: plan.update.length,
          removed: plan.remove.length,
          skipped: plan.skipped,
          backupVersionId,
        },
      },
    })
    .catch((error) => console.error("[journal-versions] audit restore failed", error));

  return {
    ok: true,
    recreated: !existing,
    created: plan.create.length,
    updated: plan.update.length,
    removed: plan.remove.length,
    skipped: plan.skipped,
    backupVersionId,
  };
}

/** Перед удалением документов: версия каждого. false — хоть одна не сохранилась (удалять нельзя). */
export async function snapshotBeforeDelete(args: {
  organizationId: string;
  documentIds: readonly string[];
  actor: VersionActor;
}): Promise<boolean> {
  for (const documentId of args.documentIds) {
    const saved = await snapshotDocumentSafe({
      documentId,
      organizationId: args.organizationId,
      reason: "before_delete",
      actor: args.actor,
    });
    if (!saved || saved.status === "missing") return false;
  }
  return true;
}
