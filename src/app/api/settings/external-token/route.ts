import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { COMPANY_ONLY_API_ERROR, isPointScoped } from "@/lib/point-scope";
import { canAdministerOrganization } from "@/lib/role-access";
import { isControlGroupMember, isObserverMember } from "@/lib/permission-presets";
import { CONTROL_GROUP_READ_ONLY_CODE, CONTROL_GROUP_READ_ONLY_ERROR } from "@/lib/control-group-guard";
import { OBSERVER_READ_ONLY_CODE, OBSERVER_READ_ONLY_ERROR } from "@/lib/observer-access";
import type { Session } from "next-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Ключ пишет в журналы любой точки и ведёт кадры всей организации
 * (аудит 2026-11-01): руководителю точки он не выдаётся (proxy закрывает
 * ему только изменения), партнёру в кабинете клиента — тоже, как ключи
 * REST v1 (`keyAdminGuard`): ключ пережил бы отключение консультанта.
 */
function tokenDenied(session: Session): NextResponse | null {
  // «Наблюдатель» в сессии — руководство, но ключ пишет в журналы и кадры
  // мимо всех проверок (ревью 2026-12-16).
  if (isObserverMember(session.user)) {
    return NextResponse.json({ error: OBSERVER_READ_ONLY_ERROR, code: OBSERVER_READ_ONLY_CODE }, { status: 403 });
  }
  // Контроль-группа проверяет, а не ведёт журналы — ключ ей не выдаётся и не
  // показывается, как личные ключи REST (`keyOwnerCanManage`; ревью 2026-12-17).
  if (isControlGroupMember(session.user)) {
    return NextResponse.json({ error: CONTROL_GROUP_READ_ONLY_ERROR, code: CONTROL_GROUP_READ_ONLY_CODE }, { status: 403 });
  }
  if (isPointScoped(session.user)) {
    return NextResponse.json({ error: COMPANY_ONLY_API_ERROR }, { status: 403 });
  }
  if (session.user.partnerAccess) {
    return NextResponse.json({ error: "Ключ внешнего API выдаёт сам руководитель организации" }, { status: 403 });
  }
  return null;
}

/**
 * Общий ключ организации — настройка «Администратора» (этап 3, 2026-12-19):
 * шеф его не читает и не меняет, как и переключатель ключей сотрудников.
 * Проверяется после `tokenDenied`, чтобы наблюдатель и контроль-группа
 * получали свои прежние ответы.
 */
function adminDenied(session: Session): NextResponse | null {
  if (canAdministerOrganization(session.user)) return null;
  return NextResponse.json({ error: "Ключ внешнего API выдаёт администратор организации" }, { status: 403 });
}

/**
 * Returns the current organisation's external API token (or null if
 * unset). «Администратор» only.
 */
export async function GET() {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const session = auth.session;
  const denied = tokenDenied(session) ?? adminDenied(session);
  if (denied) return denied;
  const org = await db.organization.findUnique({
    where: { id: getActiveOrgId(session) },
    select: { externalApiToken: true },
  });
  return NextResponse.json({ token: org?.externalApiToken ?? null });
}

/**
 * Rotates the organisation's external API token. Call POST to generate a
 * fresh 32-byte hex key; this invalidates any prior key. DELETE unsets it,
 * falling back to the shared EXTERNAL_API_TOKEN env for backwards-compat.
 */
export async function POST() {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const session = auth.session;
  const denied = tokenDenied(session) ?? adminDenied(session);
  if (denied) return denied;
  const token = crypto.randomBytes(32).toString("hex");
  await db.organization.update({
    where: { id: getActiveOrgId(session) },
    data: { externalApiToken: token },
  });
  return NextResponse.json({ token });
}

export async function DELETE() {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const session = auth.session;
  const denied = tokenDenied(session) ?? adminDenied(session);
  if (denied) return denied;
  await db.organization.update({
    where: { id: getActiveOrgId(session) },
    data: { externalApiToken: null },
  });
  return NextResponse.json({ token: null });
}
