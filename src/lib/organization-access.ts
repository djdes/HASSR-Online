import { db } from "@/lib/db";
import { parseOrgKind, type OrgKind } from "@/lib/master-directory-access";
import { decideOrgMembership, type OrgMembershipDecision } from "@/lib/org-membership";

export { decideOrgMembership, type OrgMembershipDecision } from "@/lib/org-membership";

/**
 * Организации, в которых человек имеет право работать: домашняя плюс
 * те, где членство в силе по одному правилу (`decideOrgMembership`):
 * мастер-кабинет или человек — руководство дома. Один запрос на список —
 * им пользуются и меню профиля, и проверка переключения, и MAX.
 */
export type AccessibleOrganization = {
  id: string;
  name: string;
  role: "owner" | "manager" | "home";
  isHome: boolean;
  /** Общая демо-организация: в списке идёт последней и помечена пилюлей. */
  isDemo: boolean;
  /**
   * `directory` — мастер-кабинет справочников: в меню профиля он не в
   * «Организациях», а в разделе «Кабинет» и открывает `/master`
   * (`lib/cabinet-menu.ts`).
   */
  kind: OrgKind;
};

const ORG_SELECT = { id: true, name: true, isDemo: true, kind: true } as const;

export async function listAccessibleOrganizations(
  userId: string,
): Promise<AccessibleOrganization[]> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      organizationId: true,
      role: true,
      organization: { select: ORG_SELECT },
      organizationMemberships: {
        select: {
          role: true,
          organization: { select: ORG_SELECT },
        },
      },
    },
  });
  if (!user) return [];

  const byId = new Map<string, AccessibleOrganization>();
  if (user.organization) {
    byId.set(user.organization.id, {
      id: user.organization.id,
      name: user.organization.name,
      role: "home",
      isHome: true,
      isDemo: user.organization.isDemo,
      kind: parseOrgKind(user.organization.kind),
    });
  }
  for (const membership of user.organizationMemberships) {
    const decision = decideOrgMembership({
      homeOrganizationId: user.organizationId,
      organizationId: membership.organization.id,
      homeRole: user.role,
      membership: { organizationKind: membership.organization.kind },
    });
    // Понизили дома — рабочие организации сети из списка уходят (сессия
    // туда и так не пускает).
    if (!decision.ok) continue;
    const existing = byId.get(membership.organization.id);
    byId.set(membership.organization.id, {
      id: membership.organization.id,
      name: membership.organization.name,
      role: membership.role === "owner" ? "owner" : "manager",
      isHome: existing?.isHome ?? false,
      isDemo: membership.organization.isDemo,
      kind: parseOrgKind(membership.organization.kind),
    });
  }

  return [...byId.values()].sort((a, b) => {
    if (a.isHome !== b.isHome) return a.isHome ? -1 : 1;
    if (a.isDemo !== b.isDemo) return a.isDemo ? 1 : -1;
    return a.name.localeCompare(b.name, "ru");
  });
}

/**
 * Решение о членстве человека в организации по одному правилу
 * (`decideOrgMembership`). `null` — человека нет.
 */
export async function resolveOrgMembership(
  userId: string,
  organizationId: string,
): Promise<OrgMembershipDecision | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { organizationId: true, role: true },
  });
  if (!user) return null;
  const member =
    user.organizationId === organizationId
      ? null
      : await db.organizationMember.findUnique({
          where: { userId_organizationId: { userId, organizationId } },
          select: { organization: { select: { kind: true } } },
        });
  return decideOrgMembership({
    homeOrganizationId: user.organizationId,
    organizationId,
    homeRole: user.role,
    membership: member ? { organizationKind: member.organization.kind } : null,
  });
}

/**
 * Единственная проверка доступа к организации. Всё, что меняет активную
 * организацию, обязано пройти через неё — иначе подставленный id в теле
 * запроса открывал бы чужой кабинет.
 */
export async function assertOrgMembership(
  userId: string,
  organizationId: string,
): Promise<boolean> {
  const decision = await resolveOrgMembership(userId, organizationId);
  return decision?.ok === true;
}
