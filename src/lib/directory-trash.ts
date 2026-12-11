/**
 * Корзина справочника (2026-12-11) — client-safe часть: сроки и разбор
 * запроса. Серверная часть (Prisma) — `directory-trash.server.ts`.
 *
 * В корзину попадают продукты справочника и наименования поставщиков и
 * производителей (память `NameSuggestion`). Через `TRASH_RETENTION_DAYS`
 * дней позиция удаляется насовсем: продукт — строкой из БД, наименование —
 * отметкой `purgedAt` (см. комментарий в schema.prisma).
 */

export const TRASH_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Позиции, удалённые раньше этого момента, пора удалить насовсем. */
export function trashPurgeCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - TRASH_RETENTION_DAYS * DAY_MS);
}

/** Сколько полных дней (округление вверх, не меньше 0) позиция ещё пролежит в корзине. */
export function trashDaysLeft(deletedAt: Date | string, now: Date = new Date()): number {
  const deleted = typeof deletedAt === "string" ? new Date(deletedAt) : deletedAt;
  const expiresAt = deleted.getTime() + TRASH_RETENTION_DAYS * DAY_MS;
  return Math.max(0, Math.ceil((expiresAt - now.getTime()) / DAY_MS));
}

export const DIRECTORY_TRASH_ACTIONS = ["trash", "restore", "purge", "empty"] as const;
export type DirectoryTrashAction = (typeof DIRECTORY_TRASH_ACTIONS)[number];

export const DIRECTORY_ITEM_KINDS = ["product", "name"] as const;
export type DirectoryItemKind = (typeof DIRECTORY_ITEM_KINDS)[number];

export type DirectoryItemRef = { kind: DirectoryItemKind; id: string };

/** Не больше стольких позиций за один запрос — справочник у клиента бывает на тысячи строк. */
export const DIRECTORY_TRASH_MAX_ITEMS = 5000;

export type DirectoryTrashRequest =
  | { ok: true; action: DirectoryTrashAction; items: DirectoryItemRef[] }
  | { ok: false; error: string };

/** Разбор тела `POST /api/directory/trash`: действие и список позиций без повторов. */
export function parseDirectoryTrashRequest(body: unknown): DirectoryTrashRequest {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Пустой запрос" };
  const record = body as Record<string, unknown>;
  const action = record.action;
  if (typeof action !== "string" || !(DIRECTORY_TRASH_ACTIONS as readonly string[]).includes(action)) {
    return { ok: false, error: "Неизвестное действие" };
  }
  if (action === "empty") return { ok: true, action, items: [] };
  if (!Array.isArray(record.items) || record.items.length === 0) return { ok: false, error: "Не выбрано ни одной позиции" };
  if (record.items.length > DIRECTORY_TRASH_MAX_ITEMS) return { ok: false, error: "Слишком много позиций за один раз" };
  const seen = new Set<string>();
  const items: DirectoryItemRef[] = [];
  for (const raw of record.items) {
    if (!raw || typeof raw !== "object") return { ok: false, error: "Неверная позиция" };
    const { kind, id } = raw as Record<string, unknown>;
    if (typeof kind !== "string" || !(DIRECTORY_ITEM_KINDS as readonly string[]).includes(kind)) {
      return { ok: false, error: "Неверный вид позиции" };
    }
    if (typeof id !== "string" || id.trim() === "" || id.length > 64) return { ok: false, error: "Неверный id позиции" };
    const key = `${kind}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ kind: kind as DirectoryItemKind, id });
  }
  return { ok: true, action: action as DirectoryTrashAction, items };
}

/** id позиций одного вида. */
export function idsOfKind(items: readonly DirectoryItemRef[], kind: DirectoryItemKind): string[] {
  return items.filter((item) => item.kind === kind).map((item) => item.id);
}

/** Сколько дней без использования в журналах считается «давно» в фильтре справочника. */
export const DIRECTORY_STALE_DAYS = 90;

export type DirectoryUsageFilter = "all" | "used" | "stale";

/** Попадает ли позиция с датой последнего использования в фильтр. */
export function matchesUsageFilter(
  lastUsedAt: Date | string | null | undefined,
  filter: DirectoryUsageFilter,
  now: Date = new Date()
): boolean {
  if (filter === "all") return true;
  const last = lastUsedAt ? new Date(lastUsedAt).getTime() : null;
  const recent = last !== null && now.getTime() - last < DIRECTORY_STALE_DAYS * DAY_MS;
  return filter === "used" ? recent : !recent;
}
