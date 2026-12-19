import { forbidden } from "next/navigation";
import { History } from "lucide-react";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { canAdministerOrganization } from "@/lib/role-access";
import { db } from "@/lib/db";
import { YandexBackupClient } from "./yandex-backup-client";
import { ExportJournalsCard } from "@/components/settings/export-journals-card";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { JournalVersionsCard } from "@/components/settings/journal-versions-card";
import { getLocale, getTranslations } from "next-intl/server";
import { isLocale } from "@/i18n/locales";
import { journalVersionsGuard } from "@/lib/journal-versions-guard.server";
import { listJournalVersions } from "@/lib/journal-versions.server";

export const dynamic = "force-dynamic";

export default async function BackupSettingsPage() {
  const session = await requireAuth();
  if (!canAdministerOrganization(session.user)) {
    forbidden();
  }
  const orgId = getActiveOrgId(session);
  const t = await getTranslations("journalVersions");
  const tYandex = await getTranslations("yandexBackup");
  // Версии журналов (2026-12-15): руководство без контроль-группы, точки — свои.
  const versionsGuard = await journalVersionsGuard(session);
  const locale = await getLocale();
  const versions = versionsGuard.ok
    ? await listJournalVersions({
        organizationId: versionsGuard.organizationId,
        locale: isLocale(locale) ? locale : "ru",
        visibleWhere: versionsGuard.visibleWhere,
      })
    : null;

  const org = await db.organization.findUnique({
    where: { id: orgId },
    select: {
      yandexDiskFolder: true,
      yandexDiskLastBackupAt: true,
      yandexDiskToken: true,
      timezone: true,
    },
  });

  const recentLogs = await db.auditLog.findMany({
    where: {
      organizationId: orgId,
      entity: "yandex_backup",
    },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: {
      id: true,
      action: true,
      details: true,
      createdAt: true,
    },
  });

  return (
    <div className="space-y-5">
      <div>

        <div className="mt-4 flex items-start gap-4">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
            <History className="size-5" />
          </span>
          <div>
            <h1 className="text-[clamp(1.75rem,2vw+1rem,2rem)] leading-tight font-bold tracking-[-0.02em] text-[#0b1024]">
              {t("pageTitle")}
            </h1>
            <p className="mt-1.5 max-w-[680px] text-[14px] leading-relaxed text-[#6f7282]">
              {t("pageDescription")}
            </p>
          </div>
        </div>
      </div>

      {versions ? (
        <DomainMessagesBoundary namespaces={["journalVersions"]}>
          <JournalVersionsCard initial={versions} timeZone={org?.timezone || "Europe/Moscow"} />
        </DomainMessagesBoundary>
      ) : null}

      <DomainMessagesBoundary namespaces={["archiveExport"]}>
        <ExportJournalsCard />
      </DomainMessagesBoundary>

      <div className="pt-2">
        <h2 className="text-[18px] font-semibold tracking-[-0.01em] text-[#0b1024]">
          {t("yandexTitle")}
        </h2>
        <p className="mt-1 max-w-[680px] text-[13px] leading-relaxed text-[#6f7282]">
          {tYandex("description")}
        </p>
      </div>

      <DomainMessagesBoundary namespaces={["yandexBackup"]}>
      <YandexBackupClient
        initialState={{
          connected: Boolean(org?.yandexDiskToken),
          folder: org?.yandexDiskFolder ?? "/WeSetup",
          lastBackupAt: org?.yandexDiskLastBackupAt
            ? org.yandexDiskLastBackupAt.toISOString()
            : null,
        }}
        recentLogs={recentLogs.map((l) => ({
          id: l.id,
          action: l.action,
          details: (l.details as Record<string, unknown> | null) ?? null,
          createdAt: l.createdAt.toISOString(),
        }))}
      />
      </DomainMessagesBoundary>
    </div>
  );
}
