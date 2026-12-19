import { NAV_SECTIONS, sectionForPath, type NavSectionKey } from "@/lib/app-nav";
import { isMutatingMethod } from "@/lib/partners/access-guard";
import { CONTROL_GROUP_PRESET, OBSERVER_PRESET } from "@/lib/permission-presets";
import { getWebHomeHref, type RoleAccessActor } from "@/lib/role-access";

/**
 * «Наблюдатель» (владелец, 2026-12-16): «без возможности изменений, с выбором
 * списка разделов сайта, которые он видит» — для роли целиком
 * (`Organization.observerSections`) или конкретного человека
 * (`User.observerSections`). Чистые правила для proxy (edge-слой по claim'у
 * токена), второго рубежа в `getServerSession` и меню.
 *
 *   • любой изменяющий запрос — 403, кроме своего аккаунта (пароль, язык,
 *     уведомления, привязка Telegram, вход и выход);
 *   • страница чужого раздела и общая главная `/home` — переход на первый
 *     свой раздел;
 *   • свои страницы и страницы без раздела не закрываются (у них свои
 *     проверки).
 */

export const OBSERVER_DEFAULT_SECTIONS: readonly NavSectionKey[] = ["journals", "productionControl", "monitoring"];

export const OBSERVER_READ_ONLY_ERROR = "Наблюдатель только смотрит — изменения недоступны";
export const OBSERVER_READ_ONLY_CODE = "observer_read_only";

/** Свой аккаунт наблюдатель меняет сам. */
export const OBSERVER_WRITE_ALLOWLIST = [
  "/api/auth",
  "/api/me",
  "/api/profile/locale",
  "/api/security",
  "/api/webauthn",
  "/api/notifications",
  "/api/support",
  "/api/feedback",
  "/api/nps",
  "/api/mini/session",
  "/api/mini/login",
  "/api/mini/link-telegram",
  "/api/mini/link-telegram-phone",
  "/api/mini/unlink-tg",
  // Своё устройство: пуш-уведомления приложения и отметка офлайн-режима.
  "/api/mobile/devices",
  "/api/offline/heartbeat",
  // Удалить свой аккаунт (2026-12-17). Анкета компании (/api/profile/complete)
  // переписывает организацию — она закрыта.
  "/api/account/delete",
  // Свой телефон для входа (этап 3, P3-R23) — как у контроль-группы.
  "/api/users/me",
] as const;

/**
 * Страницы своего аккаунта — открыты при любом наборе разделов. «Телефон» —
 * свой номер для входа (этап 3, P3-R23): POST /api/users/me/phone в
 * `OBSERVER_WRITE_ALLOWLIST`.
 */
const OBSERVER_PERSONAL_PAGES = ["/settings/security", "/settings/notifications", "/settings/phone"] as const;

/** Корень раздела для наблюдателя, где первая вкладка — не лучший вход. */
const SECTION_HOME_OVERRIDES: Partial<Record<NavSectionKey, string>> = {
  journals: "/journals",
  staff: "/team",
};

