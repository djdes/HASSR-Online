/**
 * Единственный источник ответа «кто может стоять в журнале организации».
 *
 * Раньше каждый путь создания документа выбирал людей по-своему: весь
 * ростер по алфавиту (вместе с ROOT и архивными), «владелец → технолог →
 * первый попавшийся» через `??`, id без проверки организации. В итоге в
 * журнале заказчика появлялся руководитель, которого нет среди
 * сотрудников (аккаунт мгновенной регистрации, названный почтой), а
 * выбранный в диалоге человек молча подменялся.
 *
 * Правила:
 *   • в журнал попадают только активные, не архивные, не ROOT сотрудники
 *     этой организации (`ORG_ROSTER_WHERE`);
 *   • «заглушки» (имя = почта, пустое имя, «Иванов И.И.») используются,
 *     только если больше никого нет;
 *   • заполняет — сначала подходящая должность, потом линейный персонал,
 *     потом руководство; проверяет — сначала подходящая должность, потом
 *     руководство, потом остальные;
 *   • явный выбор человека в диалоге важнее сохранённых слотов, а
 *     невалидный выбор — ошибка, а не тихая подмена.
 */

/** Категория должности сторонней бракеражной комиссии (колонка «Комиссия»). */
import { NOT_READ_ONLY_USER_WHERE, isReadOnlyMember } from "@/lib/permission-presets";

export const COMMISSION_CATEGORY_KEY = "commission";

/**
 * Не член сторонней бракеражной комиссии: их не ставят в гигиену, графики,
 * задачи и прочие штатные списки — они только подписывают бракераж.
 * Через `AND`, а не `NOT`: у сотрудника без должности `NOT (… IN …)` дал бы
 * NULL, и он пропал бы из всех списков.
 */
export const NOT_COMMISSION_WHERE = {
  AND: [
    {
      OR: [
        { jobPositionId: null },
        { jobPosition: { is: { categoryKey: { not: COMMISSION_CATEGORY_KEY } } } },
      ],
    },
  ],
};

export const ORG_ROSTER_WHERE = {
  isActive: true as const,
  archivedAt: null,
  isRoot: false as const,
  ...NOT_COMMISSION_WHERE,
};

/**
 * Те же живые сотрудники, но вместе со сторонней комиссией — там, где она
 * нужна: выбор себя в QR бракеража, проверка ПИН при подписи, окно комиссии,
 * сверка состава комиссии в конфиге бракеража.
 */
export const ORG_SIGNER_WHERE = {
  isActive: true as const,
  archivedAt: null,
  isRoot: false as const,
};

/**
 * Кто может писать через QR (формы журналов, наклейки объектов, общий
 * планшет): те же люди, но с включённым «Доступом к QR» в карточке и не
 * «только смотрит» (наблюдатель, контроль-группа; AC14 2026-12-18).
 * Проверяемые в гигиене и допуске к смене берутся из `ORG_ROSTER_WHERE` —
 * их проверяют, даже если сами они через QR не пишут.
 *
 * Ростер и «только смотрит» — внутри одного `AND`: `NOT_READ_ONLY_USER_WHERE`
 * — это `OR`, а у `ORG_ROSTER_WHERE` свой `AND`. Разворачивайте
 * `...QR_ROSTER_WHERE` только рядом с ключами без `AND`/`OR` — иначе
 * последний ключ молча затрёт фильтр; при другом `AND`/`OR` вкладывайте:
 * `{ AND: [{ organizationId }, QR_ROSTER_WHERE, …] }`.
 */
export const QR_ROSTER_WHERE = { qrAccess: true as const, AND: [ORG_ROSTER_WHERE, NOT_READ_ONLY_USER_WHERE] };
export const QR_SIGNER_WHERE = { qrAccess: true as const, AND: [ORG_SIGNER_WHERE, NOT_READ_ONLY_USER_WHERE] };

export type RosterUser = {
  id: string;
  name: string;
  email?: string | null;
  role?: string | null;
  isRoot?: boolean | null;
  positionTitle?: string | null;
  jobPositionName?: string | null;
  jobPositionCategory?: string | null;
  /** Явная «Роль»: наблюдатель и контроль-группа только смотрят. */
  permissionPreset?: string | null;
};

export type RosterSlot = {
  kind: "filler" | "verifier";
  positionKeywords?: readonly string[] | null;
};

const PLACEHOLDER_NAMES = new Set(["иванов и.и.", "петров п.п.", "сидоров с.с."]);
const MANAGEMENT_ROLES = new Set(["owner", "manager", "technologist", "head_chef"]);

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Аккаунт-заглушка: не человек из штата, а технический или демо-вход. */
export function isPlaceholderStaffUser(user: Pick<RosterUser, "name" | "email">): boolean {
  const name = text(user.name).toLowerCase();
  if (!name) return true;
  if (PLACEHOLDER_NAMES.has(name)) return true;
  const email = text(user.email).toLowerCase();
  if (email && name === email) return true;
  // Мгновенная регистрация кладёт почту в имя; иногда её потом чуть правят.
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name);
}

export function isRosterManagement(user: RosterUser): boolean {
  const category = text(user.jobPositionCategory);
  if (category === "management") return true;
  if (category === "staff") return false;
  return MANAGEMENT_ROLES.has(text(user.role));
}

function positionOf(user: RosterUser): string {
  return (text(user.jobPositionName) || text(user.positionTitle)).toLowerCase();
}

/**
 * Убирает ROOT и тех, кто только смотрит (наблюдатель, контроль-группа),
 * всегда, заглушки — только если есть кто-то ещё.
 */
