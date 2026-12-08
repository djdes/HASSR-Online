import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { hasCapability } from "@/lib/permission-presets";
import { checklistDefinitionSchema } from "@/lib/custom-checklists";
import { resolveOrgJournalName } from "@/lib/org-journal-name";
import { loadOwnJournal, ownJournalPointChoices, ownJournalPositionChoices, ownJournalsUnlocked } from "@/lib/own-journals.server";
import { OwnJournalBuilder } from "@/components/own-journals/own-journal-builder";

export const dynamic = "force-dynamic";

/**
 * Конструктор своего журнала — отдельная страница. Собирает и меняет журнал
 * тот, кто ведёт журналы (`journals.manage`); без возможности тарифа
 * конструктор закрыт, а сам журнал остаётся доступен для чтения.
 */
export default async function OwnJournalEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireAuth();
  if (!hasCapability(session.user, "journals.manage")) forbidden();
  const organizationId = getActiveOrgId(session);
  const journal = await loadOwnJournal(session, organizationId, id);
  if (!journal) notFound();
  const definition = checklistDefinitionSchema.safeParse(journal.definition);
  if (!definition.success) notFound();

  const [unlocked, organization, points, positions, t] = await Promise.all([
    ownJournalsUnlocked(organizationId),
    db.organization.findUnique({
      where: { id: organizationId },
      select: { name: true, journalShortName: true, legalProfileJson: true, timezone: true },
    }),
    ownJournalPointChoices(session),
    ownJournalPositionChoices(organizationId),
    getTranslations("ownJournals.builder"),
  ]);

  if (!unlocked) {
    return (
      <section className="mx-auto max-w-[560px] rounded-3xl bg-white px-6 py-10 text-center" data-own-journal-builder-locked>
        <h1 className="text-[20px] font-semibold leading-tight text-[#0b1024]">{t("locked.title")}</h1>
        <p className="mt-2 text-[14px] leading-[1.55] text-[#6f7282]">{t("locked.hint")}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Link
            href={`/journals/own/${journal.id}`}
            className="inline-flex h-10 items-center rounded-2xl bg-[var(--app-veil)] px-4 text-[14px] font-medium text-[#0b1024] transition-colors duration-150 hover:bg-[var(--app-veil-hover)]"
          >
            {t("locked.open")}
          </Link>
          <Link
            href="/settings/subscription"
            className="inline-flex h-10 items-center rounded-2xl bg-[#5566f6] px-4 text-[14px] font-medium text-white transition-colors duration-150 hover:bg-[#4a5bf0]"
          >
            {t("locked.choose")}
          </Link>
        </div>
      </section>
    );
  }

  return (
    <OwnJournalBuilder
      journal={{ id: journal.id, title: journal.title, definition: definition.data, sheet: journal.sheet, version: journal.version }}
      orgName={resolveOrgJournalName(organization)}
      timeZone={organization?.timezone || "Europe/Moscow"}
      points={points}
      positions={positions}
      signer={session.user.name ?? ""}
    />
  );
}
