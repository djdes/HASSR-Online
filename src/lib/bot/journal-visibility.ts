import type { JournalAclActor } from "@/lib/journal-acl";
import { isManagementRole } from "@/lib/user-roles";

/**
 * Which journals the bot offers a person (2026-12-16): only those they can
 * read (`getAllowedJournalCodes`, null — all) and that are not switched off
 * for the organization or their points. Prisma `where` fragment for
 * `journalTemplate`.
 */
export function botJournalWhere(
  allowed: string[] | null,
  disabled: string[]
): { code?: { in: string[] }; NOT?: { code: { in: string[] } } } {
  return {
    ...(allowed ? { code: { in: allowed } } : {}),
    ...(disabled.length > 0 ? { NOT: { code: { in: disabled } } } : {}),
  };
}

/**
 * ACL-actor бота — как у сессии сайта (2026-12-17): «Разрешение менять
 * настройки» = права руководителя (роль `owner`), наблюдатель остаётся
 * наблюдателем (читает все журналы, не пишет). Раньше бот брал роль из
 * базы, и держатель галки видел только журналы своей должности.
 */
export function botJournalActor(user: {
  id: string;
  role: string;
  isRoot: boolean;
  canManageSettings?: boolean | null;
  permissionPreset?: string | null;
}): JournalAclActor {
  const asManager = !user.isRoot && user.canManageSettings === true && !isManagementRole(user.role);
  return {
    id: user.id,
    role: asManager ? "owner" : user.role,
    isRoot: user.isRoot === true,
    permissionPreset: user.permissionPreset ?? null,
  };
}
