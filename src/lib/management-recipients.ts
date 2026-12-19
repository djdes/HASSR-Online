import type { Prisma } from "@prisma/client";

import { decideOrgMembership } from "@/lib/org-membership";
import { isReadOnlyMember, NOT_READ_ONLY_USER_WHERE } from "@/lib/permission-presets";

/**
 * Кому из руководства идут тревоги организации (`notifyOrganization`) —
 * одно правило для Telegram, push в приложение и MAX (AC18, решение 5
 * владельца, 2026-12-18). Чистый модуль: базу читает `telegram.ts`.
 *
 * Домашние — руководство по роли (галка «Разрешение менять настройки»
 * не в счёт: она свёрнута в «Администратора»), активные, не в архиве и
 * не только смотрящие. Участники сети (`OrganizationMember`) — по тому же
 * правилу членства, что сессия сайта, ключи API и MAX (`decideOrgMembership`).
 */

/** Какие каналы доставки вообще есть: push настроен, MAX включён в организации. */
export type RecipientChannels = { push: boolean; max: boolean };

export type OrganizationRecipient = {
  id: string;
  name: string | null;
  telegramChatId: string | null;
  /** Личный чат MAX — только если MAX включён (бот настроен, интеграция организации не выключена). */
  maxChatId: string | null;
  /** Телефон с включёнными уведомлениями — только если push настроен. */
  hasPushDevice: boolean;
  notificationPrefs: unknown;
  /** home — человек организации; member — руководитель сети, текст подписан организацией. */
  via: "home" | "member";
};

/** Человек, как его отдаёт выборка; для участника сети — с его домашней организацией и ролью. */
export type RecipientCandidate = {
  id: string;
  name: string | null;
  /** Домашняя организация. */
  organizationId: string;
  role: string | null;
  permissionPreset: string | null;
  isRoot?: boolean | null;
  isActive: boolean;
  archivedAt: Date | null;
  telegramChatId: string | null;
  maxChatId: string | null;
  hasPushDevice: boolean;
  notificationPrefs: unknown;
  buildingIds: string[];
  managedBuildingIds: string[];
};

export type MemberRecipientCandidate = {
  user: RecipientCandidate;
  /** Вид организации, куда пришла тревога (`Organization.kind`). */
  organizationKind: string | null;
};

type PlaceFilter = <T extends { id?: string; buildingIds: string[]; managedBuildingIds?: string[] }>(
  organizationId: string,
  users: T[],
  buildingId?: string | null,
  onlyPlace?: boolean,
) => Promise<T[]>;

/** Каналы, хотя бы один из которых должен быть у получателя. */
function channelWhere(channels: RecipientChannels): Prisma.UserWhereInput[] {
  return [
    { telegramChatId: { not: null } },
    ...(channels.push ? [{ mobileDevices: { some: { pushEnabled: true } } }] : []),
    ...(channels.max ? [{ maxIdentity: { isNot: null } }] : []),
  ];
}

/**
 * Выборка домашних получателей: руководство нужных ролей, активное, не в
 * архиве, не наблюдатель и не контроль-группа, с каналом доставки.
 * `NOT_READ_ONLY_USER_WHERE` — это OR, поэтому он внутри AND рядом с OR каналов.
 */
export function organizationRecipientsWhere(
  organizationId: string,
  dbRoles: string[],
  channels: RecipientChannels,
): Prisma.UserWhereInput {
  return {
    organizationId,
    role: { in: dbRoles },
    isActive: true,
    archivedAt: null,
    AND: [NOT_READ_ONLY_USER_WHERE, { OR: channelWhere(channels) }],
  };
}

function hasChannel(user: RecipientCandidate, channels: RecipientChannels): boolean {
  return Boolean(user.telegramChatId) || (channels.push && user.hasPushDevice) || (channels.max && Boolean(user.maxChatId));
}

function eligiblePerson(user: RecipientCandidate, channels: RecipientChannels): boolean {
  if (!user.isActive || user.archivedAt) return false;
  if (isReadOnlyMember({ permissionPreset: user.permissionPreset, isRoot: user.isRoot })) return false;
  return hasChannel(user, channels);
}

function wantsType(prefs: unknown, type: string | null | undefined): boolean {
  if (!type || !prefs || typeof prefs !== "object") return true; // null — всё включено
  return (prefs as Record<string, unknown>)[type] !== false;
}

/**
 * Получатели тревоги: домашние по роли и участники сети по правилу
 * членства. Все проходят фильтр «по месту» — участник сети считается
 * человеком на всю компанию (без точек): сводки точки ему не идут. Затем
 * отключённый тип уведомления и дубли (домашний важнее).
 */
export async function pickManagementRecipients(
  input: {
    organizationId: string;
    home: RecipientCandidate[];
    members: MemberRecipientCandidate[];
    /** Роли домашних получателей (как в выборке). */
    homeRoles: string[];
    type?: string | null;
    channels: RecipientChannels;
    buildingId?: string | null;
    onlyPlace?: boolean;
  },
  deps: { filterByPlace: PlaceFilter },
): Promise<OrganizationRecipient[]> {
  const homeIds = new Set(input.home.map((user) => user.id));
  const candidates: Array<RecipientCandidate & { via: "home" | "member" }> = [];
  for (const user of input.home) {
    if (user.organizationId !== input.organizationId) continue;
    if (!input.homeRoles.includes(user.role ?? "")) continue;
    if (!eligiblePerson(user, input.channels)) continue;
    candidates.push({ ...user, via: "home" });
  }
  const memberIds = new Set<string>();
  for (const member of input.members) {
    const user = member.user;
    if (homeIds.has(user.id) || memberIds.has(user.id)) continue;
    const decision = decideOrgMembership({
      homeOrganizationId: user.organizationId,
      organizationId: input.organizationId,
      homeRole: user.role,
      membership: { organizationKind: member.organizationKind },
    });
    // Домашний по строке членства — уже в выборке домашних (по ролям).
    if (!decision.ok || decision.via !== "member") continue;
    if (!eligiblePerson(user, input.channels)) continue;
    memberIds.add(user.id);
    // Точки участника — из его домашней организации: здесь он на всю компанию.
    candidates.push({ ...user, buildingIds: [], managedBuildingIds: [], via: "member" });
  }
  const byPlace = await deps.filterByPlace(input.organizationId, candidates, input.buildingId, input.onlyPlace === true);
  return byPlace
    .filter((user) => wantsType(user.notificationPrefs, input.type))
    .map((user) => ({
      id: user.id,
      name: user.name,
      telegramChatId: user.telegramChatId,
      maxChatId: input.channels.max ? user.maxChatId : null,
      hasPushDevice: input.channels.push && user.hasPushDevice,
      notificationPrefs: user.notificationPrefs,
      via: user.via,
    }));
}
