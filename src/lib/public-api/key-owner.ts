import { channelWorkspaceRefusal, decideEffectiveActor, type EffectiveActor } from "@/lib/effective-actor";
import { decideOrgMembership } from "@/lib/org-membership";
import { isWorkspaceManager } from "@/lib/role-access";
import type { ApiActor } from "./context";

/**
 * Владелец ключа — руководство, но не контроль-группа (она проверяет, а не
 * ведёт) и не наблюдатель: ему открыты инструменты руководителя и все ключи организации.
 * Остальные — линейные сотрудники: ключ работает с их правами.
 */
export function keyOwnerCanManage(owner: { role: string | null | undefined; permissionPreset?: string | null }): boolean {
  // То же правило, что в MAX, боте и Mini App: ведёт кабинет и не только смотрит.
  return isWorkspaceManager({ role: owner.role, isRoot: false, permissionPreset: owner.permissionPreset ?? null });
}

export const STAFF_KEYS_OFF =
  "Руководитель выключил ИИ-ассистентов для сотрудников — ключ не действует. Включить можно на странице «ИИ-ассистенты и API».";
export const KEY_OWNER_DISABLED = "Владелец ключа отключён — ключ больше не действует.";
export const KEY_OWNER_NOT_IN_ORG = "Владелец ключа больше не работает в этой организации.";
export const KEY_DIRECTORY_ORG = "Ключ мастер-кабинета не действует — справочники ведутся на сайте.";

export type ApiKeyOwnerFacts = {
  user: {
    id: string;
    organizationId: string;
    role: string;
    permissionPreset: string | null;
    isActive: boolean;
    archivedAt: Date | null;
  };
  /** Организация, в которой выпущен ключ. */
  organization: {
    id: string;
    kind: string | null | undefined;
    staffAiKeys: boolean;
    presetCapabilitiesJson?: unknown;
  };
  /** Есть строка `OrganizationMember` владельца в организации ключа. */
  hasMemberRow: boolean;
};

export type ApiKeyOwnerDecision =
  | { ok: true; actor: EffectiveActor; canManage: boolean }
  | {
      ok: false;
      status: 403;
      reason: "disabled" | "not_member" | "directory" | "staff_keys_off";
      error: string;
    };

/**
 * Кто действует по ключу и что ему можно — на каждый запрос, по тем же
 * правилам, что сессия сайта, MAX и бот (решение 5 владельца, 2026-12-18):
 *
 *   • уволен или в архиве — ключ не действует;
 *   • членство в чужой организации — одним правилом `decideOrgMembership`
 *     (понизили дома до сотрудника — в сети ключ больше не работает);
 *   • мастер-кабинет справочников — не рабочее место ключа
 *     (`channelWorkspaceRefusal`, как в MAX);
 *   • «Роль» — домашняя (`decideEffectiveActor`), ключ никогда не
 *     действует как ROOT;
 *   • инструменты руководителя — только тому, кто ведёт кабинет и не только
 *     смотрит; ключи сотрудников действуют, пока их не выключили.
 */
export function decideApiKeyOwner(facts: ApiKeyOwnerFacts): ApiKeyOwnerDecision {
  const { user, organization } = facts;
  if (!user.isActive || user.archivedAt) {
    return { ok: false, status: 403, reason: "disabled", error: KEY_OWNER_DISABLED };
  }
  const membership = decideOrgMembership({
    homeOrganizationId: user.organizationId,
    organizationId: organization.id,
    homeRole: user.role,
    membership: facts.hasMemberRow ? { organizationKind: organization.kind } : null,
  });
  if (!membership.ok) {
    return { ok: false, status: 403, reason: "not_member", error: KEY_OWNER_NOT_IN_ORG };
  }
  if (channelWorkspaceRefusal(organization.kind) === "directory") {
    return { ok: false, status: 403, reason: "directory", error: KEY_DIRECTORY_ORG };
  }
  const actor = decideEffectiveActor({
    user: {
      id: user.id,
      organizationId: user.organizationId,
      role: user.role,
      isRoot: false,
      permissionPreset: user.permissionPreset,
    },
    organizationId: organization.id,
    membership,
    presetCapabilitiesJson: organization.presetCapabilitiesJson,
  });
  const canManage = actor.managesWorkspace;
  if (!canManage && !organization.staffAiKeys) {
    return { ok: false, status: 403, reason: "staff_keys_off", error: STAFF_KEYS_OFF };
  }
  return { ok: true, actor, canManage };
}

/** `ctx.actor` инструментов: действующий человек ключа (ROOT — никогда). */
export function apiActorFor(actor: EffectiveActor, name: string | null): ApiActor {
  return {
    id: actor.id,
    role: actor.role,
    isRoot: false,
    name,
    permissionPreset: actor.permissionPreset,
    homeRole: actor.homeRole,
    readOnly: actor.readOnly,
    managesWorkspace: actor.managesWorkspace,
    admin: actor.admin,
  };
}
