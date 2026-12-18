/**
 * Delegated access to the platform panel (/root).
 *
 * The owner is a superadmin (`User.isRoot`) and sees everything. Other people
 * get sections: an SEO specialist — blog and SEO, sales — clients and
 * proposals, support — feedback, and so on (owner's request 2026-10-29).
 * Sections live in `User.platformSections`; presets are just named sets.
 *
 * Access is decided by the request path (pages AND API), so a page or route
 * never has to name its section: `requireRoot()` maps the path through
 * `PLATFORM_RULES`. Pure module — the proxy imports it too.
 */

export const PLATFORM_SECTION_KEYS = [
  "crm",
  "clients",
  "billing",
  "sales",
  "partners",
  "edo",
  "support",
  "assistant",
  "content",
  "seo",
  "translations",
  "monitoring",
] as const;

export type PlatformSectionKey = (typeof PLATFORM_SECTION_KEYS)[number];

/** Who may open a path: a section, only the superadmin, or any panel user. */
/**
 * `administrator` — owner or a person with every section (preset
 * «Администратор»): entering a client's cabinet («Войти»).
 */
export type PlatformGate = PlatformSectionKey | "superadmin" | "administrator" | "self";

export type PlatformSection = {
  key: PlatformSectionKey;
  title: string;
  hint: string;
  /** Where a person with only this section lands. */
  home: string;
};

export const PLATFORM_SECTIONS: readonly PlatformSection[] = [
  { key: "crm", title: "CRM", hint: "Обращения и лиды, переписка, напоминания, почта", home: "/root/crm" },
  { key: "clients", title: "Клиенты", hint: "Список клиентов, карточка, контакты, договор и КП", home: "/root" },
  { key: "billing", title: "Оплаты и тарифы", hint: "Тарифы, счета, отметка оплаты, баллы, реквизиты", home: "/root/tariffs" },
  { key: "sales", title: "Продажи", hint: "КП, рассылки, услуги и заявки, промокоды и акции", home: "/root/proposals" },
  { key: "partners", title: "Партнёры", hint: "Заявки партнёров, клиенты, выплаты", home: "/root/partners" },
  { key: "edo", title: "ЭДО", hint: "Отправка договоров, счетов и УПД через Saby", home: "/root/edo" },
  { key: "support", title: "Обратная связь", hint: "Обращения, отзывы, идеи, NPS", home: "/root/feedback" },
  { key: "assistant", title: "Ассистент", hint: "Журнал вопросов и настройки ассистента", home: "/root/assistant" },
  { key: "content", title: "Блог", hint: "Статьи и их переводы", home: "/root/blog" },
  { key: "seo", title: "SEO и реклама", hint: "Здоровье сайта, позиции, ссылки GoGetLinks, Яндекс Директ", home: "/root/seo" },
  { key: "translations", title: "Переводы", hint: "Каталог переводов ru / en / uz", home: "/root/translations" },
  { key: "monitoring", title: "Мониторинг", hint: "Статус, журналы, аудит, тайминги, ограничитель", home: "/root/status" },
];

export type PlatformPresetKey = "admin" | "sales" | "support" | "seo" | "finance" | "analyst";

export type PlatformPreset = {
  key: PlatformPresetKey;
  title: string;
  hint: string;
  sections: readonly PlatformSectionKey[];
};

export const PLATFORM_PRESETS: readonly PlatformPreset[] = [
  {
    key: "admin",
    title: "Администратор",
    hint: "Все разделы панели. Вход под клиента, удаление организаций и команда — только у владельца.",
    sections: PLATFORM_SECTION_KEYS,
  },
  { key: "sales", title: "Продажи", hint: "CRM, клиенты, КП и рассылки, партнёры, ЭДО", sections: ["crm", "clients", "sales", "partners", "edo"] },
  { key: "support", title: "Поддержка", hint: "Клиенты, обращения и отзывы, ассистент", sections: ["clients", "support", "assistant"] },
  { key: "seo", title: "SEO и контент", hint: "Блог, SEO и реклама, переводы", sections: ["content", "seo", "translations"] },
  { key: "finance", title: "Бухгалтерия", hint: "Клиенты, оплаты и тарифы, ЭДО", sections: ["clients", "billing", "edo"] },
  { key: "analyst", title: "Аналитика", hint: "Клиенты и мониторинг платформы", sections: ["clients", "monitoring"] },
];

