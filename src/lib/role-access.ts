import { hasCapability, isReadOnlyMember } from "@/lib/permission-presets";
import { isManagementRole } from "@/lib/user-roles";

export type RoleAccessActor = {
  role?: string | null;
  isRoot?: boolean | null;
};

// «Баланс и бонусы» открыт линейному сотруднику намеренно: отзыв за
// баллы пишет и повар, и ему важно видеть, сколько за это начислят.
// Сам баланс организации внутри страницы виден только `admin.full`.
// «ИИ-ассистенты и API» — личный ключ со своими правами (2026-12-15);
// общий ключ организации и настройки руководителя там сотруднику не видны.
const STAFF_WEB_ALLOWED_PREFIXES = ["/journals", "/settings/balance", "/settings/api"] as const;

function normalizePathname(pathname: string): string {
  if (!pathname) return "/";
  if (pathname === "/") return pathname;
  return pathname.replace(/\/+$/, "") || "/";
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Разделы, куда `proxy.ts` не пускает линейного сотрудника (кроме
 * разрешённых `STAFF_WEB_ALLOWED_PREFIXES`). Лежит здесь, а не в proxy:
 * тот же список читает меню (`lib/app-nav.ts`) — пункт, ведущий на
 * редирект, показывать нельзя.
 */
export const STAFF_RESTRICTED_WEB_PREFIXES = [
  "/dashboard",
  "/settings",
  "/reports",
  "/plans",
  "/changes",
  "/losses",
  "/batches",
  "/competencies",
  "/capa",
  "/sanpin",
  "/more",
  "/production-control",
  "/home",
  "/monitoring",
] as const;

export function isStaffRestrictedWebPath(pathname: string): boolean {
  const normalized = normalizePathname(pathname);
  return STAFF_RESTRICTED_WEB_PREFIXES.some((prefix) =>
    matchesPrefix(normalized, prefix)
  );
}

export function hasFullWorkspaceAccess(actor: RoleAccessActor): boolean {
  return actor.isRoot === true || isManagementRole(actor.role);
}

/** Партнёр в кабинете клиента: уровень «Просмотр» или «Просмотр и редактирование». */
type PartnerAccessLike = { level?: string | null } | null;

/** Кто действует: роль, ROOT, «Роль» и (на сайте) партнёрский доступ. */
export type WorkspaceActor = RoleAccessActor & {
  permissionPreset?: string | null;
  partnerAccess?: PartnerAccessLike;
};

/**
 * Только смотрит (этап 3, 2026-12-19): наблюдатель, контроль-группа и
 * партнёр с уровнем «Просмотр». ROOT — никогда. Один помощник для кнопок,
 * страниц и маршрутов: кнопку, которую сервер отклонит, не показываем.
 */
export function isReadOnlyViewer(actor: {
  isRoot?: boolean | null;
  permissionPreset?: string | null;
  partnerAccess?: PartnerAccessLike;
}): boolean {
  if (actor.isRoot === true) return false;
  if (isReadOnlyMember(actor)) return true;
  return actor.partnerAccess != null && actor.partnerAccess.level !== "edit";
}

/**
 * Руководство, которое меняет кабинет: полный доступ и не «только
 * смотрит» (`isReadOnlyViewer`) — наблюдатель, контроль-группа и партнёр
 * «на просмотр» читают как руководство (роль сессии `owner`), а кнопок
 * управления и создания не получают (этап 3, 2026-12-19).
 */
export function canManageWorkspace(actor: WorkspaceActor): boolean {
  return hasFullWorkspaceAccess(actor) && !isReadOnlyViewer(actor);
}

/**
 * Руководство, которое ведёт кабинет, а не только смотрит — то же правило,
 * что `canManageWorkspace`. Одно правило для сайта, ключей API, MAX, бота
 * и Mini App (у каналов без сессии партнёрского доступа нет).
 */
export function isWorkspaceManager(actor: WorkspaceActor): boolean {
  return canManageWorkspace(actor);
}

/**
 * «Администратор» организации (определения спецификации 2026-12-18): ROOT
 * (и ROOT в «Войти»), партнёр с правкой в кабинете клиента или «Роль»
 * «Администратор» без режима «только смотрит». Партнёр на просмотр — нет.
 */
export function canAdministerOrganization(
  actor: RoleAccessActor & {
    permissionPreset?: string | null;
    orgPresetOverrides?: Record<string, string[]> | null;
    partnerAccess?: { level?: string | null } | null;
  }
): boolean {
  if (actor.isRoot === true) return true;
  if (actor.partnerAccess) return actor.partnerAccess.level === "edit";
  return hasCapability(actor, "admin.full") && !isReadOnlyMember(actor);
}

/**
 * «Администратор» без партнёра (этап 3): удаление организации, тариф и
 * оплата, анкета компании, партнёрский и консультантский кабинеты.
 * Партнёру (и с правкой) их отклоняет `partner-guard` — значит, и кнопок
 * этих он не видит.
 */
export function canAdministerOrganizationDirectly(
  actor: Parameters<typeof canAdministerOrganization>[0]
): boolean {
  return canAdministerOrganization(actor) && !actor.partnerAccess;
}

export function canAccessWebPath(
  actor: RoleAccessActor,
  pathname: string
): boolean {
  if (hasFullWorkspaceAccess(actor)) return true;
  const normalized = normalizePathname(pathname);
  return STAFF_WEB_ALLOWED_PREFIXES.some((prefix) =>
    matchesPrefix(normalized, prefix)
  );
}

/**
 * Домашний адрес кабинета. Он же «корень» мини-приложения: собственных
 * экранов-дублей у приложения больше нет — оно показывает страницы
 * сайта в своей оболочке (П-3).
 */
export function getWebHomeHref(actor: RoleAccessActor): string {
  // Главная руководства — `/home` (эскиз 2026-10-28); тем, у кого нет
  // `admin.full` (заведующая), она сама отдаёт «Сегодня» / панель контроля.
  return hasFullWorkspaceAccess(actor) ? "/home" : "/journals";
}

export function getBotMiniAppLabel(actor: RoleAccessActor): string {
  return hasFullWorkspaceAccess(actor)
    ? "Открыть кабинет"
    : "Открыть журналы";
}