const KNOWN_SECTIONS: ReadonlySet<string> = new Set(NAV_SECTIONS.map((section) => section.key));

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function normalize(pathname: string): string {
  const clean = (pathname || "/").split(/[?#]/)[0];
  return clean.length > 1 ? clean.replace(/\/+$/, "") : clean;
}

/** Разделы из JSON: только известные, без повторов; пусто — `null`. */
export function parseObserverSections(raw: unknown): NavSectionKey[] | null {
  if (!Array.isArray(raw)) return null;
  const sections: NavSectionKey[] = [];
  for (const value of raw) {
    if (typeof value !== "string" || !KNOWN_SECTIONS.has(value)) continue;
    if (!sections.includes(value as NavSectionKey)) sections.push(value as NavSectionKey);
  }
  return sections.length > 0 ? sections : null;
}

/** Выбор разделов у человека: свои разделы или `null` — как у роли. */
export type ObserverSectionsChoice = NavSectionKey[] | null;

/** Все разделы меню — варианты выбора для наблюдателя, в порядке меню. */
export const OBSERVER_SECTION_KEYS: readonly NavSectionKey[] = NAV_SECTIONS.map((section) => section.key);

/** Разделы из формы: только известные ключи и хотя бы один; иначе — null (отказ). */
export function observerSectionsInput(raw: unknown): NavSectionKey[] | null {
  if (!Array.isArray(raw) || raw.some((value) => typeof value !== "string" || !KNOWN_SECTIONS.has(value))) {
    return null;
  }
  return parseObserverSections(raw);
}

/**
 * Что ещё меняется у человека при смене роли: стал наблюдателем — свои
 * разделы (null — как у роли; не прислали — не трогаем) и QR выключен
 * (журналы он не заполняет); перестал — свои разделы стёрты. Контроль-группа
 * тоже сама не заполняет (2026-12-18): QR выключен. Ушёл из тех, кто только
 * смотрит, к остальным ролям — QR обратно.
 */
export function observerPresetEffects(input: {
  from: string | null;
  to: string | null;
  sections?: NavSectionKey[] | null;
}): { observerSections?: NavSectionKey[] | null; qrAccess?: boolean } {
  if (input.to === OBSERVER_PRESET) {
    return { ...(input.sections !== undefined ? { observerSections: input.sections } : {}), qrAccess: false };
  }
  const effects: { observerSections?: NavSectionKey[] | null; qrAccess?: boolean } = {};
  if (input.from === OBSERVER_PRESET) effects.observerSections = null;
  if (input.to === CONTROL_GROUP_PRESET) effects.qrAccess = false;
  else if (input.from === OBSERVER_PRESET || input.from === CONTROL_GROUP_PRESET) effects.qrAccess = true;
  return effects;
}

/** Разделы наблюдателя: свои → роли → по умолчанию. */
export function resolveObserverSections(userRaw: unknown, orgRaw: unknown): NavSectionKey[] {
  return parseObserverSections(userRaw) ?? parseObserverSections(orgRaw) ?? [...OBSERVER_DEFAULT_SECTIONS];
}

/**
 * Разделы наблюдателя для сессии и токена: null — не наблюдатель. ROOT и
 * тот, кто вошёл «как руководство» (партнёр в кабинете клиента,
 * администратор платформы по «Войти»), наблюдателем не считаются.
 */
export function sessionObserverSections(input: {
  permissionPreset?: string | null;
  isRoot?: boolean | null;
  elevated?: boolean;
  userSections: unknown;
  orgSections: unknown;
}): NavSectionKey[] | null {
  if (input.isRoot === true || input.elevated === true || input.permissionPreset !== OBSERVER_PRESET) return null;
  return resolveObserverSections(input.userSections, input.orgSections);
}

function sectionHome(section: NavSectionKey): string {
  return SECTION_HOME_OVERRIDES[section] ?? NAV_SECTIONS.find((item) => item.key === section)?.tabs[0]?.href ?? "/journals";
}

function effectiveSections(sections: readonly NavSectionKey[]): readonly NavSectionKey[] {
  return sections.length > 0 ? sections : OBSERVER_DEFAULT_SECTIONS;
}

/** Куда вести наблюдателя: корень первого его раздела (никогда не `/home`). */
export function observerHomeHref(sections: readonly NavSectionKey[]): string {
  return sectionHome(effectiveSections(sections)[0]);
}

/**
 * «Домой» кабинета у рамки раздела и логотипа в шапке (2026-12-17):
 * наблюдателю — сразу первый его раздел, без лишнего перехода через
 * `/home`; остальным — как раньше.
 */
export function cabinetHomeHref(user: RoleAccessActor, observerSections: readonly NavSectionKey[] | null): string {
  return observerSections ? observerHomeHref(observerSections) : getWebHomeHref(user);
}

/** Запись отклонена потому, что человек — наблюдатель (403 `observer_read_only`). */
export function observerRefusalFrom(status: number, body: unknown): boolean {
  return readOnlyRefusalFrom(status, body, [OBSERVER_READ_ONLY_CODE]);
}

/**
 * Запись отклонена потому, что человек только смотрит (этап 3, AC17): 403 с
 * одним из кодов `codes` — `observer_read_only`, `control_group_read_only`
 * или `partner_access_denied` (партнёр «на просмотр»).
 */
export function readOnlyRefusalFrom(status: number, body: unknown, codes: readonly string[]): boolean {
  if (status !== 403 || typeof body !== "object" || body === null) return false;
  const code = (body as { code?: unknown }).code;
  return typeof code === "string" && codes.includes(code);
}

/** Путь лежит в одном из разделов наблюдателя. */
export function observerSectionAllowsPath(sections: readonly NavSectionKey[], pathname: string): boolean {
  const owner = sectionForPath(normalize(pathname));
  return owner !== null && sections.includes(owner.section);
}

export type ObserverRequestVerdict =
  | { action: "allow" }
  | { action: "deny"; status: 403; error: string; code: string }
  | { action: "redirect"; location: string };

export function evaluateObserverRequest(input: {
  method: string;
  pathname: string;
  sections: readonly NavSectionKey[];
}): ObserverRequestVerdict {
  const pathname = normalize(input.pathname);
  if (isMutatingMethod(input.method)) {
    if (OBSERVER_WRITE_ALLOWLIST.some((prefix) => matchesPrefix(pathname, prefix))) return { action: "allow" };
    return { action: "deny", status: 403, error: OBSERVER_READ_ONLY_ERROR, code: OBSERVER_READ_ONLY_CODE };
  }
  if (matchesPrefix(pathname, "/api")) return { action: "allow" };
  if (OBSERVER_PERSONAL_PAGES.some((prefix) => matchesPrefix(pathname, prefix))) return { action: "allow" };
  const sections = effectiveSections(input.sections);
  if (pathname === "/home") return { action: "redirect", location: observerHomeHref(sections) };
  const owner = sectionForPath(pathname);
  if (owner && !sections.includes(owner.section)) {
    return { action: "redirect", location: observerHomeHref(sections) };
  }
  return { action: "allow" };
}
