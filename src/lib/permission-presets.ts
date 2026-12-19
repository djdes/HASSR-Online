/**
 * Permission presets — конкретные роли + capabilities для UI-gating и
 * terminology. Только "admin" видит интерфейс журналов как журналов;
 * остальные пресеты скрывают слово «журнал» и показывают «задача».
 *
 * Заведующая (head_chef) — особый пресет: ведёт работу кабинета
 * (сотрудники ниже руководителя, ответственные, настройки журналов и
 * задач, участки, оборудование, продукция) и проверяет выполненное, но
 * без галочки НЕ видит /journals списком и не использует терминологию
 * «журналов». Реквизиты, оплата, ключи API и подключения — у
 * «Администратора» (этап 3, AC16).
 *
 * Контроль-группа (control_group) — смотрит и подтверждает, назначает
 * задачи в пределах своей «Иерархии», но сама не заполняет. Выставляется
 * только явно (из роли не выводится).
 */

export type PermissionPreset =
  | "admin"
  | "head_chef"
  | "control_group"
  | "observer"
  | "cook"
  | "waiter"
  | "seller"
  | "cashier"
  | "cleaner";

/**
 * Все пресеты в порядке показа. Единственный источник списка: его читают
 * `/api/settings/role-presets`, `/settings/role-presets`, окно доступа
 * сотрудника и `POST /api/staff/[id]/preset`.
 */
export const ALL_PRESETS = [
  "admin",
  "head_chef",
  "control_group",
  "observer",
  "cook",
  "waiter",
  "seller",
  "cashier",
  "cleaner",
] as const satisfies readonly PermissionPreset[];

/**
 * «Наблюдатель» (2026-12-16): только смотрит — видит выбранные разделы
 * сайта (`lib/observer-access.ts`), ничего не меняет и не заполняет.
 * Выставляется только явно (из роли не выводится).
 */
export const OBSERVER_PRESET = "observer" as const;
/** Контроль-группа: смотрит, подтверждает и назначает, сама не заполняет. */
export const CONTROL_GROUP_PRESET = "control_group" as const;

/**
 * Capability tokens — что юзер может делать. UI и API проверяют через
 * `hasCapability(user, capability)`.
 */
export type Capability =
  /** Видеть и заходить в /dashboard и /journals/* */
  | "journals.view"
  /** Создавать/редактировать журнал-документы */
  | "journals.manage"
  /** Видеть список сотрудников + редактировать их */
  | "staff.manage"
  /** Видеть список сотрудников (read-only) */
  | "staff.view"
  /** Видеть verification-страницу (заведующая проверяет задачи) */
  | "tasks.verify"
  /**
   * Назначать задачи сотрудникам (`POST /api/journal-task-claims/assign`).
   * Без `admin.full` — только людям и журналам из своей «Иерархии»
   * (`ManagerScope`), см. `src/lib/task-assign-rules.ts`.
   */
  | "tasks.assign"
  /** Заходить в /reports, генерировать сводки */
  | "reports.view"
  /** Видеть админ-функции: настройки, интеграции, biling */
  | "admin.full"
  /** Видеть мини-апп со списком task'ов */
  | "mini.tasks"
  /** Принимать поставку (приёмка) — для продавцов/кассиров */
  | "mini.acceptance"
  /** Списания — для кассиров */
  | "mini.writeoff"
  /** Касса (приём оплаты) — для кассиров */
  | "mini.cashier"
  /** Видеть compliance ring и stats */
  | "stats.view";

/** Все возможности в порядке показа — единственный источник списка. */
export const ALL_CAPABILITIES = [
  "journals.view",
  "journals.manage",
  "staff.manage",
  "staff.view",
  "tasks.verify",
  "tasks.assign",
  "reports.view",
  "admin.full",
  "mini.tasks",
  "mini.acceptance",
  "mini.writeoff",
  "mini.cashier",
  "stats.view",
] as const satisfies readonly Capability[];

