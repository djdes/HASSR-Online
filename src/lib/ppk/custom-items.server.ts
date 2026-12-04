import { db } from "@/lib/db";
import { PPK_CUSTOM_TEXT_BLOCK, customItemTextSingleton, parseCustomItemText } from "./custom-items";
import { ppkWhere, type PpkScope } from "./scope";
import type { PpkCustomItemId } from "./structure-layout";

/** Текст своего пункта области и когда сохранён; не сохраняли — null. */
export async function loadCustomItemText(scope: PpkScope, id: PpkCustomItemId): Promise<{ text: string; savedAt: string } | null> {
  const row = await db.ppkRecord.findFirst({
    where: { ...ppkWhere(scope), block: PPK_CUSTOM_TEXT_BLOCK, singleton: customItemTextSingleton(id, scope.buildingId) },
    select: { data: true, updatedAt: true },
  });
  const parsed = row ? parseCustomItemText(row.data) : null;
  return parsed && parsed.item === id && row ? { text: parsed.text, savedAt: row.updatedAt.toISOString() } : null;
}
