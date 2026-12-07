import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { hasJournalAccess } from "@/lib/journal-acl";
import { hasCapability } from "@/lib/permission-presets";
import { listOrganizationBuildings, loadBuildingContext } from "@/lib/active-building";
import { CHECKLIST_CODE } from "@/lib/custom-checklists";
import { listOwnJournals, ownJournalPointChoices, ownJournalsUnlocked } from "@/lib/own-journals.server";
import { SectionPageHeader } from "@/components/layout/section-page-header";
import { PageGuide } from "@/components/ui/page-guide";
import { OwnJournalCreateButton } from "@/components/own-journals/own-journal-entry";
import { OwnJournalsList } from "@/components/own-journals/own-journals-list";

export const dynamic = "force-dynamic";

/**
 * «Свои журналы» (2026-12-07): журналы, которые организация собрала сама в
 * конструкторе. Видят все, у кого есть доступ к чек-листам; создаёт и меняет
 * тот, кто ведёт журналы (`journals.manage`). На бесплатном тарифе список
 * открыт, а создание ведёт в окно тарифа.
 */
export default async function OwnJournalsPage() {
  const session = await requireAuth();
  if (!(await hasJournalAccess(session.user, CHECKLIST_CODE))) forbidden();
  const organizationId = getActiveOrgId(session);
  const canManage = hasCapability(session.user, "journals.manage");
  const [t, journals, unlocked, points, context, organization] = await Promise.all([
    getTranslations("ownJournals.list"),
    listOwnJournals(session, organizationId),
    ownJournalsUnlocked(organizationId),
    ownJournalPointChoices(session),
    loadBuildingContext(session),
    db.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } }),
  ]);
  const buildings = context.enabled ? await listOrganizationBuildings(organizationId) : [];
  return (
    <div className="space-y-5" data-own-journals-page>
      <SectionPageHeader
        title={t("title")}
        description={t("lead")}
        actions={canManage && journals.length > 0 ? <OwnJournalCreateButton unlocked={unlocked} points={points} /> : undefined}
      />
      <PageGuide storageKey="own-journals" title={t("guide.title")} bullets={[t("guide.build"), t("guide.sheet"), t("guide.access")]} />
      <OwnJournalsList
        journals={journals}
        unlocked={unlocked}
        canManage={canManage}
        points={points}
        pointNames={Object.fromEntries(buildings.map((building) => [building.id, building.name]))}
        timeZone={organization?.timezone || "Europe/Moscow"}
      />
    </div>
  );
}
