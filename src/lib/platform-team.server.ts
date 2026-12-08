import { db } from "@/lib/db";
import { isTechnicalEmail } from "@/lib/technical-email";
import { mailSenderStatus, type MailSenderStatus } from "@/lib/platform-mail";
import {
  isPlatformAdministrator,
  normalizePlatformScope,
  normalizePlatformSections,
  PLATFORM_SECTIONS,
  type PlatformScope,
  type PlatformSectionKey,
} from "@/lib/platform-access";
import { notifyPlatformAccessGranted, type PlatformAccessNoticeResult } from "@/lib/platform-access-notice.server";
import { notifySalesHeadGranted } from "@/lib/crm/sales-head-notice.server";

/** People with access to the platform panel: owners and delegated staff. */

export type PlatformMember = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  organizationId: string;
  organizationName: string;
  owner: boolean;
  sections: PlatformSectionKey[];
  /** РОП: получает все заявки и напоминания CRM. */
  salesHead: boolean;
  /** Роль из «Ролей»; null — «свой набор». */
  roleId: string | null;
  roleTitle: string | null;
  /** Охват роли: «own» — только закреплённые клиенты и свои/свободные лиды. */
  scope: PlatformScope;
  /** Личная должность в подписи КП и писем. */
  title: string | null;
  grantedAt: string | null;
  mail: MailSenderStatus;
  lastLoginAt: string | null;
  /** Отметка «Служебные уведомления»: регистрации, скачивания, оплаты, заявки — на почту и в Telegram. */
  notify: boolean;
  /** Telegram привязан к аккаунту — без него уведомления только на почту. */
  telegramLinked: boolean;
};

const memberSelect = {
  id: true,
  name: true,
  email: true,
  contactEmail: true,
  phone: true,
  isRoot: true,
  organizationId: true,
  organization: { select: { name: true } },
  platformSections: true,
  platformSalesHead: true,
  platformRoleId: true,
  platformTitle: true,
  platformRole: { select: { title: true, scope: true } },
  platformGrantedAt: true,
  lastLoginAt: true,
  platformMailSender: { select: { enabled: true, verifiedAt: true, lastError: true } },
  platformNotify: true,
  telegramChatId: true,
} as const;

type MemberRow = {
  id: string;
  name: string;
  email: string;
  contactEmail: string | null;
  phone: string | null;
  isRoot: boolean;
  organizationId: string;
  organization: { name: string };
  platformSections: string[];
  platformSalesHead: boolean;
  platformRoleId: string | null;
  platformTitle: string | null;
  platformRole: { title: string; scope: string } | null;
  platformGrantedAt: Date | null;
  lastLoginAt: Date | null;
  platformMailSender: { enabled: boolean; verifiedAt: Date | null; lastError: string | null } | null;
  platformNotify: boolean;
  telegramChatId: string | null;
};

/** A real address to show: personal contact first, never a synthetic login. */
export function visibleEmail(user: { email: string; contactEmail: string | null }): string | null {
  if (user.contactEmail) return user.contactEmail;
  return isTechnicalEmail(user.email) ? null : user.email;
}

function toMember(row: MemberRow): PlatformMember {
  return {
    id: row.id,
    name: row.name,
    email: visibleEmail(row),
    phone: row.phone,
    organizationId: row.organizationId,
    organizationName: row.organization.name,
    owner: row.isRoot,
    sections: row.isRoot ? [...PLATFORM_SECTIONS.map((section) => section.key)] : normalizePlatformSections(row.platformSections),
    salesHead: row.platformSalesHead,
    roleId: row.isRoot ? null : row.platformRoleId,
    roleTitle: row.isRoot ? null : (row.platformRole?.title ?? null),
    scope: row.isRoot ? "all" : normalizePlatformScope(row.platformRole?.scope),
    title: row.platformTitle,
    grantedAt: row.platformGrantedAt?.toISOString() ?? null,
    mail: mailSenderStatus(row.platformMailSender),
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    notify: row.platformNotify,
    telegramLinked: Boolean(row.telegramChatId),
  };
}

export async function listPlatformTeam(): Promise<PlatformMember[]> {
  const rows = await db.user.findMany({
    where: { OR: [{ isRoot: true }, { platformSections: { isEmpty: false } }, { platformSalesHead: true }], archivedAt: null },
    orderBy: [{ isRoot: "desc" }, { name: "asc" }],
    select: memberSelect,
  });
  return rows.map(toMember);
}