type Rule = {
  /** Path pattern; `*` matches exactly one segment. */
  pattern: string;
  gate: PlatformGate;
  /**
   * Shows every client or lead at once (inbox, health, funnel) or reassigns
   * them: a person whose role sees only their own clients («свои») is refused.
   */
  allScope?: true;
  /** Match the path itself only, not its children. */
  exact?: boolean;
  /** Restrict to these HTTP methods (upper case). */
  methods?: readonly string[];
};

/**
 * The most specific rule wins (more segments; a method-bound rule beats a
 * method-free one of the same length). Paths that match nothing are
 * superadmin-only — a new page stays closed until someone classifies it
 * (`platform-access.test.ts` walks every /root page and API route).
 */
export const PLATFORM_RULES: readonly Rule[] = [
  // Clients: the list, the card, contacts, contracts.
  { pattern: "/root", gate: "clients", exact: true },
  { pattern: "/root/organizations", gate: "clients" },
  { pattern: "/root/correspondence", gate: "clients" },
  { pattern: "/api/root/correspondence", gate: "clients" },
  { pattern: "/root/health", gate: "clients", allScope: true },
  // Обмен справочниками кабинетов клиентов (серия D): журнал обменов всех клиентов сразу — как «Здоровье».
  { pattern: "/root/directory-exchange", gate: "clients", allScope: true },
  // Воронка регистраций — про клиентов: продажи и аналитика её видят.
  { pattern: "/root/funnel", gate: "clients", allScope: true },
  // Закрепить клиента за менеджером — тот, кто видит всех (РОП, директор).
  { pattern: "/api/root/organizations/*/manager", gate: "clients", allScope: true },
  { pattern: "/api/root/organizations", gate: "clients" },
  { pattern: "/api/root/organizations/*", gate: "billing", methods: ["PATCH", "PUT"] },
  { pattern: "/api/root/organizations/*", gate: "superadmin", methods: ["DELETE"] },
  { pattern: "/api/root/organizations/*/balance", gate: "billing" },
  // Свои 14 дней организации: продлить, снять отметку, обнулить счётчик — как правка тарифа.
  { pattern: "/api/root/organizations/*/org-trial", gate: "billing" },
  // «Режим работ» (идёт настройка аккаунта) — чекбокс в карточке клиента.
  { pattern: "/api/root/organizations/*/maintenance", gate: "clients" },
  // Реквизиты клиента правятся прямо в карточке (автосохранение).
  { pattern: "/api/root/organizations/*/requisites", gate: "clients" },
  // «Документы клиенту»: счёт — деньги, КП — продажи (договор — в разделе «Клиенты»).
  { pattern: "/api/root/organizations/*/invoices", gate: "billing" },
  { pattern: "/api/root/organizations/*/proposal", gate: "sales" },
  // Новый аккаунт клиента с паролем и новый пароль сотруднику клиента — только суперадмин.
  { pattern: "/root/organizations/new", gate: "superadmin" },
  { pattern: "/api/root/accounts", gate: "superadmin" },
  { pattern: "/api/root/organizations/*/employees/*/password", gate: "superadmin" },
  // Инструменты аккаунтов (2026-12-11): отправить вход, клонировать организацию,
  // передать владение — тоже только суперадмин.
  { pattern: "/api/root/organizations/*/employees/*/login-access", gate: "superadmin" },
  { pattern: "/api/root/organizations/*/clone", gate: "superadmin" },
  { pattern: "/api/root/organizations/*/owner", gate: "superadmin" },
  // «Сбросить» кабинет показа и «Перевести в рабочий» личную демо (account-tools-2026-12-11, PR2).
  { pattern: "/api/root/organizations/*/reset", gate: "superadmin" },
  { pattern: "/api/root/organizations/*/convert-demo", gate: "superadmin" },

  // Money.
  { pattern: "/root/tariffs", gate: "billing" },
  { pattern: "/root/requisites", gate: "billing" },
  // Счета по ИНН без регистрации — отметка оплаты, как в карточке клиента.
  { pattern: "/root/invoices", gate: "billing" },
  { pattern: "/root/orders", gate: "billing" },
  { pattern: "/root/sber", gate: "billing" },
  { pattern: "/api/root/sber", gate: "billing" },
  // Табель и выплаты сотрудникам платформы — только владелец.
  { pattern: "/root/timesheet", gate: "superadmin" },
  { pattern: "/api/root/timesheet", gate: "superadmin" },
  { pattern: "/api/root/tariffs", gate: "billing" },
  { pattern: "/api/root/legal-requisites", gate: "billing" },
  { pattern: "/api/root/orders", gate: "billing" },
  { pattern: "/api/root/billing-period", gate: "billing" },
  { pattern: "/api/root/lifetime-discounts", gate: "billing" },

  // CRM — all inquiries in one place. The company inbox, its filters and
  // mailbox settings are not «own clients»: whole-team scope only; mailbox
  // credentials — owner only.
  { pattern: "/root/crm", gate: "crm" },
  { pattern: "/api/root/crm", gate: "crm" },
  { pattern: "/root/crm/mail", gate: "crm", allScope: true },
  { pattern: "/api/root/crm/mailboxes", gate: "crm", allScope: true },
  { pattern: "/api/root/crm/mailboxes", gate: "superadmin", methods: ["POST", "PUT", "DELETE"] },
  { pattern: "/api/root/crm/filtered", gate: "crm", allScope: true },
  { pattern: "/api/root/crm/rules", gate: "crm", allScope: true },
  // Настройки сценария «пробный и оплата»: кому задачи, кто согласует скидку.
  { pattern: "/api/root/crm/tasks/settings", gate: "crm", allScope: true },
  // Автоворонка (настройки и прогноз на неделю по всем клиентам) — тем, кто видит всех.
  { pattern: "/root/crm/automation", gate: "crm", allScope: true },
  // Авито: объявления, баланс и кому слать уведомления — команде целиком; менять получателей — владелец.
  { pattern: "/root/crm/avito", gate: "crm", allScope: true },
  { pattern: "/api/root/crm/avito", gate: "crm", allScope: true },
  { pattern: "/api/root/crm/avito", gate: "superadmin", methods: ["PUT"] },

  { pattern: "/root/sms", gate: "superadmin" },
  { pattern: "/api/root/sms", gate: "superadmin" },
  // Sales.
  { pattern: "/root/proposals", gate: "sales" },
  { pattern: "/root/mailing", gate: "sales" },
  { pattern: "/root/services", gate: "sales" },
  { pattern: "/root/service-requests", gate: "sales" },
  { pattern: "/root/blank-downloads", gate: "sales" },
  { pattern: "/root/promotions", gate: "sales" },
  { pattern: "/root/promo-codes", gate: "sales" },
  { pattern: "/root/ad-campaigns", gate: "sales" },
  { pattern: "/api/root/ad-studio", gate: "sales", methods: ["GET"] },
  { pattern: "/api/root/ad-studio", gate: "superadmin", methods: ["POST"] },
  { pattern: "/api/root/proposals", gate: "sales" },
  { pattern: "/api/root/mailing", gate: "sales" },
  // ИИ-сводка администратору: выручка всей платформы, уходит пользователям root — только владельцу.
  { pattern: "/api/root/mailing/ai-digest", gate: "superadmin" },
  { pattern: "/api/root/services", gate: "sales" },
  { pattern: "/api/root/service-requests", gate: "sales" },
  // Ключи СДЭК (блок в «Заявках на услуги») — секреты, только владелец.
  { pattern: "/api/root/cdek-settings", gate: "superadmin" },
  // Оборудование ВИП: отправки СДЭК, реестр устройств, аренда — «Продажи»;
  // цены, отправитель и вебхук СДЭК — только владелец.
  { pattern: "/root/equipment", gate: "sales" },
  { pattern: "/api/root/equipment", gate: "sales" },
  { pattern: "/api/root/equipment/settings", gate: "superadmin" },
  { pattern: "/api/root/promotions", gate: "sales" },
  { pattern: "/api/root/promo-codes", gate: "sales" },
  { pattern: "/api/root/seed-demo-org", gate: "sales" },
  // Демо-организации брендов (#544) — как создание аккаунта: только владелец платформы.
  { pattern: "/api/root/demo-brands", gate: "superadmin" },

  { pattern: "/root/partners", gate: "partners" },
  { pattern: "/api/root/partners", gate: "partners" },

  { pattern: "/root/edo", gate: "edo" },
  { pattern: "/api/root/edo", gate: "edo" },

  // Voice of the customer.
  { pattern: "/root/feedback", gate: "support" },
  { pattern: "/root/reviews", gate: "support" },
  { pattern: "/root/ideas", gate: "support" },
  { pattern: "/root/nps", gate: "support" },
  { pattern: "/api/root/feedback", gate: "support" },
  { pattern: "/api/root/support", gate: "support" },
  { pattern: "/api/root/reviews", gate: "support" },
  { pattern: "/api/root/ideas", gate: "support" },
  { pattern: "/api/root/nps", gate: "support" },

  { pattern: "/root/assistant", gate: "assistant" },
  { pattern: "/api/root/assistant-integration", gate: "assistant" },

  // Site.
  { pattern: "/root/blog", gate: "content" },
  { pattern: "/api/root/articles", gate: "content" },
  // СММ: посты в канал MAX.
  { pattern: "/root/max-channel", gate: "content" },
  { pattern: "/api/root/max-channel", gate: "content" },
  // Видео о сервисе (вкладка в СММ): правка и публикация — «Контент»; токен агента и доступ к YouTube — только владелец.
  { pattern: "/api/root/weekly-video", gate: "content" },
  { pattern: "/api/root/weekly-video/agent-config", gate: "superadmin" },
  { pattern: "/api/root/weekly-video/youtube", gate: "superadmin" },
  { pattern: "/root/seo", gate: "seo" },
  { pattern: "/root/yandex-direct", gate: "seo" },
  // Вкладка «Запросы» в /root/seo: выгрузка поисковых запросов.
  { pattern: "/api/root/seo", gate: "seo" },
  { pattern: "/api/root/seo-health", gate: "seo" },
  { pattern: "/api/root/topvisor", gate: "seo" },
  { pattern: "/api/root/yandex-direct/campaigns", gate: "superadmin", methods: ["POST"] },
  { pattern: "/api/root/yandex-direct", gate: "seo" },
  { pattern: "/api/root/gogetlinks/account", gate: "superadmin", methods: ["POST", "PUT", "DELETE"] },
  { pattern: "/api/root/gogetlinks", gate: "seo" },
  { pattern: "/root/translations", gate: "translations" },

  // Platform health.
  { pattern: "/root/status", gate: "monitoring" },
  { pattern: "/root/telegram-logs", gate: "monitoring" },
  { pattern: "/root/audit", gate: "monitoring" },
  { pattern: "/root/audit-impersonations", gate: "monitoring" },
  { pattern: "/root/timings", gate: "monitoring" },
  { pattern: "/root/page-limit", gate: "monitoring" },
  { pattern: "/api/root/status", gate: "monitoring" },
  // Письма сайта на примерах и «Прислать мне» (21.11.2026).
  { pattern: "/root/emails", gate: "monitoring" },
  { pattern: "/api/root/emails", gate: "monitoring" },

  // Owner only: who has access, impersonation, bot setup.
  { pattern: "/root/team", gate: "superadmin" },
  { pattern: "/api/root/team", gate: "superadmin" },
  // Назначить переводчика = открыть ему вкладку «Переводы» панели (2026-11-09).
  { pattern: "/api/root/translators", gate: "superadmin" },
  // «Войти» в кабинет клиента — владелец и администратор (2026-11-09).
  { pattern: "/api/root/impersonate", gate: "administrator" },
  { pattern: "/api/root/telegram", gate: "superadmin" },
  // Образцы писем обмена справочниками себе на почту (карточка в «Рассылке»).
  { pattern: "/api/root/directory-exchange", gate: "superadmin" },

  // Personal settings (own sending mailbox) — every panel user.
  { pattern: "/root/me", gate: "self" },
  { pattern: "/api/root/me", gate: "self" },
];

