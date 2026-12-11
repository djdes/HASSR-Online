import { NextResponse } from "next/server";

import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { idsOfKind, parseDirectoryTrashRequest } from "@/lib/directory-trash";
import {
  emptyDirectoryTrash,
  purgeNames,
  purgeProducts,
  restoreNames,
  restoreProducts,
  trashNames,
  trashProducts,
  type DirectoryTrashResult,
} from "@/lib/directory-trash.server";
import { isManagementRole } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/directory/trash — корзина справочника (2026-12-11).
 *
 *   { action: "trash" | "restore" | "purge", items: [{ kind: "product" | "name", id }] }
 *   { action: "empty" }                     — очистить корзину
 *   → { changed, skipped }                  — skipped: названия, которые не вернулись (уже есть такой продукт)
 *
 * Только руководство (как правка справочника продуктов) или ROOT, всё —
 * в активной организации. Через 30 дней корзина чистится сама.
 */
export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const { session } = auth;
  if (!isManagementRole(session.user.role) && !session.user.isRoot) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const parsed = parseDirectoryTrashRequest(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const organizationId = getActiveOrgId(session);
  const products = idsOfKind(parsed.items, "product");
  const names = idsOfKind(parsed.items, "name");
  let results: DirectoryTrashResult[];
  try {
    switch (parsed.action) {
      case "trash":
        results = await Promise.all([trashProducts(organizationId, products), trashNames(organizationId, names)]);
        break;
      case "restore":
        results = await Promise.all([restoreProducts(organizationId, products), restoreNames(organizationId, names)]);
        break;
      case "purge":
        results = await Promise.all([
          products.length > 0 ? purgeProducts(organizationId, products) : { changed: 0, skipped: [] },
          names.length > 0 ? purgeNames(organizationId, names) : { changed: 0, skipped: [] },
        ]);
        break;
      case "empty":
        results = [await emptyDirectoryTrash(organizationId)];
        break;
    }
  } catch (error) {
    console.error("[directory-trash] action failed", error);
    return NextResponse.json({ error: "Не удалось выполнить действие" }, { status: 500 });
  }
  return NextResponse.json({
    changed: results.reduce((sum, item) => sum + item.changed, 0),
    skipped: results.flatMap((item) => item.skipped),
  });
}
