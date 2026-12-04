import { NextResponse } from "next/server";

import { loadBuildingContext } from "@/lib/active-building";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { checkPlanFeature, limitResponse } from "@/lib/billing.server";
import { db } from "@/lib/db";
import {
  JournalLoadError,
  journalLoadErrorStatus,
  withdrawJournalVetDocument,
} from "@/lib/mercury/journal-load.server";
import { orgLockedResponse } from "@/lib/org-trial.server";
import { isControlGroupMember } from "@/lib/permission-presets";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { getServerSession } from "@/lib/server-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/mercury/documents/[id]/withdraw
 *
 * «Погасить в Меркурии» для ВСД, который уже внесён в журнал приёмки, но не
 * погашен: внёс сотрудник (гасит руководство) или прошлое гашение не прошло.
 * Решение, транспорт, упаковка, документы, температура и причина — из
 * строки журнала. Отвечает сразу; гашение доедет через очередь (П-15).
 */
export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  }
  if (!hasFullWorkspaceAccess(session.user) || isControlGroupMember(session.user)) {
    return NextResponse.json({ error: "Гашение ВСД доступно руководству", code: "forbidden" }, { status: 403 });
  }
  const organizationId = getActiveOrgId(session);
  const locked = await orgLockedResponse(organizationId);
  if (locked) return locked;
  const feature = await checkPlanFeature(organizationId, "mercury", "mercury.withdraw");
  if (!feature.ok) return limitResponse(feature);

  const { id } = await ctx.params;
  const vsd = await db.mercuryVetDocument.findFirst({
    where: { id, organizationId },
    select: { buildingId: true },
  });
  if (!vsd) {
    return NextResponse.json({ error: "ВСД не найден", code: "not_found" }, { status: 404 });
  }
  // ВСД чужой точки гасят там, где доступна его точка.
  const buildingContext = await loadBuildingContext(session);
  if (
    buildingContext.enabled &&
    vsd.buildingId &&
    !buildingContext.buildings.some((building) => building.id === vsd.buildingId)
  ) {
    return NextResponse.json({ error: "Это ВСД другой точки", code: "forbidden" }, { status: 403 });
  }

  const integration = await db.mercuryIntegration.findUnique({
    where: { organizationId },
    select: { enabled: true, autoProcessMode: true },
  });
  if (!integration?.enabled) {
    return NextResponse.json({ error: "Меркурий не подключён", code: "not_connected" }, { status: 409 });
  }
  if (integration.autoProcessMode === "off") {
    return NextResponse.json(
      { error: "Режим «Только читать»: гасите в кабинете Меркурия", code: "withdraw_off" },
      { status: 409 },
    );
  }

  try {
    await withdrawJournalVetDocument({
      organizationId,
      vetDocumentId: id,
      actor: { id: session.user.id, name: session.user.name ?? null },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof JournalLoadError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: journalLoadErrorStatus(error.code) });
    }
    throw error;
  }
}