function segments(path: string): string[] {
  return path.split("?")[0].split("/").filter(Boolean);
}

function ruleMatches(rule: Rule, pathSegments: string[], method: string): boolean {
  if (rule.methods && !rule.methods.includes(method)) return false;
  const pattern = segments(rule.pattern);
  if (rule.exact ? pattern.length !== pathSegments.length : pattern.length > pathSegments.length) return false;
  return pattern.every((part, index) => part === "*" || part === pathSegments[index]);
}

export function isPlatformPath(path: string): boolean {
  const parts = segments(path);
  return parts[0] === "root" || (parts[0] === "api" && parts[1] === "root");
}

/** The most specific rule for a path, or null when no rule matches. */
export function matchPlatformRule(path: string, method = "GET"): Rule | null {
  const parts = segments(path);
  const verb = method.toUpperCase();
  let best: { rule: Rule; score: number } | null = null;
  for (const rule of PLATFORM_RULES) {
    if (!ruleMatches(rule, parts, verb)) continue;
    const score = segments(rule.pattern).length * 2 + (rule.methods ? 1 : 0);
    if (!best || score > best.score) best = { rule, score };
  }
  return best ? best.rule : null;
}

/** Gate for a /root or /api/root path; null for anything outside the panel. */
export function platformGateFor(path: string, method = "GET"): PlatformGate | null {
  if (!isPlatformPath(path)) return null;
  return matchPlatformRule(path, method)?.gate ?? "superadmin";
}

