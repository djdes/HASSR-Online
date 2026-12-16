import { hasCapability, isObserverMember } from "@/lib/permission-presets";
import { isManagementRole } from "@/lib/user-roles";

export type BotManagerCandidate = {
  role: string | null;
  isRoot: boolean;
  canManageSettings?: boolean | null;
  permissionPreset?: string | null;
  presetCapabilitiesJson?: unknown;
};

/** The person as the site sees them: «Разрешение менять настройки» = owner role. */
function subjectFor(user: BotManagerCandidate) {
  const role = isManagementRole(user.role) ? user.role : user.canManageSettings === true ? "owner" : null;
  if (!role) return null;
  const raw = user.presetCapabilitiesJson;
  return {
    role,
    isRoot: false,
    permissionPreset: user.permissionPreset ?? null,
    orgPresetOverrides:
      raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, string[]>) : null,
  };
}

/**
 * Who gets the bot's manager commands (/today, /missing, /staff, …) — 2026-12-16.
 * ROOT; otherwise management (role or «Разрешение менять настройки», which
 * the site treats as the owner role) whose role (permission preset, with the
 * organization's overrides) still lets them see staff. A manager narrowed to
 * «Сотрудник» or «Наблюдатель» is not authorized.
 */
export function mayUseBotManagerCommands(user: BotManagerCandidate): boolean {
  if (user.isRoot) return true;
  if (isObserverMember(user)) return false;
  const subject = subjectFor(user);
  if (!subject) return false;
  return hasCapability(subject, "staff.view") || hasCapability(subject, "admin.full");
}

/** ROOT and «Администратор» see all people; others follow their «Иерархия». */
export function botManagerSeesAllPeople(user: BotManagerCandidate): boolean {
  if (user.isRoot) return true;
  const subject = subjectFor(user);
  return subject !== null && hasCapability(subject, "admin.full");
}
