import { NextRequest, NextResponse } from "next/server";

import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { canEditObjectAt } from "@/lib/point-objects";
import { isTrashedObjectKind, parseObjectTrashRequest } from "@/lib/object-trash";
import {
  listObjectTrash,
  purgeTrashedObjects,
  restoreTrashedObjects,
  trashEquipment,
  trashRooms,
} from "@/lib/object-trash.server";
import { db } from "@/lib/db";

/**
 * Корзина оборудования и помещений (spec acceptance-fields-and-object-trash-2026-12-11).
 * GET ?kind=equipment|room — содержимое; POST { action, kind?, ids? } —
 * trash (id объектов) / restore / purge (id записей корзины) / empty.
 * Только руководитель; руководитель точки — только объекты своих точек.
 */
export async function GET(req: NextRequest) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  if (!hasFullWorkspaceAccess(auth.session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const kindParam = new URL(req.url).searchParams.get("kind");
  const kind = isTrashedObjectKind(kindParam) ? kindParam : null;
  const user = auth.session.user;
  const items = await listObjectTrash({
    organizationId: getActiveOrgId(auth.session),
    kind,
    canSee: (buildingId) => canEditObjectAt(user, buildingId),
  });
  return NextResponse.json({ items });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const user = auth.session.user;
  if (!hasFullWorkspaceAccess(user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const parsed = parseObjectTrashRequest(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const organizationId = getActiveOrgId(auth.session);
  const canSee = (buildingId: string | null) => canEditObjectAt(user, buildingId);
  const actorId = user.id ?? null;

  if (parsed.action === "trash") {
    if (parsed.kind === "equipment") {
      const allowed = (
        await db.equipment.findMany({
          where: { id: { in: parsed.ids }, area: { organizationId } },
          select: { id: true, area: { select: { buildingId: true } } },
        })
      ).filter((item) => canSee(item.area.buildingId));
      const trashed = await trashEquipment({ organizationId, equipmentIds: allowed.map((item) => item.id), actorId });
      return NextResponse.json({ trashed: trashed.length, skipped: parsed.ids.length - trashed.length });
    }
    const allowed = (
      await db.room.findMany({
        where: { id: { in: parsed.ids }, building: { organizationId } },
        select: { id: true, buildingId: true },
      })
    ).filter((item) => canSee(item.buildingId));
    const trashed = await trashRooms({ organizationId, roomIds: allowed.map((item) => item.id), actorId });
    return NextResponse.json({ trashed: trashed.length, skipped: parsed.ids.length - trashed.length });
  }

  if (parsed.action === "restore") {
    const results = await restoreTrashedObjects({ organizationId, ids: parsed.ids, canRestore: canSee });
    return NextResponse.json({ results });
  }

  // purge / empty — только записи, которые человек видит.
  const visible = await listObjectTrash({ organizationId, kind: parsed.kind, canSee });
  const ids =
    parsed.action === "empty"
      ? visible.map((item) => item.id)
      : visible.filter((item) => parsed.ids.includes(item.id)).map((item) => item.id);
  const purged = ids.length > 0 ? await purgeTrashedObjects({ organizationId, ids }) : 0;
  return NextResponse.json({ purged });
}
