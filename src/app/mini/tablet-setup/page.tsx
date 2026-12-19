import { redirect } from "next/navigation";

import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { listPersonBuildings, loadBuildingContext } from "@/lib/active-building";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { isOfficeBuilding } from "@/lib/building-scope";
import { sanitizeMiniAppRedirectPath } from "@/lib/journal-obligation-links";
import { listAccessibleOrganizations } from "@/lib/organization-access";
import { isPointScoped } from "@/lib/point-scope";
import { canManageWorkspace } from "@/lib/role-access";
import { getServerSession } from "@/lib/server-session";

import { TabletSetup } from "./tablet-setup";

export const dynamic = "force-dynamic";

/**
 * Шаги после входа по почте или телефону в приложении (владелец,
 * 2026-12-15): организация — если их две и больше (одна — сразу в неё),
 * затем объекты — если их несколько: все разом или галочками. Руководителю
 * в конце — «Сделать этот планшет общим для кухни?» с выбранными объектами
 * (планшет скачает их журналы для работы без интернета), иначе — кабинет на
 * выбранном объекте. С `auto=1` (вход с планшета, 2026-12-17) вопроса нет:
 * руководитель выбрал объекты — планшет привязывается сам.
 */
export default async function TabletSetupPage({
  searchParams,
}: {
  searchParams: Promise<{ then?: string; org?: string; auto?: string }>;
}) {
  const { then: rawThen, org, auto } = await searchParams;
  const then = (rawThen && sanitizeMiniAppRedirectPath(rawThen)) || "/mini";
  const session = await getServerSession(authOptions);
  if (!session) redirect("/mini/login");
  if (session.user.kioskDeviceId) redirect(then);

  const activeOrgId = getActiveOrgId(session);
  const organizations = (await listAccessibleOrganizations(session.user.id)).filter(
    (item) => !item.isDemo && item.kind !== "directory",
  );
  const chooseOrg = organizations.length > 1 && org !== activeOrgId;
  // Общий планшет заводит тот, кто управляет работой: наблюдатель и
  // контрольная группа только смотрят (этап 3, AC17).
  const canMakeTablet = canManageWorkspace(session.user);
  const [buildings, context] = chooseOrg
    ? [[], null]
    : await Promise.all([listPersonBuildings(session), loadBuildingContext(session)]);
  // Офис — не объект: в выборе только объекты.
  const objects = buildings.filter((building) => !isOfficeBuilding(building));
  // Выбирать нечего и планшет предлагать некому — сразу дальше.
  if (!chooseOrg && objects.length < 2 && !canMakeTablet) redirect(then);

  return (
    <DomainMessagesBoundary namespaces={["miniKiosk"]}>
      <TabletSetup
        then={then}
        activeOrgId={activeOrgId}
        organizations={chooseOrg ? organizations.map(({ id, name }) => ({ id, name })) : null}
        organizationName={organizations.find((item) => item.id === activeOrgId)?.name ?? ""}
        objects={objects.map(({ id, name, address }) => ({ id, name, address }))}
        canMakeTablet={canMakeTablet}
        autoBind={auto === "1"}
        pointScoped={isPointScoped(session.user)}
        pointsEnabled={context?.enabled === true}
        canViewOrganization={context?.canViewOrganization === true}
      />
    </DomainMessagesBoundary>
  );
}
