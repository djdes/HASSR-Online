import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit-log";
import { requirePpkAccess } from "@/lib/ppk/access.server";
import { ppkSingletonKey, ppkWhere, type PpkScope } from "@/lib/ppk/scope";
import {
  PPK_CUSTOM_ITEM_MAX,
  PPK_CUSTOM_LIMIT_MESSAGE,
  PPK_LAYOUT_BLOCK,
  customLayoutItems,
  isDefaultPpkLayout,
  keepCustomItems,
  normalizePpkLayout,
  ppkLayoutInputError,
  ppkLayoutInputSchema,
  resetPpkLayout,
  type PpkLayout,
} from "@/lib/ppk/structure-layout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * Своя структура программы производственного контроля (spec
 * `ppk-structure-edit-2026-12-04`): порядок разделов и пунктов, свои названия,
 * удалённые пункты, свои пункты (spec `ppk-custom-items-2026-12-04`). Одна
 * запись `structure-layout` на область ППК (точка или организация);
 * стандартная структура — записи нет.
 */

const layoutWhere = (scope: PpkScope) => ({ ...ppkWhere(scope), block: PPK_LAYOUT_BLOCK });

async function storedLayout(scope: PpkScope): Promise<PpkLayout> {
  const row = await db.ppkRecord.findFirst({ where: layoutWhere(scope), select: { data: true } });
  return normalizePpkLayout(row?.data ?? null);
}

/** GET — структура области (стандартная, если своей нет). */
export async function GET() {
  const auth = await requirePpkAccess();
  if (!auth.ok) return auth.response;
  return NextResponse.json({ layout: await storedLayout(auth.scope) }, { headers: NO_STORE });
}

async function writeLayout(scope: PpkScope, layout: PpkLayout, userId: string | null): Promise<void> {
  const singleton = ppkSingletonKey(PPK_LAYOUT_BLOCK, scope.buildingId);
  const data = layout as unknown as Prisma.InputJsonValue;
  const upsert = () =>
    db.ppkRecord.upsert({
      where: { organizationId_singleton: { organizationId: scope.organizationId, singleton } },
      create: {
        organizationId: scope.organizationId,
        buildingId: scope.buildingId,
        block: PPK_LAYOUT_BLOCK,
        data,
        singleton,
        createdById: userId,
      },
      update: { data },
      select: { id: true },
    });
  try {
    await upsert();
  } catch (error) {
    // P2002: параллельный запрос создал запись между чтением и вставкой — теперь это правка.
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") await upsert();
    else throw error;
  }
}

/**
 * PUT { layout } — сохранить структуру; стандартная — запись удаляется. Свой
 * пункт, которого нет в новой структуре, остаётся (удаляет его только
 * `DELETE /structure/items/<id>`).
 */
export async function PUT(request: Request) {
  const auth = await requirePpkAccess();
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  const parsed = ppkLayoutInputSchema.safeParse(body && typeof body === "object" ? (body as { layout?: unknown }).layout : undefined);
  if (!parsed.success) {
    return NextResponse.json({ error: ppkLayoutInputError(parsed.error) }, { status: 400 });
  }
  const next = normalizePpkLayout(parsed.data);
  const stored = await storedLayout(auth.scope);
  // Сохранённый свой пункт не вытесняется молча (правка из другой вкладки):
  // своих пунктов правки и сохранённых вместе — не больше предела.
  const customIds = new Set([...customLayoutItems(next), ...customLayoutItems(stored)].map((item) => item.id));
  if (customIds.size > PPK_CUSTOM_ITEM_MAX) {
    return NextResponse.json({ error: PPK_CUSTOM_LIMIT_MESSAGE }, { status: 400 });
  }
  const layout = keepCustomItems(next, stored);
  const standard = isDefaultPpkLayout(layout);
  if (standard) await db.ppkRecord.deleteMany({ where: layoutWhere(auth.scope) });
  else await writeLayout(auth.scope, layout, auth.session.user.id ?? null);

  await recordAuditLog({
    request,
    session: auth.session,
    organizationId: auth.organizationId,
    action: "production-control.structure-update",
    entity: "PpkRecord",
    entityId: PPK_LAYOUT_BLOCK,
    details: {
      buildingId: auth.scope.buildingId,
      standard,
      hidden: layout.items.filter((item) => item.hidden).map((item) => item.id),
      renamed:
        layout.items.filter((item) => item.title && !item.custom).length + layout.sections.filter((section) => section.title).length,
      custom: customLayoutItems(layout).length,
    },
  });
  return NextResponse.json({ layout }, { headers: NO_STORE });
}

/**
 * DELETE — вернуть стандартную структуру. Свои пункты не удаляются, а уходят в
 * «Удалённые пункты» с текстом и файлами; без своих пунктов запись удаляется.
 */
export async function DELETE(request: Request) {
  const auth = await requirePpkAccess();
  if (!auth.ok) return auth.response;
  const layout = resetPpkLayout(await storedLayout(auth.scope));
  const custom = customLayoutItems(layout).length;
  if (custom === 0) await db.ppkRecord.deleteMany({ where: layoutWhere(auth.scope) });
  else await writeLayout(auth.scope, layout, auth.session.user.id ?? null);
  await recordAuditLog({
    request,
    session: auth.session,
    organizationId: auth.organizationId,
    action: "production-control.structure-reset",
    entity: "PpkRecord",
    entityId: PPK_LAYOUT_BLOCK,
    details: { buildingId: auth.scope.buildingId, custom },
  });
  return NextResponse.json({ layout }, { headers: NO_STORE });
}
