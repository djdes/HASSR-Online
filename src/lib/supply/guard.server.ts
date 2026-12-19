import { NextResponse } from "next/server";

import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { canAdministerOrganization, hasFullWorkspaceAccess } from "@/lib/role-access";

/**
 * Входящие накладные и подключения ЭДО — для руководства, как приёмка из
 * «Меркурия» (`/api/mercury/documents/[id]/process`).
 */
export async function guardSupply() {
  const session = await requireAuth();
  if (!hasFullWorkspaceAccess(session.user)) {
    return { session, organizationId: "", denied: NextResponse.json({ error: "Доступно руководителям" }, { status: 403 }) };
  }
  return { session, organizationId: getActiveOrgId(session), denied: null };
}

/**
 * Настройки подключений (этап 3, AC16): ключи iiko / Poster / ЭДО, склады и
 * точки, кадровая выгрузка из iiko и 1С:ЗУП — только «Администратор». Кадровая
 * выгрузка заводит и архивирует людей пачкой мимо правил по одному человеку,
 * поэтому шефу её не открываем. Накладные и импорт остаются на `guardSupply`.
 */
export async function guardSupplySettings() {
  const session = await requireAuth();
  if (!canAdministerOrganization(session.user)) {
    return { session, organizationId: "", denied: NextResponse.json({ error: "Доступно руководителям" }, { status: 403 }) };
  }
  return { session, organizationId: getActiveOrgId(session), denied: null };
}
