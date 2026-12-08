import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { hasJournalAccess } from "@/lib/journal-acl";
import { hasCapability } from "@/lib/permission-presets";
import { listOrganizationBuildings, loadBuildingContext } from "@/lib/active-building";
import { CHECKLIST_CODE } from "@/lib/custom-checklists";
import { listArchivedOwnJournals, listOwnJournals, ownJournalPointChoices, ownJournalsUnlocked } from "@/lib/own-journals.server";
import { scheduleSummary } from "@/lib/own-journal-schedule";
import { ownJournalSchedules } from "@/lib/own-journal-schedule.server";
import { scheduleWords } from "@/lib/own-journal-schedule-words.server";
import { SectionPageHeader } from "@/components/layout/section-page-header";
import { PageGuide } from "@/components/ui/page-guide";
import { OwnJournalCreateButton } from "@/components/own-journals/own-journal-entry";
import { OwnJournalsArchive } from "@/components/own-journals/own-journals-archive";
import { OwnJournalsList } from "@/components/own-journals/own-journals-list";

export const dynamic = "force-dynamic";

/**
 * «Свои журналы» (2026-12-07): журналы, которые организация собрала сама в
 * конструкторе. Видят все, у кого есть доступ к чек-листам; создаёт и меняет
 * тот, кто ведёт журналы (`journals.manage`); он же видит архив и возвращает
 * журнал из него. На бесплатном тарифе список открыт, а создание ведёт в окно тарифа.
 */
export default async function OwnJournalsPage() {
  const session = await requireAuth();
  if (!(await hasJournalAccess(session.user, CHECKLIST_CODE))) forbidden();
  const organizationId = getActiveOrgId(session);
  const canManage = hasCapability(session.user, "journals.manage");
  const [t, journals, unlocked, points, context, organization, schedules, words, archived] = await Promise.all([
    getTranslations("ownJournals.list"),
    listOwnJournals(session, organizationId),
    ownJournalsUnlocked(organizationId),
    ownJournalPointChoices(session),
    loadBuildingContext(session),
    db.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } }),
    // Расписание — украшение карточки: его сбой список не ломает.
    ownJournalSchedules(session, organizationId, new Date()).catch(() => new Map<string, never>()),
    scheduleWords(),
    // Архив видит тот, кто может вернуть журнал.
    canManage ? listArchivedOwnJournals(session, organizationId) : [],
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
        journals={journals.map((journal) => {
          const schedule = schedules.get(journal.id);
          return {
            ...journal,
            // Периодичность: своя подпись журнала, без неё — расписание словами.
            frequency: journal.frequency || (schedule ? scheduleSummary(schedule.schedule, words) : ""),
            today: schedule?.today ?? null,
          };
        })}
        unlocked={unlocked}
        canManage={canManage}
        points={points}
        pointNames={Object.fromEntries(buildings.map((building) => [building.id, building.name]))}
        timeZone={organization?.timezone || "Europe/Moscow"}
      />
      {archived.length > 0 ? <OwnJournalsArchive journals={archived} unlocked={unlocked} /> : null}
    </div>
  );
}
