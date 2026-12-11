/**
 * Корзина оборудования и помещений (2026-12-11) — client-safe часть:
 * разбор запроса и сроки. Серверная часть — `object-trash.server.ts`.
 * Сроки — те же 30 дней, что у корзины справочника.
 */
export { TRASH_RETENTION_DAYS, trashDaysLeft, trashPurgeCutoff } from "@/lib/directory-trash";

export const TRASHED_OBJECT_KINDS = ["equipment", "room"] as const;
export type TrashedObjectKind = (typeof TRASHED_OBJECT_KINDS)[number];

export const OBJECT_TRASH_ACTIONS = ["trash", "restore", "purge", "empty"] as const;
export type ObjectTrashAction = (typeof OBJECT_TRASH_ACTIONS)[number];

/** Не больше стольких объектов за один запрос. */
export const OBJECT_TRASH_MAX_ITEMS = 500;

export type ObjectTrashRequest =
  | { ok: true; action: ObjectTrashAction; kind: TrashedObjectKind | null; ids: string[] }
  | { ok: false; error: string };

export function isTrashedObjectKind(value: unknown): value is TrashedObjectKind {
  return typeof value === "string" && (TRASHED_OBJECT_KINDS as readonly string[]).includes(value);
}

/**
 * Тело `POST /api/object-trash`:
 * - `trash` — `kind` и id объектов (оборудования или помещений);
 * - `restore` / `purge` — id записей корзины;
 * - `empty` — `kind` (необязательно): очистить корзину целиком или одного вида.
 */
export function parseObjectTrashRequest(body: unknown): ObjectTrashRequest {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Пустой запрос" };
  const record = body as Record<string, unknown>;
  const action = record.action;
  if (typeof action !== "string" || !(OBJECT_TRASH_ACTIONS as readonly string[]).includes(action)) {
    return { ok: false, error: "Неизвестное действие" };
  }
  const kind = record.kind === undefined || record.kind === null ? null : record.kind;
  if (kind !== null && !isTrashedObjectKind(kind)) return { ok: false, error: "Неверный вид объекта" };
  if (action === "trash" && kind === null) return { ok: false, error: "Не указан вид объекта" };
  if (action === "empty") return { ok: true, action, kind, ids: [] };
  if (!Array.isArray(record.ids) || record.ids.length === 0) return { ok: false, error: "Ничего не выбрано" };
  if (record.ids.length > OBJECT_TRASH_MAX_ITEMS) return { ok: false, error: "Слишком много объектов за один раз" };
  const ids: string[] = [];
  for (const id of record.ids) {
    if (typeof id !== "string" || id.trim() === "" || id.length > 64) return { ok: false, error: "Неверный id" };
    if (!ids.includes(id)) ids.push(id);
  }
  return { ok: true, action: action as ObjectTrashAction, kind, ids };
}

/** Почему объект не восстановился — ключ текста `settingsUi.objectTrash.errors.*`. */
export type ObjectRestoreError = "areaMissing" | "buildingMissing" | "nameTaken" | "idTaken" | "notFound";

export type TrashedObjectView = {
  id: string;
  kind: TrashedObjectKind;
  name: string;
  buildingId: string | null;
  deletedAt: string;
  daysLeft: number;
};