/** Known section keys only, de-duplicated, in registry order. */
export function normalizePlatformSections(value: unknown): PlatformSectionKey[] {
  if (!Array.isArray(value)) return [];
  const wanted = new Set(value.filter((item): item is string => typeof item === "string"));
  return PLATFORM_SECTION_KEYS.filter((key) => wanted.has(key));
}

/**
 * Разделы, которые у человека есть на деле: выданные владельцем плюс
 * «Переводы» у переводчика (`User.canEditTranslations`) — переводы
 * интерфейса живут вкладкой панели (владелец, 2026-11-09).
 */
export function effectivePlatformSections(user: { platformSections?: unknown; canEditTranslations?: boolean | null }): PlatformSectionKey[] {
  const granted = normalizePlatformSections(user.platformSections);
  return user.canEditTranslations === true ? normalizePlatformSections([...granted, "translations"]) : granted;
}

/**
 * Редактор переводов интерфейса: владелец, переводчик или человек с
 * разделом «Переводы»; выключенным и архивным — нет.
 */
export function canUseTranslationEditor(user: {
  isRoot: boolean;
  canEditTranslations: boolean;
  platformSections: unknown;
  isActive: boolean;
  archivedAt: Date | null;
}): boolean {
  if (!user.isActive || user.archivedAt) return false;
  return user.isRoot || effectivePlatformSections(user).includes("translations");
}

