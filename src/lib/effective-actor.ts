import type { OrgMembershipDecision } from "@/lib/org-membership";
import { parseOrgKind } from "@/lib/master-directory-access";
import {
  effectivePreset,
  hasCapability,
  isControlGroupMember,
  isObserverMember,
  isReadOnlyMember,
} from "@/lib/permission-presets";
import { canAdministerOrganization, isWorkspaceManager } from "@/lib/role-access";

/**
 * Кто действует и что может — одинаково в каждом канале (сайт, ключи
 * API, MAX, Telegram, Mini App; решение 5 владельца, 2026-12-18). Чистый
 * модуль: базу читает `effective-actor.server.ts`.
 */
export type EffectiveActorUser = {
  id: string;
  organizationId: string;
  role: string | null;
  isRoot: boolean | null;
  permissionPreset: string | null;
};

export type EffectiveActor = {
  id: string;
  homeOrganizationId: string;
  organizationId: string;
  via: "home" | "member";
  /** Дома — `User.role`, по членству — `owner` (как сессия сайта). */
  role: string;
  /** Роль дома — ранг при выдаче прав руководителя (MAX, приглашения). */
  homeRole: string;
  isRoot: boolean;
  /** Домашняя «Роль»: в рабочей организации сети — та же, что дома. */
  permissionPreset: string | null;
  orgPresetOverrides: Record<string, string[]> | null;
  observer: boolean;
  controlGroup: boolean;
  readOnly: boolean;
  /** Руководство, которое ведёт кабинет, а не только смотрит. */
  managesWorkspace: boolean;
  /** «Администратор» (определения спецификации). */
  admin: boolean;
};

/** `presetCapabilitiesJson` организации → карта переопределений (или `null`). */
export function parsePresetOverrides(raw: unknown): Record<string, string[]> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as Record<string, string[]>;
}

/**
 * «Роль» в рабочей организации сети — домашняя: явная, иначе выведенная
 * из домашней роли. Иначе «По должности» в чужой организации считалась бы
 * от роли `owner` и заведующий там стал бы «Администратором».
 */
export function memberPresetFor(input: {
  permissionPreset: string | null | undefined;
  homeRole: string | null | undefined;
}): string {
  return effectivePreset({ permissionPreset: input.permissionPreset, role: input.homeRole });
}

/**
 * Мастер-кабинет справочников — не рабочее место для мессенджеров и ключей
 * API: на сайте он открывает только /master. Одно правило для MAX и ключей
 * (членство при этом решает `decideOrgMembership`).
 */
export function channelWorkspaceRefusal(kind: string | null | undefined): "directory" | null {
  return parseOrgKind(kind) === "directory" ? "directory" : null;
}

export function decideEffectiveActor(input: {
  user: EffectiveActorUser;
  organizationId: string;
  membership: Extract<OrgMembershipDecision, { ok: true }>;
  presetCapabilitiesJson?: unknown;
}): EffectiveActor {
  const { user, membership } = input;
  const isRoot = user.isRoot === true;
  const homeRole = user.role ?? "";
  const viaMember = membership.via === "member";
  // Мастер-кабинет справочников — пространство владельца: там «Роль» как
  // раньше (сессия сайта всё равно держит человека на /master).
  const permissionPreset =
    viaMember && !membership.directory && !isRoot
      ? memberPresetFor({ permissionPreset: user.permissionPreset, homeRole })
      : user.permissionPreset ?? null;
  const role = viaMember ? "owner" : homeRole;
  const orgPresetOverrides = parsePresetOverrides(input.presetCapabilitiesJson);
  const subject = { role, isRoot, permissionPreset, orgPresetOverrides };
  return {
    id: user.id,
    homeOrganizationId: user.organizationId,
    organizationId: input.organizationId,
    via: membership.via,
    role,
    homeRole,
    isRoot,
    permissionPreset,
    orgPresetOverrides,
    observer: isObserverMember(subject),
    controlGroup: isControlGroupMember(subject),
    readOnly: isReadOnlyMember(subject),
    managesWorkspace: isWorkspaceManager(subject),
    admin: canAdministerOrganization(subject),
  };
}

/** Право по «Роли» с переопределениями организации. */
export function actorHasCapability(
  actor: EffectiveActor,
  capability: Parameters<typeof hasCapability>[1]
): boolean {
  return hasCapability(actor, capability);
}
