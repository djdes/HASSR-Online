import { forbidden } from "next/navigation";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { hasCapability } from "@/lib/permission-presets";
import { hasJournalAccess } from "@/lib/journal-acl";
import { CHECKLIST_CODE } from "@/lib/custom-checklists";
import { listOwnJournals, ownJournalPointChoices, ownJournalsUnlocked } from "@/lib/own-journals.server";
import { SectionSettingsPage } from "@/components/settings/section-settings-page";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { OwnJournalsStrip } from "@/components/own-journals/own-journals-strip";

export const dynamic = "force-dynamic";

export default async function JournalSettingsSectionPage() {
  const session = await requireAuth();
  if (!hasFullWorkspaceAccess(session.user)) forbidden();
  const organizationId = getActiveOrgId(session);
  // Свои журналы (конструктор) — над карточками настроек: вход и уже собранные.
  const own = (await hasJournalAccess(session.user, CHECKLIST_CODE))
    ? await Promise.all([listOwnJournals(session, organizationId), ownJournalsUnlocked(organizationId), ownJournalPointChoices(session)])
    : null;
  return (
    <SectionSettingsPage session={session} section="journals">
      {own ? (
        <DomainMessagesBoundary namespaces={["ownJournals"]}>
          <OwnJournalsStrip
            journals={own[0].map((journal) => ({ id: journal.id, title: journal.title }))}
            canManage={hasCapability(session.user, "journals.manage")}
            unlocked={own[1]}
            points={own[2]}
          />
        </DomainMessagesBoundary>
      ) : null}
    </SectionSettingsPage>
  );
}
