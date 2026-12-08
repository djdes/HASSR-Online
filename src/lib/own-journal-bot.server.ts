import { db } from "@/lib/db";
import { resolveLocale, type Locale } from "@/i18n/locales";
import { CHECKLIST_CODE } from "@/lib/custom-checklists";
import { canWriteJournal } from "@/lib/journal-acl";
import { buildMiniAppUrl } from "@/lib/journal-obligation-links";
import { ownJournalBotAllowed } from "@/lib/own-journal-links";
import { ownJournalPath } from "@/lib/own-journal-schedule";
import { loadOwnJournalInOrganization } from "@/lib/own-journals.server";
import { hasCapability } from "@/lib/permission-presets";
import { hasFullWorkspaceAccess } from "@/lib/role-access";

/**
 * `/start oj_<id>` бота (2026-12-08): что ответить человеку, открывшему ссылку
 * «Открыть в Telegram» своего журнала. Журнал отдаётся тому, кто может его
 * заполнять; страница журнала всё равно проверит доступ сама.
 */
export type OwnJournalStart =
  | { kind: "unlinked" }
  | { kind: "missing"; locale: Locale }
  | { kind: "ok"; locale: Locale; title: string; url: string | null };

export async function resolveOwnJournalStart(chatId: string, journalId: string, miniAppBaseUrl: string | null): Promise<OwnJournalStart> {
  const user = await db.user.findFirst({
    where: { telegramChatId: chatId, isActive: true, archivedAt: null },
    select: {
      id: true,
      role: true,
      isRoot: true,
      permissionPreset: true,
      jobPositionId: true,
      buildingIds: true,
      locale: true,
      organizationId: true,
      organization: { select: { locale: true, presetCapabilitiesJson: true } },
    },
  });
  if (!user) return { kind: "unlinked" };
  const locale = resolveLocale({ authenticated: true, userLocale: user.locale, organizationLocale: user.organization.locale });
  const journal = await loadOwnJournalInOrganization(user.organizationId, journalId);
  if (!journal) return { kind: "missing", locale };

  const raw = user.organization.presetCapabilitiesJson;
  const orgPresetOverrides = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, string[]>) : null;
  const [canWrite, buildings] = await Promise.all([
    canWriteJournal({ id: user.id, role: user.role, isRoot: user.isRoot, permissionPreset: user.permissionPreset }, CHECKLIST_CODE),
    db.building.findMany({ where: { organizationId: user.organizationId }, select: { id: true } }),
  ]);
  const allowed = ownJournalBotAllowed({
    sheet: journal.sheet,
    canWrite,
    manager: hasCapability({ role: user.role, isRoot: user.isRoot, permissionPreset: user.permissionPreset, orgPresetOverrides }, "journals.manage"),
    fullAccess: hasFullWorkspaceAccess(user),
    positionId: user.jobPositionId,
    personPoints: user.buildingIds,
    livePoints: buildings.map((building) => building.id),
  });
  if (!allowed) return { kind: "missing", locale };
  return { kind: "ok", locale, title: journal.title, url: buildMiniAppUrl(miniAppBaseUrl, ownJournalPath(journal.id, true)) };
}
