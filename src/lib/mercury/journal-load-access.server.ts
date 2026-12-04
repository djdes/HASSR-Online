import type { Session } from "next-auth";
import { NextResponse } from "next/server";

import { isAcceptanceDocumentTemplate } from "@/lib/acceptance-document";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { checkPlanFeature, limitResponse } from "@/lib/billing.server";
import { db } from "@/lib/db";
import { aclActorFromSession, canWriteJournal } from "@/lib/journal-acl";
import { orgLockedResponse } from "@/lib/org-trial.server";
import { isControlGroupMember } from "@/lib/permission-presets";
import { hasFullWorkspaceAccess } from "@/lib/role-access";

/**
 * Кто может загружать ВСД в журнал приёмки (спека
 * mercury-journal-load-2026-12-04, вариант 2): любой, кто пишет в этот
 * журнал. Гасить — только руководству; это решает маршрут по `isManagement`.
 *
 * Точку документа маршрут проверяет сам (`canSeeDocumentPoint` — соглашение
 * всех маршрутов `journal-documents/[id]`, его стережёт
 * document-point-access.test.ts; так же устроен `ukep-access.server.ts`):
 *   1. `findJournalMercuryDocument` — журнал приёмки своей организации, иначе 404;
 *   2. `canSeeDocumentPoint(session, found.document.buildingId)` в маршруте — иначе 404;
 *   3. `journalMercuryAccess` — организация не закрыта, право записи (иначе 403), тариф (402).
 */
export type JournalMercuryDocument = {
  organizationId: string;
  document: { id: string; buildingId: string | null; status: string; templateCode: string; config: unknown };
};

export type JournalMercuryAccess = JournalMercuryDocument & {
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

/** Ответ «нет такого журнала»: и для чужой организации, и для чужой точки. */
export function journalNotFound(): NextResponse {
  return NextResponse.json({ error: "Журнал не найден", code: "not_found" }, { status: 404 });
}

/** Шаг 1: журнал приёмки активной организации; `null` — 404. Точку не смотрит. */
export async function findJournalMercuryDocument(
  session: Session,
  documentId: string,
): Promise<JournalMercuryDocument | null> {
  const organizationId = getActiveOrgId(session);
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
  if (!doc || doc.organizationId !== organizationId || !isAcceptanceDocumentTemplate(templateCode)) {
    return null;
  }
  return {
    organizationId,
    document: { id: doc.id, buildingId: doc.buildingId, status: doc.status, templateCode, config: doc.config },
  };
}

/** Шаг 3, после проверки точки в маршруте: право записи, тариф и подключение Меркурия. */
export async function journalMercuryAccess(
  session: Session,
  found: JournalMercuryDocument,
  source: string,
): Promise<{ ok: true; access: JournalMercuryAccess } | { ok: false; response: NextResponse }> {
  // Организация закрыта после своих 14 дней — журналы в ней не ведутся.
  const locked = await orgLockedResponse(found.organizationId);
  if (locked) return { ok: false, response: locked };
  // Контроль-группа проверяет, а не заполняет (`journal-acl.ts`).
  if (isControlGroupMember(session.user)) return refuse(403, "Нет права записи в этот журнал", "forbidden");
  if (!(await canWriteJournal(aclActorFromSession(session), found.document.templateCode))) {
    return refuse(403, "Нет права записи в этот журнал", "forbidden");
  }
  // «Меркурий» — возможность «Премиума».
  const feature = await checkPlanFeature(found.organizationId, "mercury", source);
  if (!feature.ok) return { ok: false, response: limitResponse(feature) };

  const integration = await db.mercuryIntegration.findUnique({
    where: { organizationId: found.organizationId },
    select: { id: true, enabled: true, autoProcessMode: true, lastSyncAt: true, lastSyncError: true },
  });
  return {
    ok: true,
    access: { ...found, isManagement: hasFullWorkspaceAccess(session.user), integration },
  };
}

/** Гасить может руководство, и только если режим гашения не «Только читать». */
export function canWithdrawFromJournal(access: JournalMercuryAccess): boolean {
  return access.isManagement && Boolean(access.integration?.enabled) && access.integration?.autoProcessMode !== "off";
}
