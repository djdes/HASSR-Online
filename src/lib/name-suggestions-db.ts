import { db } from "@/lib/db";
import { resolveDishSuggestionOrgIds } from "@/lib/dish-pool";
import { listPoolSharedItems } from "@/lib/master-directory";
import {
  appendSuggestionValues,
  isPartnerSuggestionScope,
  mergeMasterMenuMeta,
  NAME_SUGGESTION_LIMIT,
  normalizeSuggestionMeta,
  normalizeSuggestionValue,
  suggestionKey,
  type NameSuggestionMeta,
  type NameSuggestionScope,
  type PartnerSuggestionScope,
} from "@/lib/name-suggestions";
import { collectPartnerNamesFromConfig, PARTNER_JOURNAL_CODES } from "@/lib/partner-names";

/**
 * Память наименований организации — серверная часть (`@/lib/db`).
 * Используется API `/api/name-suggestions`, QR-вводом и миграцией.
 */

export type NameSuggestionList = {
  values: string[];
  /** Ключ — `suggestionKey(value)`. */
  meta: Record<string, NameSuggestionMeta>;
};

/** Сколько позиций справочника продуктов добавляется к подсказкам сырья. */
const PRODUCT_DIRECTORY_LIMIT = 3000;
/** Сколько поставщиков/производителей памяти отдаётся в подсказки. */
const PARTNER_LIMIT = 1000;

export async function listNameSuggestions(
  organizationId: string,
  scope: NameSuggestionScope
): Promise<NameSuggestionList> {
  if (isPartnerSuggestionScope(scope)) return listPartnerSuggestions(organizationId, scope);
  const memoryRows = await db.nameSuggestion.findMany({
    where: { organizationId, scope, deletedAt: null },
    orderBy: [{ lastUsedAt: "desc" }, { useCount: "desc" }],
    take: NAME_SUGGESTION_LIMIT,
    select: { value: true, meta: true, lastUsedAt: true },
  });
  // Продукт убрали в корзину справочника — его имя из памяти больше не
  // подсказываем, если после удаления его не вписывали снова.
  const trashed =
    scope === "product"
      ? await db.product.findMany({
          where: { organizationId, deletedAt: { not: null } },
          select: { name: true, deletedAt: true },
        })
      : [];
  const trashedAt = new Map(trashed.map((product) => [suggestionKey(product.name), product.deletedAt as Date]));
  const rows = memoryRows.filter((row) => {
    const deletedAt = trashedAt.get(suggestionKey(row.value));
    return !deletedAt || row.lastUsedAt > deletedAt;
  });
  const meta: Record<string, NameSuggestionMeta> = {};
  for (const row of rows) {
    const normalized = normalizeSuggestionMeta(row.meta);
    if (normalized) meta[suggestionKey(row.value)] = normalized;
  }
  const values = rows.map((row) => row.value);
  // Сырьё — после своей памяти справочник продуктов (2026-12-11):
  // наименование ищется по мере набора, без «Редактировать списки» в каждом
  // журнале. Только сырьё и полуфабрикаты: готовая продукция — в подсказках
  // блюд (scope "dish"), в приёмке сырья её быть не должно.
  if (scope === "product") {
    const directory = await db.product.findMany({
      where: { organizationId, isActive: true, kind: { not: "finished" } },
      orderBy: [{ kind: "asc" }, { name: "asc" }],
      take: PRODUCT_DIRECTORY_LIMIT,
      select: { name: true },
    });
    appendSuggestionValues(values, directory.map((product) => product.name), NAME_SUGGESTION_LIMIT + PRODUCT_DIRECTORY_LIMIT);
  }
  // Блюда — сразу после своей памяти — «Готовая продукция» своего справочника:
  // блюда меню из кассы (iiko, Poster) и заведённые руками (спека
  // pos-menu-poster-2026-11-21, Р2). Дальше пул и мастер, как было.
  if (scope === "dish") {
    const directory = await db.product.findMany({
      where: { organizationId, isActive: true, kind: "finished" },
      orderBy: { name: "asc" },
      take: NAME_SUGGESTION_LIMIT,
      select: { name: true },
    });
    appendSuggestionValues(values, directory.map((product) => product.name), NAME_SUGGESTION_LIMIT * 2);
  }
  // Блюда — ещё и из общего справочника по служебному коду (dish-pool.ts):
  // свои сверху, дальше блюда других организаций пула. Память температур
  // берём только свою — чужая кухня не должна подставлять свои градусы.
  if (scope === "dish") {
    const poolIds = (await resolveDishSuggestionOrgIds(organizationId)).filter((id) => id !== organizationId);
    if (poolIds.length > 0) {
      const pooled = await db.nameSuggestion.findMany({
        where: { organizationId: { in: poolIds }, scope },
        orderBy: [{ lastUsedAt: "desc" }, { useCount: "desc" }],
        take: NAME_SUGGESTION_LIMIT,
        select: { value: true },
      });
      const seen = new Set(values.map(suggestionKey));
      for (const row of pooled) {
        if (values.length >= NAME_SUGGESTION_LIMIT * 2) break;
        const key = suggestionKey(row.value);
        if (seen.has(key)) continue;
        seen.add(key);
        values.push(row.value);
      }
    }
  }
  // Меню (dish) и сырьё (product) мастер-кабинета справочников пула — после
  // своих и пуловых. Пул сырья не общий: из пула берём только список
  // мастера. Нет мастера в пуле — список прежний. У блюд меню мастера ещё
  // выход и время изготовления — в meta, под своими значениями пищеблока.
  if (scope === "dish" || scope === "product") {
    const shared = await listPoolSharedItems(organizationId, scope).catch(() => []);
    if (shared.length > 0) {
      const seen = new Set(values.map(suggestionKey));
      for (const item of shared) {
        const key = suggestionKey(item.name);
        if (scope === "dish") {
          const merged = mergeMasterMenuMeta(meta[key], item);
          if (merged) meta[key] = merged;
        }
        if (seen.has(key)) continue;
        seen.add(key);
        values.push(item.name);
      }
    }
  }
  return { values, meta };
}