/** Охват данных роли: все клиенты и лиды или только закреплённые (+ свободные лиды). */
export type PlatformScope = "all" | "own";

export function normalizePlatformScope(value: unknown): PlatformScope {
  return value === "own" ? "own" : "all";
}

export type PlatformViewer = {
  /**
   * Everything, including team, impersonation, deletion: the owner
   * (`User.isRoot`) and a platform administrator — every section with the
   * «all clients» scope (owner's request 2026-11-09: «всё как у владельца»).
   */
  superadmin: boolean;
  /** Only `User.isRoot` — for the «Владелец платформы» label. */
  owner?: boolean;
  sections: readonly PlatformSectionKey[];
  /** Охват из роли; нет роли («свой набор») или владелец — «all». */
  scope?: PlatformScope;
};

export function hasPlatformPanel(viewer: PlatformViewer): boolean {
  return viewer.superadmin || viewer.sections.length > 0;
}

export function canUsePlatformSection(viewer: PlatformViewer, section: PlatformSectionKey): boolean {
  return viewer.superadmin || viewer.sections.includes(section);
}

export function canAccessPlatformPath(viewer: PlatformViewer, path: string, method = "GET"): boolean {
  const gate = platformGateFor(path, method);
  if (gate === null) return false;
  if (viewer.superadmin) return true;
  if (gate === "superadmin") return false;
  if (gate === "administrator") return canEnterClientCabinets(viewer);
  if (gate === "self") return viewer.sections.length > 0;
  if (!viewer.sections.includes(gate)) return false;
  if (viewer.scope === "own" && matchPlatformRule(path, method)?.allScope) return false;
  return true;
}

/** Что в адресе — конкретный клиент или лид: для охвата «свои» его надо проверить. */
export type ScopedTarget = { kind: "organization" | "contact"; id: string };

export function scopedTargetOf(path: string): ScopedTarget | null {
  const parts = segments(path);
  const rest = parts[0] === "api" ? parts.slice(2) : parts.slice(1);
  if (!(parts[0] === "root" || (parts[0] === "api" && parts[1] === "root"))) return null;
  if (rest[0] === "organizations" && rest[1]) return { kind: "organization", id: rest[1] };
  if (rest[0] === "crm" && rest[1] === "contacts" && rest[2]) return { kind: "contact", id: rest[2] };
  return null;
}

/** Landing page for a delegated user: the first section they have. */
export function platformHomeHref(viewer: PlatformViewer): string {
  if (viewer.superadmin) return "/root";
  const first = PLATFORM_SECTIONS.find((section) => viewer.sections.includes(section.key));
  return first ? first.home : "/root/me";
}

