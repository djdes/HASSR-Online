import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { canSeeDocumentPoint } from "@/lib/document-point-access";
import { hasJournalAccess } from "@/lib/journal-acl";
import { FINISHED_OUTPUT_TEMPLATE_CODE } from "@/lib/finished-outputs";
import { loadFinishedOutputs } from "@/lib/finished-outputs.server";

/**
 * GET /api/finished-outputs?documentId= — что выпущено на точке документа
 * по бракеражному журналу готовой продукции за 14 дней. Нужно полю
 * «Наименование ПФ» журнала прослеживаемости.
 */
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });

  const documentId = new URL(req.url).searchParams.get("documentId") ?? "";
  if (!documentId) return NextResponse.json({ error: "Не найдено" }, { status: 404 });

  const organizationId = getActiveOrgId(session);
  const document = await db.journalDocument.findFirst({
    where: { id: documentId, organizationId },
    select: { buildingId: true, template: { select: { code: true } } },
  });
  if (!document || !(await canSeeDocumentPoint(session, document.buildingId))) {
    return NextResponse.json({ error: "Не найдено" }, { status: 404 });
  }

  const actor = {
    id: session.user.id,
    role: session.user.role,
    isRoot: session.user.isRoot === true,
  };
  if (!(await hasJournalAccess(actor, document.template.code))) {
    return NextResponse.json({ error: "Не найдено" }, { status: 404 });
  }
  // Бракераж готовой продукции закрыт для человека — пустой список, не ошибка.
  if (!(await hasJournalAccess(actor, FINISHED_OUTPUT_TEMPLATE_CODE))) {
    return NextResponse.json({ outputs: [] });
  }

  const outputs = await loadFinishedOutputs({ organizationId, pointId: document.buildingId });
  return NextResponse.json({ outputs });
}
