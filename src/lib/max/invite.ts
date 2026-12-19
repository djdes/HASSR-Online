import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { loadEffectiveActor } from "@/lib/effective-actor.server";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { loadStaffTargetFacts } from "@/lib/staff-target-guard.server";
import { personInWorkerScope, type WorkerPointScope } from "@/lib/worker-point-scope";
import { maxConfig } from "./config";
import { MAX_INVITE_ERRORS, maxInviteRefusal, maxInviteStillValid, type MaxActor } from "./policy";
import { hashMaxToken } from "./security";
import { MaxError } from "./service";

/**
 * Личная ссылка-приглашение в бота: руководитель выдаёт её сотруднику из
 * бота, сотрудник нажимает — и его MAX сразу привязан, без сайта и пароля.
 * В базе только SHA-256, ссылка одноразовая и живёт 7 дней; новая
 * отменяет прежнюю. Ничего не перепривязывается молча: занятый MAX или
 * сотрудник с другим MAX — отказ. Кого можно подключать — как в
 * «Сотрудниках» (`maxInviteRefusal`), и ещё раз при переходе по ссылке.
 */
export const MAX_INVITE_TTL_DAYS = 7;
const INVITE_RE = /^inv_[A-Za-z0-9_-]{32}$/;

export const newMaxInviteToken = () => "inv_" + randomBytes(24).toString("base64url");

/** Код приглашения из `/start`, команды или сообщения; null — не приглашение. */
export function parseMaxInvitePayload(text: string): string | null {
  const value = text.trim().replace(/^\/start\s+/, "");
  return INVITE_RE.test(value) ? value : null;
}

export function maxInviteUrl(username: string, token: string): string {
  return `https://max.ru/${encodeURIComponent(username)}?start=${encodeURIComponent(token)}`;
}

export async function issueMaxInvite(params: {
  organizationId: string;
  employeeId: string;
  /** Кто выдаёт (`maxContext().actor`). */
  actor: MaxActor;
  now?: Date;
  scope?: WorkerPointScope;
  /** «Иерархия» выдающего (`managerScopeUserWhere`); null — все люди. */
  people?: Prisma.UserWhereInput | null;
}) {
  const cfg = maxConfig();
  if (!cfg.configured) throw new MaxError("Бот MAX ещё не настроен на сервере.", 503);
  const employee = await db.user.findFirst({
    where: { id: params.employeeId, organizationId: params.organizationId, ...ORG_ROSTER_WHERE },
    select: { id: true, name: true, buildingIds: true, maxIdentity: { select: { id: true } } },
  });
  if (!employee) throw new MaxError("Сотрудник не найден или в архиве.", 404);
  // Руководитель точки: ссылку входа — только людям своих точек.
  if (!personInWorkerScope(params.scope ?? null, employee.buildingIds)) throw new MaxError("Этот сотрудник работает на другой точке — подключает его руководитель той точки или офис.", 403);
  // «Иерархия»: не «Администратор» подключает только своих людей — как на сайте.
  if (params.people && (await db.user.count({ where: { AND: [{ id: employee.id }, params.people] } })) === 0) {
    throw new MaxError("Этот сотрудник не в вашей «Иерархии» — подключает его руководитель, за которым он закреплён.", 403);
  }
  // С сотрудником — как в «Сотрудниках»: заведующий не подключает руководителя,
  // владельца аккаунта подключает только он сам, кто только смотрит — никого.
  const facts = await loadStaffTargetFacts(params.organizationId, employee.id);
  const refusal = facts ? maxInviteRefusal(params.actor, facts) : "not_manager";
  if (refusal) throw new MaxError(MAX_INVITE_ERRORS[refusal], 403);
  if (employee.maxIdentity) throw new MaxError(`${employee.name} уже подключён(а) к MAX.`, 409);
  const token = newMaxInviteToken();
  const now = params.now ?? new Date();
  const expiresAt = new Date(now.getTime() + MAX_INVITE_TTL_DAYS * 86400_000);
  await db.$transaction([
    db.maxInvite.deleteMany({ where: { userId: employee.id, usedAt: null } }),
    db.maxInvite.create({ data: { tokenHash: hashMaxToken(token), userId: employee.id, organizationId: params.organizationId, createdByUserId: params.actor.id, expiresAt } }),
  ]);
  return { token, url: maxInviteUrl(cfg.username, token), expiresAt, employeeName: employee.name };
}

export async function claimMaxInvite(token: string, claim: { maxUserId: string; chatId: string; displayName: string }) {
  if (!INVITE_RE.test(token)) throw new MaxError("Ссылка-приглашение недействительна. Попросите руководителя прислать новую.");
  const invite = await db.maxInvite.findUnique({ where: { tokenHash: hashMaxToken(token) } });
  if (!invite || invite.usedAt || invite.expiresAt <= new Date()) {
    throw new MaxError("Ссылка-приглашение уже использована или истекла. Попросите руководителя прислать новую.", 410);
  }
  const user = await db.user.findFirst({ where: { id: invite.userId, organizationId: invite.organizationId, ...ORG_ROSTER_WHERE }, select: { id: true, name: true } });
  if (!user) throw new MaxError("Аккаунт сотрудника недоступен. Обратитесь к руководителю.", 403);
  // Ссылка живёт неделю: выдавший должен и сейчас иметь право так подключить
  // (не уволен, членство в силе, ранг не ниже сотрудника) — иначе 410.
  const [issuer, target] = await Promise.all([
    loadEffectiveActor({ userId: invite.createdByUserId, organizationId: invite.organizationId, onRefused: "refuse", refuseDirectory: true }),
    loadStaffTargetFacts(invite.organizationId, user.id),
  ]);
  if (!target || maxInviteStillValid({ issuer: issuer.ok ? issuer.actor : null, target })) {
    throw new MaxError("Ссылка-приглашение больше не действует. Попросите руководителя прислать новую.", 410);
  }
  const [byMax, byUser] = await Promise.all([
    db.maxIdentity.findUnique({ where: { maxUserId: claim.maxUserId }, select: { userId: true } }),
    db.maxIdentity.findUnique({ where: { userId: user.id }, select: { maxUserId: true } }),
  ]);
  if (byMax && byMax.userId !== user.id) throw new MaxError("Этот MAX уже подключён к другому сотруднику. Приглашение предназначено не вам — сообщите руководителю.", 409);
  if (byUser && byUser.maxUserId !== claim.maxUserId) throw new MaxError(`К аккаунту «${user.name}» уже подключён другой MAX. Попросите руководителя отключить прежний.`, 409);
  try {
    const identity = await db.$transaction(async (tx) => {
      const consumed = await tx.maxInvite.updateMany({ where: { id: invite.id, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
      if (consumed.count !== 1) throw new MaxError("Ссылка-приглашение уже использована. Попросите руководителя прислать новую.", 410);
      return tx.maxIdentity.upsert({
        where: { userId: user.id },
        create: { userId: user.id, maxUserId: claim.maxUserId, privateChatId: claim.chatId, displayName: claim.displayName.slice(0, 180), activeOrganizationId: invite.organizationId },
        update: { privateChatId: claim.chatId, displayName: claim.displayName.slice(0, 180) },
      });
    });
    return { identityId: identity.id, user, createdByUserId: invite.createdByUserId, alreadyLinked: Boolean(byUser) };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new MaxError("Этот MAX уже подключён к другому сотруднику.", 409);
    throw error;
  }
}
