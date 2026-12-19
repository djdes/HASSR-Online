import { db } from "@/lib/db";
import {
  channelWorkspaceRefusal,
  decideEffectiveActor,
  type EffectiveActor,
} from "@/lib/effective-actor";
import { decideOrgMembership, type OrgMembershipDecision } from "@/lib/org-membership";

/**
 * Читает базу и строит «действующего человека» (`decideEffectiveActor`) —
 * одинаково для MAX, бота и других каналов без сессии сайта. Человек —
 * только действующий (не уволен, не в архиве).
 */
export type LoadedActorUser = {
  id: string;
  name: string;
  organizationId: string;
  role: string;
  isRoot: boolean;
  permissionPreset: string | null;
  locale: string | null;
};

export type LoadEffectiveActorResult =
  | { ok: true; actor: EffectiveActor; user: LoadedActorUser; organizationKind: string | null }
  | { ok: false; reason: "no_user" | "not_member" | "demoted" | "directory" };

export async function loadEffectiveActor(input: {
  userId: string;
  /** Организация, в которой человек хочет работать; `null` — домашняя. */
  organizationId?: string | null;
  /** Членство не в силе: `home` — работать дома (как сессия), `refuse` — отказ. */
  onRefused: "home" | "refuse";
  /** Мастер-кабинет справочников тоже отказ (MAX, ключи API). */
  refuseDirectory?: boolean;
}): Promise<LoadEffectiveActorResult> {
  const user = await db.user.findFirst({
    where: { id: input.userId, isActive: true, archivedAt: null },
    select: {
      id: true,
      name: true,
      organizationId: true,
      role: true,
      isRoot: true,
      permissionPreset: true,
      locale: true,
    },
  });
  if (!user) return { ok: false, reason: "no_user" };

  const wanted = input.organizationId || user.organizationId;
  let organizationId = wanted;
  let decision: OrgMembershipDecision;
  if (user.isRoot) {
    // ROOT работает где угодно (как в «Войти»); роль — своя.
    decision = { ok: true, via: "home", role: user.role, directory: false };
  } else {
    const member =
      wanted === user.organizationId
        ? null
        : await db.organizationMember.findUnique({
            where: { userId_organizationId: { userId: user.id, organizationId: wanted } },
            select: { organization: { select: { kind: true } } },
          });
    decision = decideOrgMembership({
      homeOrganizationId: user.organizationId,
      organizationId: wanted,
      homeRole: user.role,
      membership: member ? { organizationKind: member.organization.kind } : null,
    });
  }

  if (decision.ok && input.refuseDirectory && decision.via === "member" && decision.directory) {
    if (input.onRefused === "refuse") return { ok: false, reason: "directory" };
    decision = { ok: true, via: "home", role: user.role, directory: false };
    organizationId = user.organizationId;
  }
  if (!decision.ok) {
    if (input.onRefused === "refuse") return { ok: false, reason: decision.reason };
    decision = { ok: true, via: "home", role: user.role, directory: false };
    organizationId = user.organizationId;
  }

  const organization = await db.organization.findUnique({
    where: { id: organizationId },
    select: { kind: true, presetCapabilitiesJson: true },
  });
  if (!organization) return { ok: false, reason: "not_member" };
  if (
    input.refuseDirectory &&
    input.onRefused === "refuse" &&
    !user.isRoot &&
    channelWorkspaceRefusal(organization.kind) === "directory"
  ) {
    return { ok: false, reason: "directory" };
  }

  const actor = decideEffectiveActor({
    user: {
      id: user.id,
      organizationId: user.organizationId,
      role: user.role,
      isRoot: user.isRoot,
      permissionPreset: user.permissionPreset,
    },
    organizationId,
    membership: decision,
    presetCapabilitiesJson: organization.presetCapabilitiesJson,
  });
  return {
    ok: true,
    actor,
    user: {
      id: user.id,
      name: user.name,
      organizationId: user.organizationId,
      role: user.role,
      isRoot: user.isRoot,
      permissionPreset: user.permissionPreset,
      locale: user.locale,
    },
    organizationKind: organization.kind ?? null,
  };
}
