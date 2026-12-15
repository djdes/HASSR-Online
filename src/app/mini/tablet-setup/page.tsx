import { redirect } from "next/navigation";

import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { listOrganizationBuildings } from "@/lib/active-building";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { sanitizeMiniAppRedirectPath } from "@/lib/journal-obligation-links";
import { listAccessibleOrganizations } from "@/lib/organization-access";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { getServerSession } from "@/lib/server-session";

import { TabletSetup } from "./tablet-setup";

export const dynamic = "force-dynamic";

/**
 * Шаг после входа в приложении (2026-12-15, владелец): «сделать этот
 * планшет общим для кухни?». Предлагаем руководителю, когда в организации
 * ещё нет ни одного общего планшета; организаций несколько — сначала выбор,
 * с какой работает планшет. Иначе сразу дальше (`then`).
 */
export default async function TabletSetupPage({
  searchParams,
}: {
  searchParams: Promise<{ then?: string; org?: string }>;
}) {
  const { then: rawThen, org } = await searchParams;
  const then = (rawThen && sanitizeMiniAppRedirectPath(rawThen)) || "/mini";
  const session = await getServerSession(authOptions);
  if (!session) redirect("/mini/login");
  if (!hasFullWorkspaceAccess(session.user) || session.user.kioskDeviceId) redirect(then);

  const activeOrgId = getActiveOrgId(session);
  const organizations = (await listAccessibleOrganizations(session.user.id)).filter(
    (item) => !item.isDemo && item.kind !== "directory",
  );
  const chooseOrg = organizations.length > 1 && org !== activeOrgId;
  const tablets = await db.kioskDevice.count({ where: { organizationId: activeOrgId, revokedAt: null } });
  // Планшет у организации уже есть — предлагать нечего (выбор организации тоже не нужен).
  if (!chooseOrg && tablets > 0) redirect(then);
  const buildings = chooseOrg ? [] : await listOrganizationBuildings(activeOrgId);

  return (
    <DomainMessagesBoundary namespaces={["miniKiosk"]}>
      <TabletSetup
        then={then}
        activeOrgId={activeOrgId}
        organizations={chooseOrg ? organizations.map(({ id, name }) => ({ id, name })) : null}
        organizationName={organizations.find((item) => item.id === activeOrgId)?.name ?? ""}
        buildings={buildings.map(({ id, name }) => ({ id, name }))}
      />
    </DomainMessagesBoundary>
  );
}
