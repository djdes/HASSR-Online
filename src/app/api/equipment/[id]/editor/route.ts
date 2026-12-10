import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { objectPointResponse } from "@/lib/point-objects.server";
import { loadEquipmentEditor } from "@/lib/equipment-editor.server";

/**
 * Данные карточки оборудования для окна вне страницы «Оборудование»
 * (журнал холодильников открывает ту же карточку, 2026-12-10). Права — как
 * у `PUT /api/equipment/[id]`: руководство, своя организация, свои точки.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  }
  if (!hasFullWorkspaceAccess({ role: session.user.role, isRoot: session.user.isRoot === true })) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }

  const editor = await loadEquipmentEditor(session, id);
  if (!editor) {
    return NextResponse.json({ error: "Оборудование не найдено" }, { status: 404 });
  }
  const outOfScope = objectPointResponse(session.user, editor.equipmentBuildingId);
  if (outOfScope) return outOfScope;

  return NextResponse.json({ editor });
}
