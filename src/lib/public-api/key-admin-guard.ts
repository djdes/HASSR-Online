import type { Session } from "next-auth";
import { getActiveOrgId, isImpersonating } from "@/lib/auth-helpers";
import { keyOwnerCanManage } from "./key-owner";

/**
 * Кто может выпускать и отзывать ключи: любой сотрудник организации сам,
 * для себя (2026-12-15) — ключ действует с его правами. Руководитель видит
 * и отзывает все ключи организации, сотрудник — только свои.
 *
 * ROOT в режиме «войти как» и партнёр в кабинете клиента — нет: ключ
 * действует от имени владельца, и чужой ключ в организации клиента был
 * бы бэкдором.
 */
export function keyAdminGuard(
  session: Session
):
  | { ok: true; orgId: string; user: { id: string; name: string }; manager: boolean }
  | { ok: false; status: 403; code: "impersonation" | "partner"; error: string } {
  if (isImpersonating(session)) {
    return { ok: false, status: 403, code: "impersonation", error: "Ключ выпускает сам руководитель организации" };
  }
  if (session.user.partnerAccess) {
    return { ok: false, status: 403, code: "partner", error: "Партнёр не выпускает ключи клиента" };
  }
  return {
    ok: true,
    orgId: getActiveOrgId(session),
    user: { id: session.user.id, name: session.user.name ?? "" },
    manager:
      session.user.isRoot === true ||
      keyOwnerCanManage({ role: session.user.role, permissionPreset: session.user.permissionPreset ?? null }),
  };
}
