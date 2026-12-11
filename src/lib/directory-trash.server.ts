import { db } from "@/lib/db";
import { trashPurgeCutoff } from "@/lib/directory-trash";
import { PARTNER_SUGGESTION_SCOPES, suggestionKey } from "@/lib/name-suggestions";
import { ensurePartnerNamesBackfilled } from "@/lib/name-suggestions-db";

/**
 * Корзина справочника — серверная часть (2026-12-11). Каждая функция
 * работает только в своей организации: id чужих позиций просто не
 * находятся.
 *
 *  • Продукт в корзине: `isActive=false`, `deletedAt`. Окончательно —
 *    строка удаляется; его имя в памяти наименований получает «надгробие»,
 *    чтобы подсказка не вернулась.
 *  • Наименование поставщика/производителя: `deletedAt`; окончательно —
 *    `purgedAt` (строка остаётся, чтобы имя не вернулось из старых журналов).
 */

const PARTNER_SCOPES = [...PARTNER_SUGGESTION_SCOPES];

export type DirectoryTrashResult = { changed: number; skipped: string[] };

export async function trashProducts(organizationId: string, ids: string[], now = new Date()): Promise<DirectoryTrashResult> {
  if (ids.length === 0) return { changed: 0, skipped: [] };
  const result = await db.product.updateMany({
    where: { organizationId, id: { in: ids }, deletedAt: null },
    data: { isActive: false, deletedAt: now },
  });
  return { changed: result.count, skipped: [] };
}

/**
 * Вернуть продукты из корзины. Если в справочнике уже есть активный
 * продукт с тем же названием (завели заново), восстановленный стал бы
 * неотличимым дублем — такой пропускаем и называем в `skipped`.
 */
export async function restoreProducts(organizationId: string, ids: string[]): Promise<DirectoryTrashResult> {
  if (ids.length === 0) return { changed: 0, skipped: [] };
  const [trashed, active] = await Promise.all([
    db.product.findMany({
      where: { organizationId, id: { in: ids }, deletedAt: { not: null } },
      select: { id: true, name: true },
    }),
    db.product.findMany({ where: { organizationId, isActive: true }, select: { name: true } }),
  ]);
  const taken = new Set(active.map((product) => suggestionKey(product.name)));
  const restore: string[] = [];
  const skipped: string[] = [];
  for (const product of trashed) {
    const key = suggestionKey(product.name);
    if (taken.has(key)) {
      skipped.push(product.name);
      continue;
    }
    taken.add(key);
    restore.push(product.id);
  }
  if (restore.length === 0) return { changed: 0, skipped };
  const result = await db.product.updateMany({
    where: { organizationId, id: { in: restore } },
    data: { isActive: true, deletedAt: null },
  });
  return { changed: result.count, skipped };
}

/**
 * Удалить продукты из корзины насовсем. `ids === null` — все в корзине
 * (с `before` — удалённые раньше этого момента).
 */
export async function purgeProducts(
  organizationId: string,
  ids: string[] | null,
  before?: Date
): Promise<DirectoryTrashResult> {
  const products = await db.product.findMany({
    where: {
      organizationId,
      ...(ids ? { id: { in: ids } } : {}),
      deletedAt: before ? { not: null, lt: before } : { not: null },
    },
    select: { id: true, name: true, deletedAt: true },
  });
  if (products.length === 0) return { changed: 0, skipped: [] };
  await tombstoneProductNames(organizationId, products);
  const result = await db.product.deleteMany({
    where: { organizationId, id: { in: products.map((product) => product.id) }, deletedAt: { not: null } },
  });
  return { changed: result.count, skipped: [] };
}

/**
 * Имя удалённого насовсем продукта в памяти наименований — если после
 * удаления его не вписывали — тоже прячем, иначе после очистки корзины
 * подсказка вернулась бы.
 */
async function tombstoneProductNames(
  organizationId: string,
  products: Array<{ name: string; deletedAt: Date | null }>
): Promise<void> {
  const deletedAtByKey = new Map<string, Date>();
  for (const product of products) {
    if (product.deletedAt) deletedAtByKey.set(suggestionKey(product.name), product.deletedAt);
  }
  if (deletedAtByKey.size === 0) return;
  const rows = await db.nameSuggestion.findMany({
    where: { organizationId, scope: "product", purgedAt: null },
    select: { id: true, value: true, lastUsedAt: true },
  });
  const now = new Date();
  const ids = rows
    .filter((row) => {
      const deletedAt = deletedAtByKey.get(suggestionKey(row.value));
      return deletedAt !== undefined && row.lastUsedAt <= deletedAt;
    })
    .map((row) => row.id);
  if (ids.length === 0) return;
  await db.nameSuggestion.updateMany({ where: { id: { in: ids } }, data: { deletedAt: now, purgedAt: now } });
}

export async function trashNames(organizationId: string, ids: string[], now = new Date()): Promise<DirectoryTrashResult> {
  if (ids.length === 0) return { changed: 0, skipped: [] };
  const result = await db.nameSuggestion.updateMany({
    where: { organizationId, id: { in: ids }, scope: { in: PARTNER_SCOPES }, deletedAt: null },
    data: { deletedAt: now },
  });
  return { changed: result.count, skipped: [] };
}

