import type { Session } from "next-auth";
import { getActiveOrgId, isImpersonating } from "@/lib/auth-helpers";
import { isReadOnlyMember } from "@/lib/permission-presets";
import { canAdministerOrganization } from "@/lib/role-access";
import { keyOwnerCanManage } from "./key-owner";

/**
 * Кто может выпускать и отзывать ключи: любой сотрудник организации сам,
 * для себя (2026-12-15) — ключ действует с его правами.
 *
 *   • `manager` — руководство, которое ведёт кабинет: выпускает свой ключ и
 *     при выключенных ключах сотрудников (то же правило, что MAX, бот и
 *     ключ API);
 *   • `admin` — «Администратор» (этап 3, 2026-12-19): видит и отзывает все
 *     ключи организации, включает ключи сотрудников, держит общий ключ
 *     организации. Шеф видит и отзывает только свои;
 *   • `readOnly` — наблюдатель и контроль-группа: выпуск ключа им отклонит
 *     прокси, поэтому формы они не видят.
 *
 * ROOT в режиме «войти как» и партнёр в кабинете клиента — нет: ключ
 * действует от имени владельца, и чужой ключ в организации клиента был
 * бы бэкдором.
 */
export function keyAdminGuard(
  session: Session
):
  | {
      ok: true;
      orgId: string;
      user: { id: string; name: string };
      manager: boolean;
      admin: boolean;
      readOnly: boolean;
    }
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
    admin: session.user.isRoot === true || canAdministerOrganization(session.user),
    readOnly: isReadOnlyMember(session.user),
  };
}
