import type { Session } from "next-auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { loadBuildingContext } from "@/lib/active-building";
import { documentPointVisible, documentVisibleWhere } from "@/lib/document-point-access";
import { isControlGroupMember } from "@/lib/permission-presets";
import { hasFullWorkspaceAccess } from "@/lib/role-access";

/**
 * Кто работает с резервными копиями журналов: руководство, но не
 * контроль-группа (восстановление — это запись в журналы). Руководитель
 * точки видит и восстанавливает только документы своих точек — правило
 * шапки сайта (`loadBuildingContext`).
 */
export async function journalVersionsGuard(session: Session): Promise<
  | {
      ok: true;
      organizationId: string;
      actor: { id: string; name: string | null };
      canSee: (buildingId: string | null) => boolean;
      visibleWhere: ReturnType<typeof documentVisibleWhere>;
    }
  | { ok: false; status: 403; error: string }
> {
  if (!hasFullWorkspaceAccess(session.user) || isControlGroupMember(session.user)) {
    return { ok: false, status: 403, error: "Резервные копии доступны руководителю" };
  }
  const context = await loadBuildingContext(session);
  return {
    ok: true,
    organizationId: getActiveOrgId(session),
    actor: { id: session.user.id, name: session.user.name ?? session.user.email ?? null },
    canSee: (buildingId) => documentPointVisible(context, buildingId),
    visibleWhere: documentVisibleWhere(context),
  };
}