export async function restoreNames(organizationId: string, ids: string[]): Promise<DirectoryTrashResult> {
  if (ids.length === 0) return { changed: 0, skipped: [] };
  const result = await db.nameSuggestion.updateMany({
    where: { organizationId, id: { in: ids }, scope: { in: PARTNER_SCOPES }, deletedAt: { not: null }, purgedAt: null },
    data: { deletedAt: null },
  });
  return { changed: result.count, skipped: [] };
}

export async function purgeNames(
  organizationId: string,
  ids: string[] | null,
  before?: Date,
  now = new Date()
): Promise<DirectoryTrashResult> {
  const result = await db.nameSuggestion.updateMany({
    where: {
      organizationId,
      ...(ids ? { id: { in: ids } } : {}),
      scope: { in: PARTNER_SCOPES },
      deletedAt: before ? { not: null, lt: before } : { not: null },
      purgedAt: null,
    },
    data: { purgedAt: now },
  });
  return { changed: result.count, skipped: [] };
}

/** «Очистить корзину»: всё, что в ней лежит, — насовсем. */
export async function emptyDirectoryTrash(organizationId: string): Promise<DirectoryTrashResult> {
  const [products, names] = await Promise.all([
    purgeProducts(organizationId, null),
    purgeNames(organizationId, null),
  ]);
  return { changed: products.changed + names.changed, skipped: [] };
}

/** Срок вышел: удалить насовсем то, что пролежало в корзине больше 30 дней. */
export async function purgeExpiredDirectoryTrash(
  organizationId: string,
  now = new Date()
): Promise<{ products: number; names: number }> {
  const cutoff = trashPurgeCutoff(now);
  const [products, names] = await Promise.all([
    purgeProducts(organizationId, null, cutoff),
    purgeNames(organizationId, null, cutoff, now),
  ]);
  return { products: products.changed, names: names.changed };
}

/** Ежедневная уборка по всем организациям (`/api/cron/purge-audit-log`). */
export async function purgeExpiredDirectoryTrashEverywhere(now = new Date()): Promise<{ products: number; names: number }> {
  const cutoff = trashPurgeCutoff(now);
  const [productOrgs, nameOrgs] = await Promise.all([
    db.product.findMany({
      where: { deletedAt: { not: null, lt: cutoff } },
      select: { organizationId: true },
      distinct: ["organizationId"],
    }),
    db.nameSuggestion.findMany({
      where: { scope: { in: PARTNER_SCOPES }, deletedAt: { not: null, lt: cutoff }, purgedAt: null },
      select: { organizationId: true },
      distinct: ["organizationId"],
    }),
  ]);
  const orgIds = new Set([...productOrgs, ...nameOrgs].map((row) => row.organizationId));
  const total = { products: 0, names: 0 };
  for (const organizationId of orgIds) {
    const purged = await purgeExpiredDirectoryTrash(organizationId, now);
    total.products += purged.products;
    total.names += purged.names;
  }
  return total;
}

export type DirectoryTrashEntry = {
  kind: "product" | "name";
  id: string;
  name: string;
  /** Для продукта — вид (raw/semi/finished), для наименования — область. */
  type: string;
  deletedAt: string;
};

/** Содержимое корзины организации (заодно убирает просроченное). */
export async function loadDirectoryTrash(organizationId: string): Promise<DirectoryTrashEntry[]> {
  await purgeExpiredDirectoryTrash(organizationId).catch((error) => {
    console.error("[directory-trash] purge on open failed", error);
  });
  const [products, names] = await Promise.all([
    db.product.findMany({
      where: { organizationId, deletedAt: { not: null } },
      select: { id: true, name: true, kind: true, deletedAt: true },
    }),
    db.nameSuggestion.findMany({
      where: { organizationId, scope: { in: PARTNER_SCOPES }, deletedAt: { not: null }, purgedAt: null },
      select: { id: true, value: true, scope: true, deletedAt: true },
    }),
  ]);
  const entries: DirectoryTrashEntry[] = [
    ...products.map((product) => ({
      kind: "product" as const,
      id: product.id,
      name: product.name,
      type: product.kind,
      deletedAt: (product.deletedAt as Date).toISOString(),
    })),
    ...names.map((row) => ({
      kind: "name" as const,
      id: row.id,
      name: row.value,
      type: row.scope,
      deletedAt: (row.deletedAt as Date).toISOString(),
    })),
  ];
  return entries.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt) || a.name.localeCompare(b.name, "ru"));
}

export type PartnerDirectoryEntry = {
  id: string;
  name: string;
  scope: "manufacturer" | "supplier";
  lastUsedAt: string;
  useCount: number;
};

/** Поставщики и производители организации для страницы справочника. */
export async function loadPartnerDirectory(organizationId: string): Promise<PartnerDirectoryEntry[]> {
  await ensurePartnerNamesBackfilled(organizationId).catch((error) => {
    console.error("[directory-trash] partner backfill failed", error);
  });
  const rows = await db.nameSuggestion.findMany({
    where: { organizationId, scope: { in: PARTNER_SCOPES }, deletedAt: null },
    orderBy: { value: "asc" },
    select: { id: true, value: true, scope: true, lastUsedAt: true, useCount: true },
  });
  return rows.map((row) => ({
    id: row.id,
    name: row.value,
    scope: row.scope === "manufacturer" ? "manufacturer" : "supplier",
    lastUsedAt: row.lastUsedAt.toISOString(),
    useCount: row.useCount,
  }));
}