/** Подписи возможностей для `/settings/role-presets` (страница на русском). */
export const CAPABILITY_LABELS: Record<Capability, string> = {
  "journals.view": "Видит журналы как журналы",
  "journals.manage": "Редактирует журналы и документы",
  "staff.manage": "Управление сотрудниками",
  "staff.view": "Видит сотрудников (read-only)",
  "tasks.verify": "Проверка выполненных задач",
  "tasks.assign": "Назначает задачи сотрудникам",
  "reports.view": "Доступ к отчётам",
  "admin.full": "Полные права админа",
  "mini.tasks": "Mini App — задачи смены",
  "mini.acceptance": "Mini App — приёмка",
  "mini.writeoff": "Mini App — списания",
  "mini.cashier": "Mini App — касса",
  "stats.view": "Видит compliance-статистику",
};

const PRESET_CAPABILITIES: Record<PermissionPreset, Capability[]> = {
  admin: [
    "journals.view",
    "journals.manage",
    "staff.manage",
    "staff.view",
    "tasks.verify",
    "tasks.assign",
    "reports.view",
    "admin.full",
    "mini.tasks",
    "mini.acceptance",
    "mini.writeoff",
    "mini.cashier",
    "stats.view",
  ],
  head_chef: [
    // Заведующая. НЕ видит журналы как журналы — только задачи на
    // проверку и сотрудников.
    "staff.view",
    "tasks.verify",
    "stats.view",
    "mini.tasks",
  ],
  // Контроль-группа: смотрит журналы, сотрудников, отчёты и статистику,
  // подтверждает выполненное и раздаёт задачи в пределах своей «Иерархии».
  // Сама не заполняет: нет `mini.tasks` и `journals.manage`, а ACL журналов
  // запрещает ей запись и закрытие (src/lib/journal-acl.ts).
  control_group: [
    "journals.view",
    "staff.view",
    "reports.view",
    "stats.view",
    "tasks.verify",
    "tasks.assign",
  ],
  // Наблюдатель: видит, но не меняет. Запись режут proxy и getServerSession
  // (`lib/observer-access.ts`), ACL журналов даёт только чтение.
  observer: ["journals.view", "staff.view", "reports.view", "stats.view"],
  cook: ["mini.tasks"],
  waiter: ["mini.tasks"],
  seller: ["mini.tasks", "mini.acceptance"],
  cashier: ["mini.tasks", "mini.acceptance", "mini.writeoff", "mini.cashier"],
  cleaner: ["mini.tasks"],
};

const PRESET_LABELS: Record<PermissionPreset, string> = {
  admin: "Администратор",
  head_chef: "Заведующий / Шеф",
  control_group: "Контроль-группа",
  observer: "Наблюдатель",
  cook: "Сотрудник",
  waiter: "Официант",
  seller: "Продавец",
  cashier: "Кассир",
  cleaner: "Уборщик",
};

const PRESET_DESCRIPTIONS: Record<PermissionPreset, string> = {
  admin: "Полный доступ, видит журналы и все настройки",
  head_chef:
    "Ведёт работу кабинета: сотрудники ниже руководителя, ответственные, настройки журналов и задач, участки, оборудование, продукция; проверяет выполненное. Реквизиты, оплата, ключи API и подключения — у администратора.",
  control_group:
    "Видит журналы, сотрудников, отчёты и статистику, подтверждает выполненное и назначает задачи. Сам журналы не заполняет.",
  observer: "Только смотрит: видит выбранные разделы, ничего не меняет и не заполняет.",
  cook: "Мини-апп: только задачи смены",
  waiter: "Мини-апп: только задачи смены",
  // Приёмка, списания и касса пока нигде не проверяются (этап 3, P3-X2):
  // продавец и кассир получают то же, что сотрудник, — задачи смены.
  seller: "Мини-апп: только задачи смены",
  cashier: "Мини-апп: только задачи смены",
  cleaner: "Мини-апп: только задачи уборки",
};