/**
 * Запомнить значения: upsert, поднять наверх, слить meta (пустое не
 * затирает сохранённое). `usedAt` — для миграции по датам строк.
 */
export async function rememberNames(params: {
  organizationId: string;
  scope: NameSuggestionScope;
  values: readonly unknown[];
  meta?: Record<string, unknown>;
  usedAt?: Date;
}): Promise<number> {
  const now = params.usedAt ?? new Date();
  const values = Array.from(
    new Set(params.values.map(normalizeSuggestionValue).filter((v): v is string => v !== null))
  ).slice(0, 50);
  if (values.length === 0) return 0;
  await Promise.all(
    values.map(async (value) => {
      const incoming = normalizeSuggestionMeta(params.meta?.[value]);
      const where = { organizationId_scope_value: { organizationId: params.organizationId, scope: params.scope, value } };
      const existing = await db.nameSuggestion.findUnique({ where, select: { meta: true, lastUsedAt: true } });
      const merged = { ...(normalizeSuggestionMeta(existing?.meta) ?? {}), ...(incoming ?? {}) };
      const metaValue = Object.keys(merged).length > 0 ? merged : undefined;
      if (existing) {
        await db.nameSuggestion.update({
          where,
          data: {
            lastUsedAt: existing.lastUsedAt > now ? existing.lastUsedAt : now,
            useCount: { increment: 1 },
            // Имя снова вписали в журнал — достаём из корзины справочника.
            deletedAt: null,
            purgedAt: null,
            ...(metaValue ? { meta: metaValue } : {}),
          },
        });
      } else {
        await db.nameSuggestion.create({
          data: {
            organizationId: params.organizationId,
            scope: params.scope,
            value,
            lastUsedAt: now,
            ...(metaValue ? { meta: metaValue } : {}),
          },
        });
      }
    })
  );
  return values.length;
}

/* ─── Поставщики и производители (2026-12-11) ─────────────────────────── */

/** Маркер разового переноса из журналов: строка памяти служебной области. */
const BACKFILL_SCOPE = "system";
const PARTNER_BACKFILL_MARKER = "backfill:partners-v1";

/**
 * Один раз на организацию: все производители и поставщики из уже
 * заполненных журналов, справочника продуктов и партий — в память
 * (`manufacturer`, `supplier`). Дальше списки живут в памяти: новые значения
 * приходят при сохранении строк, удалённые лежат в корзине и из старых
 * журналов не возвращаются. Повторный и параллельный вызов безопасен:
 * `skipDuplicates` по уникальному (организация, область, значение).
 */
