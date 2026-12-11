import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { canSeeDocumentPoint } from "@/lib/document-point-access";
import { hasJournalAccess } from "@/lib/journal-acl";
import { TRACEABILITY_RECEIPT_JOURNAL_CODES } from "@/lib/traceability-receipts";
import { loadTraceabilityReceipts } from "@/lib/traceability-receipts.server";

/**
 * GET /api/traceability/receipts?documentId= — что поступило на точку
 * документа прослеживаемости: строки журналов приёмки и партии склада.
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

  // Строки приёмки — только из журналов, которые человеку можно читать.
  const journalCodes: string[] = [];
  for (const code of TRACEABILITY_RECEIPT_JOURNAL_CODES) {
    if (await hasJournalAccess(actor, code)) journalCodes.push(code);
  }

  const receipts = await loadTraceabilityReceipts({
    organizationId,
    pointId: document.buildingId,
    journalCodes,
  });
  return NextResponse.json({ receipts });
}