/**
 * Преобразует legacy `User.role` в default permission preset, если у
 * юзера ещё не выставлен `permissionPreset` напрямую.
 */
export function defaultPresetFromRole(role: string | null | undefined): PermissionPreset {
  switch ((role ?? "").toLowerCase()) {
    case "owner":
    case "manager":
      return "admin";
    case "technologist":
    case "head_chef":
      return "head_chef";
    case "cook":
    case "operator":
      return "cook";
    case "waiter":
      return "waiter";
    default:
      return "cook";
  }
}

export function effectivePreset(user: {
  permissionPreset?: string | null;
  role?: string | null;
  isRoot?: boolean | null;
}): PermissionPreset {
  if (user.isRoot) return "admin";
  const explicit = user.permissionPreset;
  if (explicit && isValidPreset(explicit)) return explicit;
  return defaultPresetFromRole(user.role);
}

export function isValidPreset(value: string): value is PermissionPreset {
  return (ALL_PRESETS as readonly string[]).includes(value);
}

export function isCapability(value: string): value is Capability {
  return (ALL_CAPABILITIES as readonly string[]).includes(value);
}

/**
 * Участник контроль-группы: пресет выставлен явно (по роли он не
 * выводится). ROOT — никогда.
 */
export function isControlGroupMember(user: {
  permissionPreset?: string | null;
  isRoot?: boolean | null;
}): boolean {
  return user.isRoot !== true && user.permissionPreset === CONTROL_GROUP_PRESET;
}

/**
 * Условие выборки людей для задач журналов: наблюдатель их не получает.
 * Через OR — `not` в SQL не пропускает NULL (людей без явной роли).
 * Кладите в `AND: [...]`, чтобы не затереть другие OR.
 */
export const NOT_OBSERVER_USER_WHERE = {
  OR: [{ permissionPreset: null }, { permissionPreset: { not: OBSERVER_PRESET } }],
};

/**
 * То же для тех, кто только смотрит: наблюдатель и контроль-группа задач
 * журналов не получают (ревью ролей 2026-12-17).
 */
export const NOT_READ_ONLY_USER_WHERE = {
  OR: [{ permissionPreset: null }, { permissionPreset: { notIn: [OBSERVER_PRESET, CONTROL_GROUP_PRESET] } }],
};

/** Наблюдатель: пресет выставлен явно. ROOT — никогда. */
export function isObserverMember(user: {
  permissionPreset?: string | null;
  isRoot?: boolean | null;
}): boolean {
  return user.isRoot !== true && user.permissionPreset === OBSERVER_PRESET;
}

/** Только смотрит: наблюдатель или контроль-группа — задач журналов не получает. */
export function isReadOnlyMember(user: {
  permissionPreset?: string | null;
  isRoot?: boolean | null;
}): boolean {
  return isObserverMember(user) || isControlGroupMember(user);
}

/**
 * Может ли человек стоять в слоте «Ответственные за журналы» (2026-12-18).
 * Наблюдатель — ни в одном; контроль-группа — только «Проверяющим»: её
 * работа — проверять записи, а не заполнять журнал.
 */
export function refusedInResponsibleSlot(
  user: { permissionPreset?: string | null; isRoot?: boolean | null },
  isVerifierSlot: boolean
): boolean {
  if (isObserverMember(user)) return true;
  return isControlGroupMember(user) && !isVerifierSlot;
}

/**
 * Первый, кого можно подставить в поле само: без наблюдателя и
 * контроль-группы (2026-12-18). Вручную их выбрать можно.
 */
export function pickFirstWritable<T extends object>(users: readonly T[]): T | undefined {
  return users.find(
    (user) => !isReadOnlyMember(user as { permissionPreset?: string | null; isRoot?: boolean | null })
  );
}

