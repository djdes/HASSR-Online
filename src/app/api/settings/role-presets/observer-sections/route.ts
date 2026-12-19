import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { getServerSession } from "@/lib/server-session";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { canAdministerOrganization } from "@/lib/role-access";
import { recordAuditLog } from "@/lib/audit-log";
import {
  OBSERVER_DEFAULT_SECTIONS,
  observerSectionsInput,
  parseObserverSections,
  resolveObserverSections,
} from "@/lib/observer-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Разделы сайта роли «Наблюдатель» (2026-12-16) — для всех наблюдателей
 * организации, кроме тех, кому в окне доступа выбраны свои.
 *   GET → { sections, custom }
 *   PUT { sections: string[] } — хотя бы один раздел; { sections: null } — по умолчанию.
 * Менять может «Администратор» (`canAdministerOrganization`, этап 3).
 */
const bodySchema = z.object({ sections: z.array(z.string().max(40)).max(40).nullable() });

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  if (!canAdministerOrganization(session.user)) {
    return NextResponse.json({ error: "Разделы наблюдателя меняет администратор" }, { status: 403 });
  }
  const org = await db.organization.findUnique({
    where: { id: getActiveOrgId(session) },
    select: { observerSections: true },
  });
  return NextResponse.json({
    sections: resolveObserverSections(null, org?.observerSections),
    custom: parseObserverSections(org?.observerSections) !== null,
    defaults: OBSERVER_DEFAULT_SECTIONS,
  });
}

export async function PUT(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  if (!canAdministerOrganization(session.user)) {
    return NextResponse.json({ error: "Разделы наблюдателя меняет администратор" }, { status: 403 });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Невалидный запрос" }, { status: 400 });
  const sections = parsed.data.sections === null ? null : observerSectionsInput(parsed.data.sections);
  if (parsed.data.sections !== null && !sections) {
    return NextResponse.json(
      { error: "Выберите хотя бы один раздел", code: "observer_sections_required" },
      { status: 400 },
    );
  }
  const organizationId = getActiveOrgId(session);
  await db.organization.update({
    where: { id: organizationId },
    data: { observerSections: sections ? (sections as Prisma.InputJsonValue) : Prisma.DbNull },
  });
  await recordAuditLog({
    request,
    session,
    organizationId,
    action: "settings.observer_sections",
    entity: "Organization",
    entityId: organizationId,
    details: { sections },
  });
  return NextResponse.json({
    ok: true,
    sections: resolveObserverSections(null, sections),
    custom: sections !== null,
  });
}
