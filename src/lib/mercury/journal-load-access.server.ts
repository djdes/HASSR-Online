import type { Session } from "next-auth";
import { NextResponse } from "next/server";

import { isAcceptanceDocumentTemplate } from "@/lib/acceptance-document";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { checkPlanFeature, limitResponse } from "@/lib/billing.server";
import { db } from "@/lib/db";
import { canSeeDocumentPoint } from "@/lib/document-point-access";
import { aclActorFromSession, canWriteJournal } from "@/lib/journal-acl";
import { orgLockedResponse } from "@/lib/org-trial.server";
import { isControlGroupMember } from "@/lib/permission-presets";
import { hasFullWorkspaceAccess } from "@/lib/role-access";

/**
 * Кто может загружать ВСД в журнал приёмки (спека
 * mercury-journal-load-2026-12-04, вариант 2): любой, кто пишет в этот
 * журнал. Гасить — только руководству; это решает маршрут по `isManagement`.
 */
export type JournalMercuryAccess = {
  organizationId: string;
  document: { id: string; buildingId: string | null; status: string; templateCode: string; config: unknown };
  /** Руководство (не контроль-группа): может гасить ВСД. */
  isManagement: boolean;
  integration: {
    id: string;
    enabled: boolean;
    autoProcessMode: string;
    lastSyncAt: Date | null;
    lastSyncError: string | null;
  } | null;
};

function refuse(status: number, error: string, code: string) {
  return { ok: false as const, response: NextResponse.json({ error, code }, { status }) };
}

export async function journalMercuryAccess(
  session: Session | null,
  documentId: string,
  source: string,
): Promise<{ ok: true; access: JournalMercuryAccess } | { ok: false; response: NextResponse }> {
  if (!session?.user) return refuse(401, "Не авторизован", "unauthorized");
  const organizationId = getActiveOrgId(session);
  // Организация закрыта после своих 14 дней — журналы в ней не ведутся.
  const locked = await orgLockedResponse(organizationId);
  if (locked) return { ok: false, response: locked };

  const doc = await db.journalDocument.findUnique({
    where: { id: documentId },
    select: {
      id: true,
      organizationId: true,
      buildingId: true,
      status: true,
      config: true,
      template: { select: { code: true } },
    },
  });
  const templateCode = doc?.template?.code ?? "";
  if (
    !doc ||
    doc.organizationId !== organizationId ||
    !isAcceptanceDocumentTemplate(templateCode) ||
    !(await canSeeDocumentPoint(session, doc.buildingId))
  ) {
    return refuse(404, "Журнал не найден", "not_found");
  }
  // Контроль-группа проверяет, а не заполняет (`journal-acl.ts`).
  if (isControlGroupMember(session.user)) return refuse(403, "Нет права записи в этот журнал", "forbidden");
  if (!(await canWriteJournal(aclActorFromSession(session), templateCode))) {
    return refuse(403, "Нет права записи в этот журнал", "forbidden");
  }
  // «Меркурий» — возможность «Премиума».
  const feature = await checkPlanFeature(organizationId, "mercury", source);
  if (!feature.ok) return { ok: false, response: limitResponse(feature) };

  const integration = await db.mercuryIntegration.findUnique({
    where: { organizationId },
    select: { id: true, enabled: true, autoProcessMode: true, lastSyncAt: true, lastSyncError: true },
  });
  return {
    ok: true,
    access: {
      organizationId,
      document: { id: doc.id, buildingId: doc.buildingId, status: doc.status, templateCode, config: doc.config },
      isManagement: hasFullWorkspaceAccess(session.user),
      integration,
    },
  };
}

/** Гасить может руководство, и только если режим гашения не «Только читать». */
export function canWithdrawFromJournal(access: JournalMercuryAccess): boolean {
  return access.isManagement && Boolean(access.integration?.enabled) && access.integration?.autoProcessMode !== "off";
}
