import { actorHasCapability, decideEffectiveActor } from "@/lib/effective-actor";

export type BotManagerCandidate = {
  id?: string;
  organizationId?: string;
  role: string | null;
  isRoot: boolean;
  /** Галка «Разрешение менять настройки» правам бота не нужна (P2-E). */
  canManageSettings?: boolean | null;
  permissionPreset?: string | null;
  presetCapabilitiesJson?: unknown;
  /** Как у `LinkedTelegramUser`: переопределения «Ролей» организации. */
  organization?: { presetCapabilitiesJson?: unknown } | null;
};

export type BotRights = {
  /** Только смотрит: «Наблюдатель» или «Контроль-группа» (ROOT — никогда). */
  readOnly: boolean;
  observer: boolean;
  controlGroup: boolean;
  /** Руководство, которое ведёт кабинет (`isWorkspaceManager`). */
  managesWorkspace: boolean;
  /** /today, /missing, /staff, /stats, /reports и другие команды руководства. */
  managerCommands: boolean;
  /** «Администратор»: списки людей без «Иерархии». */
  seesAllPeople: boolean;
  /** Отмечает смены и заполняет (журналы — ещё и по ACL). */
  canFill: boolean;
  /** Главный экран /start и меню команд. */
  home: "manager" | "staff" | "readonly";
};

/**
 * Права в боте по «Роли» — тем же построителем, что в остальных каналах
 * (`decideEffectiveActor`, решение 5 владельца, 2026-12-18). Бот работает в
 * домашней организации человека. Не «Права доступа», не голая роль из базы
 * и не галка «Разрешение менять настройки».
 */
export function botRightsFor(user: BotManagerCandidate): BotRights {
  const organizationId = user.organizationId ?? "";
  const actor = decideEffectiveActor({
    user: {
      id: user.id ?? "",
      organizationId,
      role: user.role,
      isRoot: user.isRoot,
      permissionPreset: user.permissionPreset ?? null,
    },
    organizationId,
    membership: { ok: true, via: "home", role: user.role, directory: false },
    presetCapabilitiesJson: user.presetCapabilitiesJson ?? user.organization?.presetCapabilitiesJson,
  });
  const managerCommands =
    actor.managesWorkspace &&
    (actorHasCapability(actor, "staff.view") || actorHasCapability(actor, "admin.full"));
  const canFill = !actor.readOnly;
  return {
    readOnly: actor.readOnly,
    observer: actor.observer,
    controlGroup: actor.controlGroup,
    managesWorkspace: actor.managesWorkspace,
    managerCommands,
    seesAllPeople: actor.admin,
    canFill,
    home: managerCommands ? "manager" : canFill ? "staff" : "readonly",
  };
}

/**
 * Who gets the bot's manager commands (/today, /missing, /staff, …) — 2026-12-16,
 * by «Роль» since 2026-12-18: ROOT, otherwise management that runs the
 * workspace (not «Наблюдатель» or «Контроль-группа») and whose «Роль» (with
 * the organization's overrides) still lets them see staff.
 */
export function mayUseBotManagerCommands(user: BotManagerCandidate): boolean {
  return botRightsFor(user).managerCommands;
}

/** ROOT and «Администратор» see all people; others follow their «Иерархия». */
export function botManagerSeesAllPeople(user: BotManagerCandidate): boolean {
  return botRightsFor(user).seesAllPeople;
}
