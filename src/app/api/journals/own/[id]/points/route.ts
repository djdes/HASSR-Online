import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit-log";
import { listOrganizationBuildings, listPersonBuildings, loadBuildingContext } from "@/lib/active-building";
import { BUILDING_OUT_OF_SCOPE_ERROR, buildingInScope } from "@/lib/point-scope";
import { OWN_JOURNAL_KIND, OWN_JOURNAL_NEEDS_POINT, planOwnJournalPoint, storedOwnJournalSheet } from "@/lib/own-journals";
import { OWN_JOURNAL_NOT_FOUND, loadOwnJournal, loadOwnJournalInOrganization, requireOwnJournalAccess } from "@/lib/own-journals.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const schema = z.object({ buildingId: z.string().min(1).max(100), enabled: z.boolean() }).strict();

/**
 * POST /api/journals/own/[id]/points — добавить журнал точке или убрать с неё
 * («Журналы объектов»). Работает, когда журналы организации делятся по точкам.
 * Убрать журнал с последней точки нельзя — для этого есть архив.
 */
export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireOwnJournalAccess("manage", { source: "own-journals:points" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Нужны buildingId и enabled" }, { status: 400 });
  const { buildingId, enabled } = parsed.data;

  const [context, personBuildings] = await Promise.all([loadBuildingContext(auth.session), listPersonBuildings(auth.session)]);
  if (!context.enabled) return NextResponse.json({ error: "Журналы не делятся по точкам" }, { status: 400 });
  if (!personBuildings.some((building) => building.id === buildingId)) return NextResponse.json({ error: "Выберите точку" }, { status: 400 });
  if (!buildingInScope(auth.session.user, buildingId)) return NextResponse.json({ error: BUILDING_OUT_OF_SCOPE_ERROR }, { status: 403 });

  // Журнал, которого на точке человека ещё нет, ему не виден — при добавлении ищем по организации.
  const journal = enabled
    ? await loadOwnJournalInOrganization(auth.organizationId, id)
    : await loadOwnJournal(auth.session, auth.organizationId, id);
  if (!journal) return NextResponse.json({ error: OWN_JOURNAL_NOT_FOUND }, { status: 404 });

  const all = await listOrganizationBuildings(auth.organizationId);
  const next = planOwnJournalPoint(journal.sheet, all.map((building) => building.id), buildingId, enabled);
  if (!next) return NextResponse.json({ error: OWN_JOURNAL_NEEDS_POINT }, { status: 400 });
  await db.checklistTemplate.updateMany({
    where: { id, organizationId: auth.organizationId, kind: OWN_JOURNAL_KIND, archived: false },
    data: { sheet: storedOwnJournalSheet({ ...journal.sheet, buildingIds: next }), version: { increment: 1 } },
  });
  await recordAuditLog({
    request,
    session: auth.session,
    organizationId: auth.organizationId,
    action: enabled ? "own_journal.point_add" : "own_journal.point_remove",
    entity: "ChecklistTemplate",
    entityId: id,
    details: { buildingId },
  });
  return NextResponse.json({ ok: true, buildingIds: next });
}