/**
 * Вход в панель из кабинета, мини-приложения и письма о доступе: обновляет
 * разделы в сессии и открывает вкладку (`src/app/api/me/platform-panel`).
 */
export const PLATFORM_PANEL_ENTRY = "/api/me/platform-panel";

/** Ссылка на вход в панель; `next` — вкладка, которую открыть, если она человеку доступна. */
export function platformEntryHref(next?: string | null): string {
  return next ? `${PLATFORM_PANEL_ENTRY}?next=${encodeURIComponent(next)}` : PLATFORM_PANEL_ENTRY;
}

/** Страница панели (`/root…`): не API, не чужой адрес, без `.` и `..` в пути. */
function isPanelPage(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return false;
  const parts = segments(path);
  return parts[0] === "root" && parts.every((part) => !/^(?:\.|%2e){1,2}$/i.test(part));
}

/**
 * Куда ведёт вход в панель: на `next`, если это страница панели, которую
 * человеку можно открыть, иначе — на его первую вкладку.
 */
export function platformEntryTarget(viewer: PlatformViewer, next?: string | null): string {
  return next && isPanelPage(next) && canAccessPlatformPath(viewer, next) ? next : platformHomeHref(viewer);
}

/** Preset whose sections equal the given set, else null («Свой набор»). */
export function matchPlatformPreset(sections: readonly PlatformSectionKey[]): PlatformPresetKey | null {
  const set = new Set(sections);
  const preset = PLATFORM_PRESETS.find(
    (item) => item.sections.length === set.size && item.sections.every((key) => set.has(key)),
  );
  return preset ? preset.key : null;
}

/**
 * «Администратор платформы» для служебных уведомлений: владелец (`isRoot`)
 * или человек с полным набором разделов (пресет «Администратор»). Им идут
 * регистрации, оплаты, обращения и сбои — на почту и в Telegram.
 */
export function isPlatformAdministrator(user: { isRoot: boolean; platformSections: readonly string[] }): boolean {
  return user.isRoot || isFullSectionSet(user.platformSections);
}

function isFullSectionSet(sections: readonly string[]): boolean {
  return PLATFORM_SECTION_KEYS.every((key) => sections.includes(key));
}

/**
 * Команда поддержки (2026-11-23): владелец, администратор платформы или
 * человек с разделом «Обратная связь» — им всплывашка и колокольчик о каждом
 * обращении и сообщении чата. Та же аудитория, что `support` у уведомлений.
 */
export function isSupportStaff(isRoot: boolean, sections: readonly string[]): boolean {
  return isPlatformAdministrator({ isRoot, platformSections: sections }) || sections.includes("support");
}

/**
 * Кнопка «Войти» в кабинет клиента: владелец или администратор платформы
 * (все разделы и охват «все клиенты» — с охватом «свои» в чужой кабинет не пускаем).
 */
export function canEnterClientCabinets(viewer: PlatformViewer): boolean {
  return viewer.superadmin || (isFullSectionSet(viewer.sections) && viewer.scope !== "own");
}

/**
 * То же по записи человека из БД — одна проверка для панели и для claim
 * «Войти» в сессии (`auth.ts`): разделы считаются как в панели, с
 * «Переводами» переводчика (`effectivePlatformSections`), охват — из роли.
 * Раньше сессия смотрела на сырые `platformSections`, и администратор,
 * которому «Переводы» даны флажком переводчика, видел «Войти», но после
 * входа оказывался в своей организации.
 */
export function canEnterClientCabinetsAsUser(user: {
  isRoot?: boolean | null;
  platformSections?: unknown;
  canEditTranslations?: boolean | null;
  isActive?: boolean | null;
  archivedAt?: Date | null;
  platformRole?: { scope?: unknown } | null;
}): boolean {
  if (user.isRoot === true) return true;
  if (user.isActive === false || user.archivedAt) return false;
  return canEnterClientCabinets({
    superadmin: false,
    sections: effectivePlatformSections(user),
    scope: normalizePlatformScope(user.platformRole?.scope),
  });
}

/**
 * То же по JWT-токену (proxy, перевыпуск cookie): `actingAsOrganizationId`
 * действует только у владельца и администратора. Разделы в токене
 * перечитываются из БД на каждом обновлении сессии.
 */
export function canImpersonateFromToken(token: { isRoot?: unknown; platformSections?: unknown }): boolean {
  return token.isRoot === true || isFullSectionSet(normalizePlatformSections(token.platformSections));
}
