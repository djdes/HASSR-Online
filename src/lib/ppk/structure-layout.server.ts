import { cache } from "react";
import { db } from "@/lib/db";
import type { PpkScope } from "./scope";
import {
  PPK_LAYOUT_BLOCK,
  normalizePpkLayout,
  resolvePpkStructure,
  type PpkLayout,
  type ResolvedPpkStructure,
} from "./structure-layout";

/**
 * Структура программы области (spec `ppk-structure-edit-2026-12-04`): своя —
 * из записи `structure-layout`, иначе стандартная. Один запрос на область за
 * запрос страницы: обзор, шапка окна и его содержимое читают одну запись.
 */
const loadLayout = cache(async (organizationId: string, buildingId: string | null): Promise<PpkLayout> => {
  const row = await db.ppkRecord.findFirst({
    where: { organizationId, buildingId, block: PPK_LAYOUT_BLOCK },
    select: { data: true },
  });
  return normalizePpkLayout(row?.data ?? null);
});

export function loadPpkLayout(scope: PpkScope): Promise<PpkLayout> {
  return loadLayout(scope.organizationId, scope.buildingId);
}

export async function loadPpkStructure(scope: PpkScope): Promise<ResolvedPpkStructure> {
  return resolvePpkStructure(await loadPpkLayout(scope));
}
