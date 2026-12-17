import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { aclActorFromSession, canFinalizeJournal } from "@/lib/journal-acl";
import { canSeeDocumentPoint, JOURNAL_ENTRY_POINT_SELECT, journalEntryPointId } from "@/lib/document-point-access";
import { orgLockedResponse } from "@/lib/org-trial.server";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  }

  // Организация закрыта после своих 14 дней — журналы в ней не ведутся (`org-trial.server.ts`).
  const locked = await orgLockedResponse(getActiveOrgId(session));
  if (locked) return locked;

  const body = await request.json();
  const { status } = body;

  if (!["draft", "submitted", "approved"].includes(status)) {
    return NextResponse.json({ error: "Недопустимый статус" }, { status: 400 });
  }

  const entry = await db.journalEntry.findUnique({
    where: { id },
    include: { ...JOURNAL_ENTRY_POINT_SELECT, template: { select: { code: true } } },
  });

  if (
    !entry ||
    entry.organizationId !== getActiveOrgId(session) ||
    !(await canSeeDocumentPoint(session, journalEntryPointId(entry)))
  ) {
    return NextResponse.json({ error: "Запись не найдена" }, { status: 404 });
  }

  // Утверждает тот, кому можно закрывать этот журнал: руководство, ROOT
  // или сотрудник с правом «закрывать». Контроль-группа и наблюдатель только
  // смотрят. Та же проверка показывает кнопку на карточке записи (2026-12-17).
  if (!(await canFinalizeJournal(aclActorFromSession(session), entry.template.code))) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }

  const updated = await db.journalEntry.update({
    where: { id },
    data: { status },
  });

  return NextResponse.json(updated);
}
