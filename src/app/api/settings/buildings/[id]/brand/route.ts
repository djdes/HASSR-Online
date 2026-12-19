import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { canAdministerOrganization } from "@/lib/role-access";
import { COMPANY_ONLY_API_ERROR, isPointScoped } from "@/lib/point-scope";
import { recordAuditLog } from "@/lib/audit-log";
import { normalizeWebsite } from "@/lib/print-brand";
import { EMPTY_POINT_BRAND, parsePointBrandPatch, readPointBrand } from "@/lib/point-brand";
import { POINT_BRAND_SELECT, resetPointBrands, updatePointBrand } from "@/lib/point-brand.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Own brand style of an object (2026-12-13).
 *   PATCH { brandColor?, brandColor2?, brandColor3?, website?, logoUrl?, qrBrandFrame?, qrCenterLogo?, brandCabinet? }
 *         — a key that is absent stays; null or "" — back to the organization's value → { brand }.
 *   DELETE — «Сделать как у всех»: every own field and file goes → { brand }.
 * Logo and QR icon files — `./[kind]`. Rights — as «Фирменный стиль»: `canAdministerOrganization`, not a point manager.
 */

type Ctx = { params: Promise<{ id: string }> };

const ERROR_TEXT = {
  invalidBrandColor: "Цвет в формате #RRGGBB",
  invalidWebsite: "Укажите сайт вида example.ru",
  invalidLogoUrl: "URL логотипа должен начинаться с http:// или https://",
  noFields: "Нет полей для обновления",
} as const;

async function authorize(ctx: Ctx) {
  const auth = await requireApiAuth();
  if (!auth.ok) return { response: auth.response } as const;
  if (!canAdministerOrganization(auth.session.user)) {
    return { response: NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 }) } as const;
  }
  // As «Фирменный стиль» of the organization: company-wide, not a point manager's —
  // even for his own object (the proxy does not cover /api/settings/buildings/*).
  if (isPointScoped(auth.session.user)) {
    return { response: NextResponse.json({ error: COMPANY_ONLY_API_ERROR }, { status: 403 }) } as const;
  }
  const organizationId = getActiveOrgId(auth.session);
  const { id } = await ctx.params;
  const building = await db.building.findFirst({
    where: { id, organizationId },
    select: { id: true, kind: true, ...POINT_BRAND_SELECT },
  });
  if (!building) return { response: NextResponse.json({ error: "Не найдено" }, { status: 404 }) } as const;
  // The office is not an object: it always shows the organization's style.
  if (building.kind === "office") {
    return { response: NextResponse.json({ error: "У офиса — стиль организации" }, { status: 400 }) } as const;
  }
  return { session: auth.session, organizationId, building } as const;
}

export async function PATCH(request: Request, ctx: Ctx) {
  const access = await authorize(ctx);
  if ("response" in access) return access.response;
  const current = readPointBrand(access.building);
  const parsed = parsePointBrandPatch(await request.json().catch(() => null), {
    normalizeWebsite,
    ownFiles: { logoUrl: current.logoUrl, qrIconUrl: current.qrIconUrl },
  });
  if (!parsed.ok) {
    return NextResponse.json(
      { error: parsed.errors.map((key) => ERROR_TEXT[key]).join("; "), errors: parsed.errors },
      { status: 400 },
    );
  }
  const brand = await updatePointBrand(access.building.id, parsed.data);
  await recordAuditLog({
    request,
    session: access.session,
    organizationId: access.organizationId,
    action: "building.brand.update",
    entity: "Building",
    entityId: access.building.id,
    details: { fields: Object.keys(parsed.data) },
  });
  return NextResponse.json({ brand });
}

export async function DELETE(request: Request, ctx: Ctx) {
  const access = await authorize(ctx);
  if ("response" in access) return access.response;
  await resetPointBrands(access.organizationId, [access.building.id]);
  await recordAuditLog({
    request,
    session: access.session,
    organizationId: access.organizationId,
    action: "building.brand.reset",
    entity: "Building",
    entityId: access.building.id,
  });
  return NextResponse.json({ brand: { ...EMPTY_POINT_BRAND } });
}
