/**
 * Pure client/server-safe role resolver for the Telegram Mini App shell.
 *
 * Режим и плитки — только по «Роли» сессии (решение 5 владельца,
 * 2026-12-18): `isWorkspaceManager`, `isReadOnlyMember` и права пресета.
 * «Права доступа» и голая роль из базы режим больше не решают. Плитки
 * ведут только туда, куда пустят proxy и сама страница, — иначе человека
 * перекидывает обратно (`?denied=`), и это выглядит как перезагрузка.
 */

import { miniHomeHref, type MiniNavActor } from "@/app/mini/_lib/nav-items";
import { hasCapability, isReadOnlyMember } from "@/lib/permission-presets";
import { isWorkspaceManager } from "@/lib/role-access";

export type MiniRoleKind = "manager" | "supervisor" | "staff" | "readonly";

export type MiniRoleGroup = "manager" | "staff";

/**
 * Режим данных приложения: `manager` — сводка и сверка всей организации,
 * `staff` — свои задачи, `readonly` — только смотреть.
 */
export type MiniRoleMode = "manager" | "staff" | "readonly";

export type MiniQuickActionIcon =
  | "ClipboardList"
  | "CheckSquare"
  | "Users"
  | "FileBarChart2"
  | "LayoutDashboard"
  | "CalendarCheck"
  | "UserRound";

export type MiniQuickActionId =
  | "todayJournals"
  | "verifications"
  | "staff"
  | "reports"
  | "controlBoard"
  | "myTasks"
  | "journals"
  | "profile";

export type MiniQuickAction = {
  id: MiniQuickActionId;
  href: string;
  labelKey: MiniQuickActionId;
  icon: MiniQuickActionIcon;
};

export type ResolvedMiniRole = {
  kind: MiniRoleKind;
  group: MiniRoleGroup;
  mode: MiniRoleMode;
  homeHref: string;
  quickActions: MiniQuickAction[];
};

const ACTION_TODAY_JOURNALS: MiniQuickAction = {
  id: "todayJournals",
  href: "/journals",
  labelKey: "todayJournals",
  icon: "ClipboardList",
};

const ACTION_VERIFICATIONS: MiniQuickAction = {
  id: "verifications",
  href: "/verifications",
  labelKey: "verifications",
  icon: "CheckSquare",
};

const ACTION_MANAGER_STAFF: MiniQuickAction = {
  id: "staff",
  href: "/settings/users",
  labelKey: "staff",
  icon: "Users",
};

const ACTION_SUPERVISOR_STAFF: MiniQuickAction = {
  id: "staff",
  href: "/team",
  labelKey: "staff",
  icon: "Users",
};

const ACTION_REPORTS: MiniQuickAction = {
  id: "reports",
  href: "/reports",
  labelKey: "reports",
  icon: "FileBarChart2",
};

const ACTION_CONTROL_BOARD: MiniQuickAction = {
  id: "controlBoard",
  href: "/control-board",
  labelKey: "controlBoard",
  icon: "LayoutDashboard",
};

const ACTION_MY_TASKS: MiniQuickAction = {
  id: "myTasks",
  href: "/mini/today",
  labelKey: "myTasks",
  icon: "CalendarCheck",
};

const ACTION_JOURNALS: MiniQuickAction = {
  id: "journals",
  href: "/journals",
  labelKey: "journals",
  icon: "ClipboardList",
};

const ACTION_PROFILE: MiniQuickAction = {
  id: "profile",
  href: "/mini/me",
  labelKey: "profile",
  icon: "UserRound",
};

/**
 * Единственный источник режима мини-приложения: /api/mini/session,
 * /api/mini/home, вход по телефону, оболочка и профиль.
 *
 * Вид (`kind`) и режим (`mode`) решаются отдельно:
 *   • руководство, которое ведёт кабинет и видит журналы, — `manager`;
 *   • проверяющий (заведующая, контроль-группа) — `supervisor`: доска
 *     контроля и проверки, которые сервер им разрешает;
 *   • линейный сотрудник — `staff`; кто только смотрит и не проверяет —
 *     `readonly`.
 * Режим: `manager` — тем, кто ведёт кабинет (заведующая тоже), `readonly`
 * — «Наблюдателю» и «Контроль-группе», остальным — `staff`.
 */
export function resolveMiniRole(actor: MiniNavActor | null): ResolvedMiniRole {
  if (!actor) {
    return {
      kind: "readonly",
      group: "staff",
      mode: "readonly",
      homeHref: "/mini/today",
      quickActions: [ACTION_MY_TASKS, ACTION_PROFILE],
    };
  }

  const homeHref = miniHomeHref(actor);
  const readOnly = isReadOnlyMember(actor);
  const managesWorkspace = isWorkspaceManager(actor);
  const canViewJournals = hasCapability(actor, "journals.view");
  // Страницы /verifications и /control-board пускают по `tasks.verify`.
  const canVerify = hasCapability(actor, "tasks.verify");
  const mode: MiniRoleMode = managesWorkspace ? "manager" : readOnly ? "readonly" : "staff";

  if (managesWorkspace && canViewJournals) {
    const quickActions: MiniQuickAction[] = [ACTION_TODAY_JOURNALS];
    if (canVerify) quickActions.push(ACTION_VERIFICATIONS);
    // /settings/users и /reports: proxy и страница — только руководству.
    quickActions.push(ACTION_MANAGER_STAFF, ACTION_REPORTS);
    return { kind: "manager", group: "manager", mode, homeHref, quickActions };
  }

  if (canVerify) {
    const quickActions: MiniQuickAction[] = [ACTION_CONTROL_BOARD, ACTION_VERIFICATIONS];
    // «Команда» целиком — руководству, которое ведёт кабинет (заведующая);
    // контроль-группа проверяет, но людьми не управляет.
    if (managesWorkspace) quickActions.push(ACTION_SUPERVISOR_STAFF);
    return { kind: "supervisor", group: "manager", mode, homeHref, quickActions };
  }

  if (!readOnly) {
    const quickActions: MiniQuickAction[] = [ACTION_MY_TASKS];
    if (canViewJournals) quickActions.push(ACTION_JOURNALS);
    quickActions.push(ACTION_PROFILE);
    return { kind: "staff", group: "staff", mode, homeHref, quickActions };
  }

  return {
    kind: "readonly",
    group: "staff",
    mode,
    homeHref,
    quickActions: [canViewJournals ? ACTION_JOURNALS : ACTION_MY_TASKS, ACTION_PROFILE],
  };
}
