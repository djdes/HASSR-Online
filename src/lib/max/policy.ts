import type { EffectiveActor } from "@/lib/effective-actor";
import { hasCapability } from "@/lib/permission-presets";
import {
  STAFF_TARGET_ERRORS,
  decideStaffTargetAction,
  type StaffTargetFacts,
  type StaffTargetRefusal,
} from "@/lib/staff-target-guard";

/**
 * Кто действует в MAX — тот же «действующий человек», что в каждом канале
 * (`decideEffectiveActor`, решение 5 владельца 2026-12-18): членство по
 * одному правилу, в рабочей организации сети — домашняя «Роль», без
 * «Администратора» насильно.
 */
export type MaxActor = EffectiveActor;

export function maxMenuPolicy(actor: MaxActor) {
  return {
    root: actor.isRoot === true,
    // Настройки MAX организации — только «Администратор».
    settings: actor.admin,
    // «Сводка» и «Напомнить»: руководство, которое ведёт кабинет, и
    // контроль-группа (её работа — проверять). Наблюдатель — нет.
    manager: !actor.observer && (actor.managesWorkspace || actor.controlGroup),
    // Подключать сотрудников — только тот, кто ведёт кабинет.
    invite: actor.managesWorkspace,
    // Заполнять журналы — все, кроме тех, кто только смотрит.
    fill: !actor.readOnly,
    staff: hasCapability(actor, "staff.view") || hasCapability(actor, "staff.manage"),
    verify: hasCapability(actor, "tasks.verify"),
    dashboard: hasCapability(actor, "stats.view"),
  };
}

export type MaxInviteRefusal = StaffTargetRefusal | "not_manager";

export const MAX_INVITE_ERRORS: Record<MaxInviteRefusal, string> = {
  ...STAFF_TARGET_ERRORS,
  not_manager: "Этот раздел доступен руководителю.",
};

/**
 * Можно ли выдать сотруднику ссылку-приглашение в MAX: подключает тот, кто
 * ведёт кабинет, и с сотрудником — как в «Сотрудниках»
 * (`decideStaffTargetAction`, действие «вход»). Ранг — по домашней роли:
 * роль `owner` в рабочей организации сети не даёт заведующему подключать
 * руководителей и владельца аккаунта.
 */
export function maxInviteRefusal(actor: MaxActor, target: StaffTargetFacts): MaxInviteRefusal | null {
  if (!maxMenuPolicy(actor).invite) return actor.readOnly ? "read_only" : "not_manager";
  return decideStaffTargetAction(
    { id: actor.id, role: actor.homeRole, isRoot: actor.isRoot, permissionPreset: actor.permissionPreset },
    target,
    "access"
  );
}

/**
 * Приглашение проверяется заново, когда сотрудник открывает ссылку: выдавшего
 * могли уволить, понизить дома (членство в сети не в силе — `issuer: null`)
 * или сотрудник сам стал руководителем. Тогда ссылка больше не действует.
 */
export function maxInviteStillValid(input: {
  issuer: MaxActor | null;
  target: StaffTargetFacts;
}): MaxInviteRefusal | "issuer_gone" | null {
  if (!input.issuer) return "issuer_gone";
  return maxInviteRefusal(input.issuer, input.target);
}

export function canConfirmMaxRequest(request:{userId:string;expiresAt:Date;usedAt:Date|null;claimedMaxUserId:string|null},userId:string,now=new Date()):boolean {
  return request.userId===userId && request.expiresAt>now && !request.usedAt && !!request.claimedMaxUserId;
}