export function filterRoster<T extends RosterUser>(users: readonly T[]): T[] {
  const withoutRoot = users.filter((user) => user.isRoot !== true && !isReadOnlyMember(user));
  const real = withoutRoot.filter((user) => !isPlaceholderStaffUser(user));
  return real.length > 0 ? real : withoutRoot;
}

/**
 * Подбирает человека на слот. `used` — уже занятые в этом журнале
 * исполнители: исполнителей не дублируем, проверяющего — можно (часто это
 * одна заведующая на всё).
 */
export function rankRosterForSlot<T extends RosterUser>(
  users: readonly T[],
  slot: RosterSlot,
  used?: ReadonlySet<string>
): T | null {
  const roster = filterRoster(users);
  if (roster.length === 0) return null;

  const keywords = (slot.positionKeywords ?? [])
    .map((keyword) => keyword.toLowerCase())
    .filter(Boolean);
  const byKeyword = keywords.length
    ? roster.filter((user) => {
        const position = positionOf(user);
        return position.length > 0 && keywords.some((keyword) => position.includes(keyword));
      })
    : [];
  const management = roster.filter((user) => isRosterManagement(user));
  const staff = roster.filter((user) => !isRosterManagement(user));

  const groups = slot.kind === "verifier" ? [byKeyword, management, staff] : [byKeyword, staff, management];
  const isFree = (user: T) => !used || !used.has(user.id);

  for (const group of groups) {
    const pick = group.find(isFree);
    if (pick) return pick;
  }
  if (slot.kind === "verifier") {
    for (const group of groups) {
      if (group[0]) return group[0];
    }
  }
  return null;
}

/**
 * Руководящая должность для автоподбора ответственного (тикет 57187T,
 * решение владельца 2026-11-10): 1 — шеф, заведующий, управляющий и прочее
 * руководство; 2 — «хотя бы» старший или бригадир; null — рядовая.
 */
const LEADER_KEYWORDS = ["шеф", "завед", "управляющ", "руковод", "директор", "начальник"] as const;
const SENIOR_KEYWORDS = ["старш", "бригадир"] as const;

export function leadershipTier(user: RosterUser): 1 | 2 | null {
  const position = positionOf(user);
  if (LEADER_KEYWORDS.some((keyword) => position.includes(keyword))) return 1;
  if (isRosterManagement(user)) return 1;
  if (SENIOR_KEYWORDS.some((keyword) => position.includes(keyword))) return 2;
  return null;
}

/**
 * Автоподбор на слот, который никто не настроил (создание документа,
 * каскад ответственных). В отличие от `rankRosterForSlot` не берёт «первого
 * по алфавиту»: раньше так один и тот же человек с фамилией на «А» вставал
 * ответственным во множество журналов.
 *
 *   • `leader` (главный слот журнала и проверяющие) — только руководящая
 *     должность: сначала ступень 1, потом 2; внутри ступени первым тот, чья
 *     должность подходит слову слота. Никого — null («не назначен»).
 *   • остальные слоты исполнителей — только должность по словам слота.
 *
 * Порядок `users` значим: у точки её сотрудники идут первыми.
 * Исполнителей не дублируем (`used`), проверяющий может совпадать.
 */
export function pickRosterForUnsetSlot<T extends RosterUser>(
  users: readonly T[],
  slot: RosterSlot & { leader: boolean },
  used?: ReadonlySet<string>
): T | null {
  const roster = filterRoster(users);
  if (roster.length === 0) return null;
  const keywords = (slot.positionKeywords ?? []).map((keyword) => keyword.toLowerCase()).filter(Boolean);
  const matchesSlot = (user: T) => {
    const position = positionOf(user);
    return position.length > 0 && keywords.some((keyword) => position.includes(keyword));
  };
  const isFree = (user: T) => slot.kind === "verifier" || !used || !used.has(user.id);

  if (!slot.leader) return roster.find((user) => matchesSlot(user) && isFree(user)) ?? null;

  for (const tier of [1, 2] as const) {
    const leaders = roster.filter((user) => leadershipTier(user) === tier && isFree(user));
    const pick = leaders.find(matchesSlot) ?? leaders[0];
    if (pick) return pick;
  }
  return null;
}

export const RESPONSIBLE_NOT_IN_ORG_ERROR = {
  error: "Сотрудник не найден в организации",
  code: "responsible-not-in-org",
} as const;

export type ResponsibleChoice =
  | { userId: string | null; source: "body" | "slots" | "none" }
  | { error: typeof RESPONSIBLE_NOT_IN_ORG_ERROR };

/**
 * Кто станет ответственным нового документа.
 *
 *   • В теле запроса явно пришёл id → он, если это сотрудник организации;
 *     иначе ошибка (никаких подмен на владельца).
 *   • Пустая строка / null / отсутствие → слоты настроек.
 *   • Нет и слотов → null: честное «Ответственный не назначен».
 */
export function resolveResponsibleChoice(input: {
  bodyUserId: unknown;
  slotUserId?: string | null;
  orgUserIds: ReadonlySet<string>;
}): ResponsibleChoice {
  const requested = text(input.bodyUserId);
  if (requested) {
    if (!input.orgUserIds.has(requested)) return { error: RESPONSIBLE_NOT_IN_ORG_ERROR };
    return { userId: requested, source: "body" };
  }
  const slot = text(input.slotUserId);
  if (slot && input.orgUserIds.has(slot)) return { userId: slot, source: "slots" };
  return { userId: null, source: "none" };
}
