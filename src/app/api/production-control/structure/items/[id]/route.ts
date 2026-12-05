import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit-log";
import { requirePpkAccess } from "@/lib/ppk/access.server";
import { ppkWhere, type PpkScope } from "@/lib/ppk/scope";
import {
  PPK_CUSTOM_TEXT_BLOCK,
  customItemFolder,
  customItemTextInputSchema,
  customItemTextSingleton,
} from "@/lib/ppk/custom-items";
import {
  PPK_LAYOUT_BLOCK,
  customLayoutItems,
  dropLayoutItem,
  isDefaultPpkLayout,
  isPpkCustomItemId,
  normalizePpkLayout,
} from "@/lib/ppk/structure-layout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * Свой пункт структуры ППК (spec `ppk-custom-items-2026-12-04`): текст пункта и
 * «Удалить навсегда». Только для своего пункта структуры этой области;
 * стандартный или неизвестный пункт — 404.
 */

type Params = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ error: "Пункт не найден" }, { status: 404 });
const layoutWhere = (scope: PpkScope) => ({ ...ppkWhere(scope), block: PPK_LAYOUT_BLOCK });

/** Свой пункт структуры области и сама структура; нет такого — null. */
async function customItemOfArea(scope: PpkScope, id: string) {
  if (!isPpkCustomItemId(id)) return null;
  const row = await db.ppkRecord.findFirst({ where: layoutWhere(scope), select: { data: true } });
  const layout = normalizePpkLayout(row?.data ?? null);
  const item = customLayoutItems(layout).find((entry) => entry.id === id);
  return item ? { id, item, layout } : null;
}

/** PUT { text } — сохранить текст своего пункта. */
export async function PUT(request: Request, ctx: Params) {
  const auth = await requirePpkAccess();
  if (!auth.ok) return auth.response;
  const found = await customItemOfArea(auth.scope, (await ctx.params).id);
  if (!found) return notFound();
  const parsed = customItemTextInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json({ error: issue?.code === "too_big" ? issue.message : "Проверьте текст пункта" }, { status: 400 });
  }
  const { text } = parsed.data;
  const singleton = customItemTextSingleton(found.id, auth.scope.buildingId);
  const data = { item: found.id, text } as Prisma.InputJsonValue;
  const upsert = () =>
    db.ppkRecord.upsert({
      where: { organizationId_singleton: { organizationId: auth.scope.organizationId, singleton } },
      create: {
        organizationId: auth.scope.organizationId,
        buildingId: auth.scope.buildingId,
        block: PPK_CUSTOM_TEXT_BLOCK,
        data,
        singleton,
        createdById: auth.session.user.id ?? null,
      },
      update: { data },
      select: { updatedAt: true },
    });
  let saved: { updatedAt: Date };
  try {
    saved = await upsert();
  } catch (error) {
    // P2002: параллельный запрос создал запись между чтением и вставкой — теперь это правка.
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") saved = await upsert();
    else throw error;
  }
  await recordAuditLog({
    request,
    session: auth.session,
    organizationId: auth.organizationId,
    action: "production-control.custom-item-text",
    entity: "PpkRecord",
    entityId: found.id,
    details: { buildingId: auth.scope.buildingId, length: text.length },
  });
  return NextResponse.json({ text, savedAt: saved.updatedAt.toISOString() }, { headers: NO_STORE });
}

/** DELETE — удалить свой пункт навсегда: из структуры, его текст и файлы. */
export async function DELETE(request: Request, ctx: Params) {
  const auth = await requirePpkAccess();
  if (!auth.ok) return auth.response;
  const found = await customItemOfArea(auth.scope, (await ctx.params).id);
  if (!found) return notFound();
  const layout = dropLayoutItem(found.layout, found.id);
  const [, , files] = await db.$transaction([
    // Запись структуры есть (в ней этот пункт); без своих пунктов и правок — стандартная, записи нет.
    isDefaultPpkLayout(layout)
      ? db.ppkRecord.deleteMany({ where: layoutWhere(auth.scope) })
      : db.ppkRecord.updateMany({ where: layoutWhere(auth.scope), data: { data: layout as unknown as Prisma.InputJsonValue } }),
    db.ppkRecord.deleteMany({
      where: { ...ppkWhere(auth.scope), block: PPK_CUSTOM_TEXT_BLOCK, singleton: customItemTextSingleton(found.id, auth.scope.buildingId) },
    }),
    db.knowledgeDocument.deleteMany({ where: { ...ppkWhere(auth.scope), folder: customItemFolder(found.id) } }),
  ]);
  await recordAuditLog({
    request,
    session: auth.session,
    organizationId: auth.organizationId,
    action: "production-control.custom-item-delete",
    entity: "PpkRecord",
    entityId: found.id,
    details: { buildingId: auth.scope.buildingId, title: found.item.title, files: files.count },
  });
  return NextResponse.json({ layout }, { headers: NO_STORE });
}
