import { rejectJournalAutomation } from "@/lib/journal-controls.server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import {
  applyCleaningAutoFillToConfig,
  CLEANING_DOCUMENT_TEMPLATE_CODE,
  normalizeCleaningDocumentConfig,
} from "@/lib/cleaning-document";
import { toDateKey } from "@/lib/hygiene-document";
import { isManagementRole } from "@/lib/user-roles";
import { canSeeDocumentPoint } from "@/lib/document-point-access";
import { documentRowsPointId, pointRowsWhere } from "@/lib/document-point-rows";
import { orgLockedResponse } from "@/lib/org-trial.server";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  }

  if (!isManagementRole(session.user.role)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }

  // Организация закрыта после своих 14 дней — журналы в ней не ведутся (`org-trial.server.ts`).
  const locked = await orgLockedResponse(getActiveOrgId(session));
  if (locked) return locked;

  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { action?: string };

  const blocked = await rejectJournalAutomation(getActiveOrgId(session), "autoFill");
  if (blocked) return blocked;
  if (body.action !== "apply_auto_fill") {
    return NextResponse.json({ error: "Неверное действие" }, { status: 400 });
  }

  const document = await db.journalDocument.findUnique({
    where: { id },
    include: { template: true },
  });

  if (
    !document ||
    document.organizationId !== getActiveOrgId(session) ||
    !(await canSeeDocumentPoint(session, document.buildingId))
  ) {
    return NextResponse.json({ error: "Документ не найден" }, { status: 404 });
  }

  // Автозаполнение документа точки — только её люди и цеха (2026-11-01):
  // иначе пустые ответственные заполнялись людьми других точек, а при
  // следующем открытии страницы их снова убирала синхронизация строк.
  const rows = pointRowsWhere(await documentRowsPointId(document.organizationId, document.buildingId));
  const [users, areas] = await Promise.all([
    db.user.findMany({
      where: {
        organizationId: getActiveOrgId(session),
        isActive: true,
        ...rows.staff,
      },
      // Контролёр по умолчанию пропускает «смотрящих» (2026-12-18).
      select: { id: true, name: true, role: true, positionTitle: true, isRoot: true, permissionPreset: true },
      orderBy: [{ role: "asc" }, { name: "asc" }],
    }),
    db.area.findMany({
      where: {
        organizationId: getActiveOrgId(session),
        ...rows.area,
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);

  if (document.template.code !== CLEANING_DOCUMENT_TEMPLATE_CODE) {
    return NextResponse.json({ error: "Неверный тип документа" }, { status: 400 });
  }

  if (document.status === "closed") {
    return NextResponse.json({ error: "Документ закрыт" }, { status: 400 });
  }

  const config = normalizeCleaningDocumentConfig(document.config, { users, areas });
  const nextConfig = applyCleaningAutoFillToConfig({
    config,
    dateFrom: toDateKey(document.dateFrom),
    dateTo: toDateKey(document.dateTo),
  });

  await db.journalDocument.update({
    where: { id: document.id },
    data: {
      config: nextConfig,
      autoFill: nextConfig.autoFill.enabled,
    },
  });

  return NextResponse.json({ success: true });
}