export type TeamCandidate = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  organizationName: string;
  sections: PlatformSectionKey[];
  salesHead: boolean;
  roleId: string | null;
  title: string | null;
  owner: boolean;
};

/** Find a person to grant access to: by e-mail, name or phone. */
export async function searchTeamCandidates(query: string): Promise<TeamCandidate[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const digits = q.replace(/\D/g, "");
  const rows = await db.user.findMany({
    where: {
      archivedAt: null,
      isActive: true,
      OR: [
        { email: { contains: q, mode: "insensitive" } },
        { contactEmail: { contains: q, mode: "insensitive" } },
        { name: { contains: q, mode: "insensitive" } },
        ...(digits.length >= 4 ? [{ phone: { contains: digits.slice(-10) } }] : []),
      ],
    },
    orderBy: [{ isRoot: "desc" }, { lastLoginAt: { sort: "desc", nulls: "last" } }],
    take: 10,
    select: memberSelect,
  });
  return rows.map((row) => {
    const member = toMember(row);
    return {
      id: member.id,
      name: member.name,
      email: member.email ?? row.email,
      phone: member.phone,
      organizationName: member.organizationName,
      sections: member.sections,
      salesHead: member.salesHead,
      roleId: member.roleId,
      title: member.title,
      owner: member.owner,
    };
  });
}

export class TeamError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** Who changes access: the session user, or the platform owner in a deploy seed. */
export type PlatformActor = { user: { id: string; name?: string | null; organizationId: string } };

/** Должность в подписи: пустая строка — снять. */
function cleanTitle(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const text = value?.replace(/\s+/g, " ").trim() ?? "";
  return text ? text.slice(0, 120) : null;
}

/**
 * Grants (non-empty) or revokes (empty) delegated sections. Newly opened
 * sections are announced to the person by e-mail and Telegram; the API does
 * not wait for that, a one-off script passes `waitForNotice` to log it.
 *
 * `roleId` — роль из «Ролей»: разделы и РОП берутся из неё (переданные
 * разделы не читаются), охват — тоже её. Без роли — «свой набор»: разделы
 * как переданы, `salesHead` не передан — остаётся как был. РОП работает в
 * CRM, без раздела «CRM» не выдаётся; снятие доступа снимает и роль, и РОП.
 * `title` — личная должность в подписи (не передана — без изменений).
 */
