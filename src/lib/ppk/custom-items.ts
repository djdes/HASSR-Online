/**
 * Свои пункты структуры ППК (spec `ppk-custom-items-2026-12-04`): где лежат их
 * текст и файлы. Текст — одиночная запись `PpkRecord` блока `custom-item-text`
 * на область (`data = { item, text }`), файлы — папка `item:<id>`
 * (`KnowledgeDocument.folder`). Схема БД прежняя; новая точка получает их общим
 * копированием ППК. Модуль без БД и Next — проверяют unit-тесты.
 */
import { z } from "zod";
import { ppkSingletonKey } from "./scope";
import { isPpkCustomItemId, type PpkCustomItemId } from "./structure-layout";

/** Блок записи текста своего пункта (вне `PPK_RECORD_BLOCKS`: пишет только API пункта). */
export const PPK_CUSTOM_TEXT_BLOCK = "custom-item-text";
/** Текст своего пункта — не длиннее (знаков). */
export const PPK_CUSTOM_TEXT_MAX = 30000;

/** `PpkRecord.singleton` текста своего пункта в области. */
export function customItemTextSingleton(id: PpkCustomItemId, buildingId: string | null): string {
  return ppkSingletonKey(`${PPK_CUSTOM_TEXT_BLOCK}:${id}`, buildingId);
}

/** Папка файлов своего пункта. */
export type PpkCustomItemFolder = `item:${PpkCustomItemId}`;

export function customItemFolder(id: PpkCustomItemId): PpkCustomItemFolder {
  return `item:${id}`;
}

/** Id своего пункта по папке `item:<id>`; другая папка — null. */
export function customItemIdOfFolder(folder: unknown): PpkCustomItemId | null {
  if (typeof folder !== "string" || !folder.startsWith("item:")) return null;
  const id = folder.slice("item:".length);
  return isPpkCustomItemId(id) ? id : null;
}

/** Тело PUT `/api/production-control/structure/items/<id>`. */
export const customItemTextInputSchema = z.object({
  text: z.string().trim().max(PPK_CUSTOM_TEXT_MAX, `Текст пункта — не длиннее ${PPK_CUSTOM_TEXT_MAX} знаков`),
});

/** Данные записи текста своего пункта; битая запись — null. */
export function parseCustomItemText(data: unknown): { item: PpkCustomItemId; text: string } | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const { item, text } = data as Record<string, unknown>;
  if (!isPpkCustomItemId(item) || typeof text !== "string") return null;
  return { item, text: text.slice(0, PPK_CUSTOM_TEXT_MAX) };
}