/**
 * Что пресет даёт в этой организации: org-override целиком заменяет
 * набор (кроме `admin` — он всегда полный). Порядок — как в
 * `ALL_CAPABILITIES`.
 */
export function presetCapabilitiesFor(
  preset: PermissionPreset,
  orgPresetOverrides?: Record<string, string[]> | null
): Capability[] {
  const override = preset !== "admin" ? orgPresetOverrides?.[preset] : undefined;
  const source = Array.isArray(override) ? override : PRESET_CAPABILITIES[preset];
  // «Администратор» — только у роли «Администратор» (2026-12-18), что бы ни
  // лежало в настройке организации.
  return ALL_CAPABILITIES.filter(
    (capability) => source.includes(capability) && (capability !== "admin.full" || preset === "admin")
  );
}

export function hasCapability(
  user: {
    permissionPreset?: string | null;
    role?: string | null;
    isRoot?: boolean | null;
    /**
     * Org-level overrides матрицы preset → capabilities. Заполняется из
     * `Organization.presetCapabilitiesJson` в session-callback'е. Если
     * для preset есть override — он используется ПОЛНОСТЬЮ (не merge).
     * Для `admin` пресета override игнорируется — admin всегда имеет
     * полный набор (защита от случайной самоблокировки).
     */
    orgPresetOverrides?: Record<string, string[]> | null;
  },
  capability: Capability,
): boolean {
  const preset = effectivePreset(user);
  // «Администратор» — отдельная роль (2026-12-18): настройка организации
  // не раздаёт admin.full другим ролям, «Наблюдателю» — тем более.
  if (capability === "admin.full" && preset !== "admin") return false;
  if (preset !== "admin" && user.orgPresetOverrides) {
    const override = user.orgPresetOverrides[preset];
    if (Array.isArray(override)) {
      return override.includes(capability);
    }
  }
  return PRESET_CAPABILITIES[preset].includes(capability);
}

/**
 * Default capabilities для пресета без org-override'а. Используется UI
 * /settings/role-presets чтобы показать «дефолтное состояние» рядом с
 * текущим override'ом и позволить откатить к нему.
 */
export function getDefaultCapabilities(preset: PermissionPreset): Capability[] {
  return [...PRESET_CAPABILITIES[preset]];
}

/**
 * `true` если пользователь видит интерфейс как «журналы» (admin),
 * `false` если как «задачи» (все остальные включая заведующую).
 */
export function seesJournalsAsJournals(user: {
  permissionPreset?: string | null;
  role?: string | null;
  isRoot?: boolean | null;
}): boolean {
  return hasCapability(user, "journals.view");
}

export function getPresetLabel(preset: PermissionPreset): string {
  return PRESET_LABELS[preset];
}

export function getPresetDescription(preset: PermissionPreset): string {
  return PRESET_DESCRIPTIONS[preset];
}

export function listAllPresets(): {
  value: PermissionPreset;
  label: string;
  description: string;
}[] {
  return ALL_PRESETS.map((p) => ({
    value: p,
    label: PRESET_LABELS[p],
    description: PRESET_DESCRIPTIONS[p],
  }));
}

/**
 * Terminology shifts: для не-admin'ов «Журнал X» → «Задача X»,
 * «Заполнить журнал» → «Выполнить задачу» и т.п.
 */
export function localizeJournalTerm(
  user: {
    permissionPreset?: string | null;
    role?: string | null;
    isRoot?: boolean | null;
  },
  word: "journal" | "fill" | "journals" | "fill_action"
): string {
  if (seesJournalsAsJournals(user)) {
    switch (word) {
      case "journal":
        return "журнал";
      case "journals":
        return "журналы";
      case "fill":
        return "заполнить";
      case "fill_action":
        return "Заполнить";
    }
  }
  switch (word) {
    case "journal":
      return "задача";
    case "journals":
      return "задачи";
    case "fill":
      return "выполнить";
    case "fill_action":
      return "Выполнить";
  }
}