export async function setPlatformSections(
  actor: PlatformActor,
  userId: string,
  requested: unknown,
  options: { waitForNotice?: boolean; salesHead?: boolean; roleId?: string | null; title?: string | null } = {},
): Promise<PlatformMember & { notice?: PlatformAccessNoticeResult }> {
  const target = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, isRoot: true, archivedAt: true, platformSections: true, platformSalesHead: true, email: true },
  });
  if (!target || target.archivedAt) throw new TeamError("Пользователь не найден", 404);
  const title = cleanTitle(options.title);
  if (target.isRoot) {
    // Владельцу разделы и роли не нужны (открыто всё), но РОП и должность в
    // подписи — можно, и себе тоже: заявки, напоминания CRM, подпись КП.
    if (options.roleId) throw new TeamError("Владельцу платформы роль не нужна — у него открыто всё");
    if (options.salesHead === undefined && title === undefined) throw new TeamError("У владельца платформы и так открыто всё");
    const updated = await db.user.update({
      where: { id: userId },
      data: { ...(options.salesHead === undefined ? {} : { platformSalesHead: options.salesHead }), ...(title === undefined ? {} : { platformTitle: title }) },
      select: memberSelect,
    });
    await db.auditLog
      .create({
        data: {
          organizationId: actor.user.organizationId,
          userId: actor.user.id,
          userName: actor.user.name ?? null,
          action: "platform.access.update",
          entity: "user",
          entityId: userId,
          details: { email: target.email, salesHeadBefore: target.platformSalesHead, salesHead: options.salesHead, title },
        },
      })
      .catch((error) => console.error("[platform-team] audit failed", error));
    if (options.salesHead && !target.platformSalesHead) {
      const headNotice = notifySalesHeadGranted({ userId, grantedBy: target.id === actor.user.id ? null : (actor.user.name ?? null) }).catch(() => false);
      if (options.waitForNotice) await headNotice;
    }
    return toMember(updated);
  }
  if (target.id === actor.user.id) throw new TeamError("Свой доступ менять нельзя");
  const role = options.roleId ? await db.platformRole.findUnique({ where: { id: options.roleId } }) : null;
  if (options.roleId && !role) throw new TeamError("Роль не найдена", 404);
  const sections = role ? normalizePlatformSections(role.sections) : normalizePlatformSections(requested);
  const salesHead = sections.length ? (role ? role.salesHead : (options.salesHead ?? target.platformSalesHead)) : false;
  if (salesHead && !sections.includes("crm")) throw new TeamError("РОП работает в CRM — отметьте раздел «CRM»");
  const before = normalizePlatformSections(target.platformSections);
  const updated = await db.user.update({
    where: { id: userId },
    data: {
      platformSections: sections,
      platformSalesHead: salesHead,
      platformRoleId: sections.length ? (role?.id ?? null) : null,
      ...(title === undefined ? {} : { platformTitle: title }),
      platformGrantedAt: sections.length ? new Date() : null,
      platformGrantedById: sections.length ? actor.user.id : null,
      // Снятый доступ снимает и служебные уведомления: вернуть — заново отметкой.
      ...(sections.length ? {} : { platformNotify: false }),
    },
    select: memberSelect,
  });
  await db.auditLog
    .create({
      data: {
        organizationId: actor.user.organizationId,
        userId: actor.user.id,
        userName: actor.user.name ?? null,
        action: sections.length ? (before.length ? "platform.access.update" : "platform.access.grant") : "platform.access.revoke",
        entity: "user",
        entityId: userId,
        details: { email: target.email, before, after: sections, salesHeadBefore: target.platformSalesHead, salesHead, role: role?.title ?? null, ...(title === undefined ? {} : { title }) },
      },
    })
    .catch((error) => console.error("[platform-team] audit failed", error));
  const notice = notifyPlatformAccessGranted({ userId, before, after: sections, grantedBy: actor.user.name ?? null }).catch((error) => {
    console.error("[platform-team] access notice failed", error);
    return { email: false, telegram: false } satisfies PlatformAccessNoticeResult;
  });
  if (salesHead && !target.platformSalesHead) {
    const headNotice = notifySalesHeadGranted({ userId, grantedBy: actor.user.name ?? null }).catch((error) => {
      console.error("[platform-team] sales head notice failed", error);
      return false;
    });
    if (options.waitForNotice) await headNotice;
  }
  if (options.waitForNotice) return { ...toMember(updated), notice: await notice };
  return toMember(updated);
}

/**
 * Отметка «Служебные уведомления» (владелец, «Команда и доступы»). Включить
 * можно только тому, кому уведомления по роли вообще положены: владельцу,
 * администратору платформы, РОП или поддержке — иначе отметка ничего бы не
 * дала и вводила в заблуждение. Выключить — всегда.
 */
export async function setPlatformNotify(actor: PlatformActor, userId: string, enabled: boolean): Promise<PlatformMember> {
  const target = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, isRoot: true, isActive: true, archivedAt: true, platformSections: true, platformSalesHead: true, platformNotify: true },
  });
  if (!target || target.archivedAt) throw new TeamError("Пользователь не найден", 404);
  if (enabled) {
    if (!target.isActive) throw new TeamError("Аккаунт отключён — уведомления ему не уйдут");
    const sections = normalizePlatformSections(target.platformSections);
    const eligible = isPlatformAdministrator({ isRoot: target.isRoot, platformSections: sections }) || target.platformSalesHead || sections.includes("support");
    if (!eligible) {
      throw new TeamError("Служебные уведомления получают владелец, администратор платформы, РОП или поддержка — сначала выдайте роль");
    }
  }
  const updated = await db.user.update({ where: { id: userId }, data: { platformNotify: enabled }, select: memberSelect });
  if (target.platformNotify !== enabled) {
    await db.auditLog
      .create({
        data: {
          organizationId: actor.user.organizationId,
          userId: actor.user.id,
          userName: actor.user.name ?? null,
          action: enabled ? "platform.notify.enable" : "platform.notify.disable",
          entity: "user",
          entityId: userId,
          details: { email: target.email },
        },
      })
      .catch((error) => console.error("[platform-team] audit failed", error));
  }
  return toMember(updated);
}
