import { db } from "@/lib/db";
import { resolveDishSuggestionOrgIds } from "@/lib/dish-pool";
import { listPoolSharedItems, type SharedItem } from "@/lib/master-directory";
import { ORG_DIRECTORY_KINDS, type OrgDirectoryKind } from "@/lib/org-directory";
import { listNameSuggestions } from "@/lib/name-suggestions-db";

/**
 * Чтение общего справочника организации. Серверная часть: только здесь
 * известно, из каких таблиц собирается каждый вид.
 *
 * Поставщики и изготовители отдельной таблицы не имеют — собираем их из
 * справочника продуктов и принятых партий. Блюда берём из памяти
 * наименований (`NameSuggestion`): это то, что люди уже вписывали руками.
 */

const LIMIT = 1000;

export async function loadOrgDirectory(
  organizationId: string,
  kind: OrgDirectoryKind
): Promise<string[]> {
  const own = await loadOwnOrgDirectory(organizationId, kind);
  // Списки мастер-кабинета справочников пула — после своих позиций
  // (src/lib/master-directory.ts). Нет мастера — справочник прежний.
  const shared = await loadMasterDirectory(organizationId, kind).catch(() => [] as string[]);
  return shared.length > 0 ? unique([...own, ...shared]) : own;
}

async function loadMasterDirectory(organizationId: string, kind: OrgDirectoryKind): Promise<string[]> {
  const items: SharedItem[] = await listPoolSharedItems(organizationId, kind === "dish" ? "dish" : "product");
  if (kind === "supplier") return items.map((item) => item.supplier ?? "");
  if (kind === "manufacturer") return items.map((item) => item.manufacturer ?? "");
  return items.map((item) => item.name);
}

async function loadOwnOrgDirectory(
  organizationId: string,
  kind: OrgDirectoryKind
): Promise<string[]> {
  if (kind === "product") {
    const rows = await db.product.findMany({
      where: { organizationId, isActive: true },
      select: { name: true },
      orderBy: { name: "asc" },
      take: LIMIT,
    });
    return unique(rows.map((row) => row.name));
  }

  // Поставщики и производители — общая память организации (2026-12-11):
  // всё, что хоть раз вписывали в любой журнал, плюс поставщики продуктов
  // и партий; без корзины справочника (name-suggestions-db.ts).
  if (kind === "supplier" || kind === "manufacturer") {
    const list = await listNameSuggestions(organizationId, kind);
    return unique(list.values);
  }

  // Блюда — с общим справочником по служебному коду (dish-pool.ts).
  const poolIds = await resolveDishSuggestionOrgIds(organizationId);
  const rows = await db.nameSuggestion.findMany({
    where: { organizationId: { in: poolIds }, scope: "dish" },
    select: { value: true },
    orderBy: [{ useCount: "desc" }, { lastUsedAt: "desc" }],
    take: LIMIT,
  });
  return unique(rows.map((row) => row.value));
}

/**
 * Вид каждой позиции справочника продуктов (raw / semi / finished) — чтобы
 * окно «Из справочника организации» разделяло сырьё и продукцию
 * (обращение клиента 2026-12-11). Сырьё мастер-кабинета — «raw».
 */
export async function loadOrgProductKinds(organizationId: string): Promise<Record<string, string>> {
  const rows = await db.product.findMany({
    where: { organizationId, isActive: true },
    select: { name: true, kind: true },
    take: LIMIT,
  });
  const kinds: Record<string, string> = {};
  for (const row of rows) {
    const name = row.name.replace(/\s+/g, " ").trim();
    if (name && !kinds[name]) kinds[name] = row.kind || "raw";
  }
  return kinds;
}

/** Все виды сразу — для страниц, которым нужен весь справочник. */
export async function loadOrgDirectoryAll(
  organizationId: string
): Promise<Record<OrgDirectoryKind, string[]>> {
  const entries = await Promise.all(
    ORG_DIRECTORY_KINDS.map(async (kind) => [kind, await loadOrgDirectory(organizationId, kind)] as const)
  );
  return Object.fromEntries(entries) as Record<OrgDirectoryKind, string[]>;
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const value = raw.replace(/\s+/g, " ").trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}
