import { parseOrgKind } from "@/lib/master-directory-access";
import { isManagementRole } from "@/lib/user-roles";

/**
 * Одно правило членства в чужой организации для всех каналов: сессия
 * сайта, ключи API, MAX, бот, переключатель организаций (решение 5
 * владельца, 2026-12-18). Чистая функция — без базы, её зовут и сервер,
 * и тесты.
 *
 * Домашняя — всегда да (роль не трогаем). Чужая — только при строке
 * `OrganizationMember` и если это мастер-кабинет справочников или человек
 * дома — руководство: понизили до повара — в сети он больше не
 * руководитель. В чужой организации роль сессии — `owner`.
 */
export type OrgMembershipFacts = {
  homeOrganizationId: string;
  organizationId: string;
  /** Роль дома: `User.role` или роль токена — `isManagementRole` понимает обе. */
  homeRole: string | null | undefined;
  /** Строки членства нет — `null`. */
  membership: { organizationKind: string | null | undefined } | null;
};

export type OrgMembershipDecision =
  | { ok: true; via: "home"; role: string | null; directory: false }
  | { ok: true; via: "member"; role: "owner"; directory: boolean }
  | { ok: false; reason: "not_member" | "demoted" };

export function decideOrgMembership(facts: OrgMembershipFacts): OrgMembershipDecision {
  if (facts.organizationId === facts.homeOrganizationId) {
    return { ok: true, via: "home", role: facts.homeRole ?? null, directory: false };
  }
  if (!facts.membership) return { ok: false, reason: "not_member" };
  const directory = parseOrgKind(facts.membership.organizationKind) === "directory";
  if (directory || isManagementRole(facts.homeRole)) {
    return { ok: true, via: "member", role: "owner", directory };
  }
  return { ok: false, reason: "demoted" };
}
