import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { reconcileAssignmentsAfterEdit } from "@/lib/point-assignments.server";
import {
  BUILDING_OUT_OF_SCOPE_ERROR,
  STAFF_OUT_OF_SCOPE_ERROR,
  buildingInScope,
  isPointScoped,
  mergeScopedBuildingIds,
  staffInScope,
} from "@/lib/point-scope";
import { loadStaffScopeCheck } from "@/lib/point-scope.server";
import { STAFF_TARGET_ERRORS, decideStaffTargetAction } from "@/lib/staff-target-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BodySchema = z.object({
  userIds: z.array(z.string().min(1)).max(500),
});

/**
 * PUT /api/settings/buildings/[id]/staff { userIds }
 *
 * Точки (2026-09-05): «кто работает на этой точке» со стороны точки —
 * зеркало чипов «Точки» в карточке сотрудника. Отмеченным сотрудникам
 * точка добавляется в `User.buildingIds`, у снятых — убирается. Пустой
 * список у сотрудника по-прежнему значит «все точки», поэтому снятие
 * единственной точки возвращает человека на все точки — об этом
 * предупреждает интерфейс.
 *
 * Временная точка (замена) лежит в тех же `buildingIds`: сняли её здесь —
 * назначение завершается (без возврата, правка — новое «как надо»);
 * оставили — живёт до срока.
 */
export async function PUT(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  if (!hasFullWorkspaceAccess(auth.session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const orgId = getActiveOrgId(auth.session);
  const { id: buildingId } = await ctx.params;

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await request.json());
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0]?.message ?? "Bad input" }, { status: 400 });
    }
    throw err;
  }

  const building = await db.building.findFirst({
    where: { id: buildingId, organizationId: orgId },
    select: { id: true },
  });
  if (!building) {
    return NextResponse.json({ error: "Точка не найдена" }, { status: 404 });
  }
  // Руководитель точки (аудит точек, 2026-11-01): только своя точка и только
  // люди его точек — чужих сотрудников и офис сюда не перетянуть (замена на
  // точку — через «Взять на замену» с её правилами).
  const actor = auth.session.user;
  if (!buildingInScope(actor, building.id)) {
    return NextResponse.json({ error: BUILDING_OUT_OF_SCOPE_ERROR }, { status: 403 });
  }

  const users = await db.user.findMany({
    where: { organizationId: orgId, isActive: true, archivedAt: null, isRoot: false },
    select: { id: true, buildingIds: true, role: true, canManageSettings: true },
  });
  const wanted = new Set(body.userIds);
  if (isPointScoped(actor) && users.some((user) => wanted.has(user.id) && !staffInScope(actor, user.buildingIds))) {
    return NextResponse.json({ error: STAFF_OUT_OF_SCOPE_ERROR }, { status: 403 });
  }
  // Людей всей компании (офис, без точки, все точки) руководитель точки не
  // ставит на точку и не снимает с неё, даже если среди их мест есть его
  // точка (2026-11-01); кого форма не меняет — не проверяем.
  const inScope = await loadStaffScopeCheck(auth.session);
  if (users.some((user) => wanted.has(user.id) !== user.buildingIds.includes(building.id) && !inScope(user.buildingIds))) {
    return NextResponse.json({ error: STAFF_OUT_OF_SCOPE_ERROR }, { status: 403 });
  }
  // Точки руководителя меняет только руководитель — как в карточке
  // (ревью ролей 2026-12-17); кого форма не меняет — не проверяем.
  for (const user of users) {
    if (wanted.has(user.id) === user.buildingIds.includes(building.id)) continue;
    const refusal = decideStaffTargetAction(
      actor,
      { id: user.id, role: user.role, isRoot: false, canManageSettings: user.canManageSettings === true, isAccountOwner: false },
      "edit",
    );
    if (refusal) {
      return NextResponse.json({ error: STAFF_TARGET_ERRORS[refusal], code: `staff_target_${refusal}` }, { status: 403 });
    }
  }
  let changed = 0;
  for (const user of users) {
    const has = user.buildingIds.includes(building.id);
    const want = wanted.has(user.id);
    if (has === want) continue;
    const requested = want
      ? [...user.buildingIds, building.id]
      : user.buildingIds.filter((id) => id !== building.id);
    // Руководитель точки, сняв последнюю свою точку, не отпускает человека
    // «на все точки компании» — как в карточке сотрудника.
    const next = mergeScopedBuildingIds(actor, user.buildingIds, requested);
    if (next.length === user.buildingIds.length && next.every((id) => user.buildingIds.includes(id))) continue;
    await db.user.update({ where: { id: user.id }, data: { buildingIds: next } });
    if (!want) {
      await reconcileAssignmentsAfterEdit({
        organizationId: orgId,
        userId: user.id,
        nextBuildingIds: next,
        session: auth.session,
      });
    }
    changed += 1;
  }

  return NextResponse.json({ ok: true, changed });
}