export async function ensurePartnerNamesBackfilled(organizationId: string): Promise<void> {
  const markerWhere = {
    organizationId_scope_value: { organizationId, scope: BACKFILL_SCOPE, value: PARTNER_BACKFILL_MARKER },
  };
  const marker = await db.nameSuggestion.findUnique({ where: markerWhere, select: { id: true } });
  if (marker) return;

  const [documents, products, batches] = await Promise.all([
    db.journalDocument.findMany({
      where: { organizationId, template: { code: { in: [...PARTNER_JOURNAL_CODES] } } },
      orderBy: { dateFrom: "desc" },
      select: { config: true, dateTo: true, updatedAt: true },
    }),
    db.product.findMany({
      where: { organizationId, isActive: true, supplier: { not: null } },
      select: { supplier: true, updatedAt: true },
    }),
    db.batch.findMany({
      where: { organizationId, supplier: { not: null } },
      select: { supplier: true, receivedAt: true },
    }),
  ]);

  const now = new Date();
  type Aggregate = { scope: PartnerSuggestionScope; value: string; useCount: number; lastUsedAt: Date };
  const aggregates = new Map<string, Aggregate>();
  const add = (scope: PartnerSuggestionScope, raw: unknown, usedAt: Date) => {
    const value = normalizeSuggestionValue(raw);
    if (!value) return;
    const at = usedAt.getTime() > now.getTime() ? now : usedAt;
    // Ключ — точное значение: уникальный индекс БД различает регистр.
    const key = `${scope}\u0000${value}`;
    const current = aggregates.get(key);
    if (!current) {
      aggregates.set(key, { scope, value, useCount: 1, lastUsedAt: at });
      return;
    }
    current.useCount += 1;
    if (at > current.lastUsedAt) current.lastUsedAt = at;
  };
  for (const document of documents) {
    const usedAt = document.updatedAt < document.dateTo ? document.updatedAt : document.dateTo;
    const names = collectPartnerNamesFromConfig(document.config);
    for (const value of names.manufacturer) add("manufacturer", value, usedAt);
    for (const value of names.supplier) add("supplier", value, usedAt);
  }
  for (const product of products) add("supplier", product.supplier, product.updatedAt);
  for (const batch of batches) add("supplier", batch.supplier, batch.receivedAt);

  const data = [...aggregates.values()].map((item) => ({
    organizationId,
    scope: item.scope,
    value: item.value,
    useCount: item.useCount,
    lastUsedAt: item.lastUsedAt,
  }));
  for (let index = 0; index < data.length; index += 1000) {
    await db.nameSuggestion.createMany({ data: data.slice(index, index + 1000), skipDuplicates: true });
  }
  await db.nameSuggestion.createMany({
    data: [{ organizationId, scope: BACKFILL_SCOPE, value: PARTNER_BACKFILL_MARKER, useCount: 0 }],
    skipDuplicates: true,
  });
}

/**
 * Поставщики или производители для подсказок: своя память (после разового
 * переноса из журналов; последние сверху, без корзины), затем поставщики
 * справочника продуктов и партий, заведённые после переноса, и списки
 * мастер-кабинета пула. Имена из корзины и окончательно удалённые не
 * подсказываются ни из какого источника.
 */
async function listPartnerSuggestions(
  organizationId: string,
  scope: PartnerSuggestionScope
): Promise<NameSuggestionList> {
  await ensurePartnerNamesBackfilled(organizationId).catch((error) => {
    console.error("[name-suggestions] partner backfill failed", error);
  });
  const [rows, removed] = await Promise.all([
    db.nameSuggestion.findMany({
      where: { organizationId, scope, deletedAt: null },
      orderBy: [{ lastUsedAt: "desc" }, { useCount: "desc" }],
      take: PARTNER_LIMIT,
      select: { value: true },
    }),
    db.nameSuggestion.findMany({
      where: { organizationId, scope, deletedAt: { not: null } },
      select: { value: true },
    }),
  ]);
  const blocked = new Set(removed.map((row) => suggestionKey(row.value)));
  const values = rows.map((row) => row.value);
  const extra: string[] = [];
  if (scope === "supplier") {
    const [products, batches] = await Promise.all([
      db.product.findMany({
        where: { organizationId, isActive: true, supplier: { not: null } },
        select: { supplier: true },
        distinct: ["supplier"],
        take: PARTNER_LIMIT,
      }),
      db.batch.findMany({
        where: { organizationId, supplier: { not: null } },
        select: { supplier: true },
        distinct: ["supplier"],
        take: PARTNER_LIMIT,
      }),
    ]);
    extra.push(...products.map((row) => row.supplier ?? ""), ...batches.map((row) => row.supplier ?? ""));
  }
  const shared = await listPoolSharedItems(organizationId, "product").catch(() => []);
  extra.push(...shared.map((item) => (scope === "supplier" ? item.supplier : item.manufacturer) ?? ""));
  const allowed = extra.filter((value) => !blocked.has(suggestionKey(value)));
  appendSuggestionValues(values, allowed, PARTNER_LIMIT * 2);
  return { values, meta: {} };
}
