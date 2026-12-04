import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit-log";
import { requirePpkAccess } from "@/lib/ppk/access.server";
import { ppkSingletonKey, ppkWhere, type PpkScope } from "@/lib/ppk/scope";
import {
  PPK_LAYOUT_BLOCK,
  defaultPpkLayout,
  isDefaultPpkLayout,
  normalizePpkLayout,
  ppkLayoutInputError,
  ppkLayoutInputSchema,
  type PpkLayout,
} from "@/lib/ppk/structure-layout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * Своя структура программы производственного контроля (spec
 * `ppk-structure-edit-2026-12-04`): порядок разделов и пунктов, свои названия,
 * удалённые пункты. Одна запись `structure-layout` на область ППК (точка или
 * организация); стандартная структура — записи нет.
 */

const layoutWhere = (scope: PpkScope) => ({ ...ppkWhere(scope), block: PPK_LAYOUT_BLOCK });

/** GET — структура области (стандартная, если своей нет). */
export async function GET() {
  const auth = await requirePpkAccess();
  if (!auth.ok) return auth.response;
  const row = await db.ppkRecord.findFirst({ where: layoutWhere(auth.scope), select: { data: true } });
  return NextResponse.json({ layout: normalizePpkLayout(row?.data ?? null) }, { headers: NO_STORE });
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

/** PUT { layout } — сохранить структуру; стандартная — запись удаляется. */
export async function PUT(request: Request) {
  const auth = await requirePpkAccess();
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  const parsed = ppkLayoutInputSchema.safeParse(body && typeof body === "object" ? (body as { layout?: unknown }).layout : undefined);
  if (!parsed.success) {
    return NextResponse.json({ error: ppkLayoutInputError(parsed.error) }, { status: 400 });
  }
  const layout = normalizePpkLayout(parsed.data);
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
      renamed: layout.items.filter((item) => item.title).length + layout.sections.filter((section) => section.title).length,
    },
  });
  return NextResponse.json({ layout }, { headers: NO_STORE });
}

/** DELETE — вернуть стандартную структуру. */
export async function DELETE(request: Request) {
  const auth = await requirePpkAccess();
  if (!auth.ok) return auth.response;
  await db.ppkRecord.deleteMany({ where: layoutWhere(auth.scope) });
  await recordAuditLog({
    request,
    session: auth.session,
    organizationId: auth.organizationId,
    action: "production-control.structure-reset",
    entity: "PpkRecord",
    entityId: PPK_LAYOUT_BLOCK,
    details: { buildingId: auth.scope.buildingId },
  });
  return NextResponse.json({ layout: defaultPpkLayout() }, { headers: NO_STORE });
}
