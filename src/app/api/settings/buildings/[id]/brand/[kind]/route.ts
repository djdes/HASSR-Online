import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { canAdministerOrganization } from "@/lib/role-access";
import { COMPANY_ONLY_API_ERROR, isPointScoped } from "@/lib/point-scope";
import { recordAuditLog } from "@/lib/audit-log";
import { LOGO_MAX_BYTES } from "@/lib/partners/validation";
import { prepareOrgLogo } from "@/lib/org-logo-file";
import { removePointBrandFile, setPointBrandFile, type PointBrandFileKind } from "@/lib/point-brand.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Own logo (`/brand/logo`) or square QR icon (`/brand/icon`) of an object (2026-12-13).
 *   POST multipart/form-data: file=<png|jpg|svg> → { logoUrl } | { qrIconUrl } — saved at once.
 *   DELETE — remove the file: the object shows the organization's again.
 * Checks — as the organization's logo (500 KB, SVG cleaned). Rights — the «Администратор» tier (`canAdministerOrganization`), not a point manager.
 */

type Ctx = { params: Promise<{ id: string; kind: string }> };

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
  const { id, kind: rawKind } = await ctx.params;
  const kind: PointBrandFileKind | null = rawKind === "logo" || rawKind === "icon" ? rawKind : null;
  if (!kind) return { response: NextResponse.json({ error: "Не найдено" }, { status: 404 }) } as const;
  const organizationId = getActiveOrgId(auth.session);
  const building = await db.building.findFirst({ where: { id, organizationId }, select: { id: true, kind: true } });
  if (!building) return { response: NextResponse.json({ error: "Не найдено" }, { status: 404 }) } as const;
  if (building.kind === "office") {
    return { response: NextResponse.json({ error: "У офиса — стиль организации" }, { status: 400 }) } as const;
  }
  return { session: auth.session, organizationId, buildingId: building.id, kind } as const;
}

export async function POST(request: Request, ctx: Ctx) {
  const access = await authorize(ctx);
  if ("response" in access) return access.response;
  const isIcon = access.kind === "icon";
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof Blob) || file.size === 0) {
    return NextResponse.json({ error: "Файл не передан" }, { status: 400 });
  }
  if (file.size > LOGO_MAX_BYTES) {
    return NextResponse.json({ error: isIcon ? "Значок больше 500 КБ" : "Логотип больше 500 КБ" }, { status: 413 });
  }
  const prepared = prepareOrgLogo(new Uint8Array(await file.arrayBuffer()), file.type);
  if (!prepared.ok) return NextResponse.json({ error: prepared.error }, { status: 415 });

  const url = await setPointBrandFile(access.organizationId, access.buildingId, access.kind, prepared);
  await recordAuditLog({
    request,
    session: access.session,
    organizationId: access.organizationId,
    action: isIcon ? "building.brand.icon.upload" : "building.brand.logo.upload",
    entity: "Building",
    entityId: access.buildingId,
    details: { mime: prepared.mime, sizeBytes: prepared.bytes.byteLength },
  });
  return NextResponse.json(isIcon ? { qrIconUrl: url } : { logoUrl: url });
}

export async function DELETE(request: Request, ctx: Ctx) {
  const access = await authorize(ctx);
  if ("response" in access) return access.response;
  await removePointBrandFile(access.buildingId, access.kind);
  await recordAuditLog({
    request,
    session: access.session,
    organizationId: access.organizationId,
    action: access.kind === "icon" ? "building.brand.icon.remove" : "building.brand.logo.remove",
    entity: "Building",
    entityId: access.buildingId,
  });
  return NextResponse.json({ ok: true });
}
