import { accountOwnerRoleFix } from "@/lib/account-owner-role";
import { isValidPreset, type PermissionPreset } from "@/lib/permission-presets";
import { roleForPreset } from "@/lib/staff-preset-change";
import { isManagementRole, normalizeUserRole, toCanonicalUserRole } from "@/lib/user-roles";

/**
 * Разовое выравнивание данных под «Роль» (решение владельца 2026-12-18:
 * «набора прав нет, есть Роль»). Чистые правила без Prisma — их читает
 * `prisma/seed-role-from-preset-2026-12.ts` и тесты.
 *
 *   • «Разрешение менять настройки» — это «Администратор»: роль
 *     руководителя, галка снимается (на должности не из руководства — явная
 *     «Роль» «Администратор», иначе «по должности» вернула бы сотрудника).
 *     Руководству дома галка ничего не добавляла (сессия поднимала до
 *     владельца только не руководство) — у него галка просто снимается,
 *     заведующий остаётся заведующим;
 *   • галка рядом с явной «Ролью» не из руководства — галка снимается, роль
 *     по «Роли»;
 *   • явная «Роль» — роль в базе по ней (`roleForPreset`);
 *   • контроль-группа сама не заполняет — «Доступ к QR» выключен;
 *   • «Администратора» настройка организации другим ролям не раздаёт.
 *
 * Владелец аккаунта — всегда «Администратор» (`accountOwnerRoleFix`):
 * роль руководителя, явная «Роль» не «Администратор» снимается. Организацию
 * не оставляем без живого руководителя: пониженные в ней остаются как были
 * (роль, «Роль», QR), снимается только галка.
 */

export type RoleSyncUser = {
  id: string;
  organizationId: string;
  role: string | null;
  permissionPreset: string | null;
  canManageSettings: boolean | null;
  qrAccess: boolean | null;
  isRoot: boolean | null;
  isActive: boolean | null;
  archivedAt: Date | string | null;
  positionCategoryKey: string | null;
};

export type RoleSyncState = {
  role: string;
  permissionPreset: string | null;
  canManageSettings: boolean;
  qrAccess: boolean;
};

export type RoleSyncFix = {
  id: string;
  organizationId: string;
  from: RoleSyncState;
  to: RoleSyncState;
  roleChanged: boolean;
  /** Почему: «flag», «role», «qr», «owner» (владелец аккаунта), «guard» (последний руководитель). */
  reasons: string[];
};

export type RoleSyncOrg = { id: string; presetCapabilitiesJson: unknown };
export type RoleSyncOrgFix = { id: string; from: Record<string, string[]>; to: Record<string, string[]> | null };

function stateOf(user: RoleSyncUser): RoleSyncState {
  return {
    role: toCanonicalUserRole(user.role),
    permissionPreset: user.permissionPreset ?? null,
    canManageSettings: user.canManageSettings === true,
    qrAccess: user.qrAccess !== false,
  };
}

function sameState(a: RoleSyncState, b: RoleSyncState): boolean {
  return (
    a.role === b.role &&
    a.permissionPreset === b.permissionPreset &&
    a.canManageSettings === b.canManageSettings &&
    a.qrAccess === b.qrAccess
  );
}

/** Желаемое состояние человека без охраны владельца и последнего руководителя. */
export function desiredRoleState(user: RoleSyncUser): { state: RoleSyncState; reasons: string[] } {
  const from = stateOf(user);
  const reasons: string[] = [];
  if (user.isRoot) return { state: from, reasons };
  const explicit: PermissionPreset | null =
    from.permissionPreset && isValidPreset(from.permissionPreset) ? from.permissionPreset : null;
  const next: RoleSyncState = { ...from };
  if (from.canManageSettings) {
    reasons.push("flag");
    next.canManageSettings = false;
    if (explicit === "admin") {
      next.role = "manager";
    } else if (explicit === null) {
      if (!isManagementRole(from.role)) {
        next.role = "manager";
        next.permissionPreset = user.positionCategoryKey !== "management" ? "admin" : null;
      }
    } else {
      next.role = roleForPreset(explicit, { currentRole: from.role, positionCategoryKey: user.positionCategoryKey });
    }
  } else if (explicit !== null) {
    next.role = roleForPreset(explicit, { currentRole: from.role, positionCategoryKey: user.positionCategoryKey });
  }
  if (next.role !== from.role) reasons.push("role");
  if (next.permissionPreset === "control_group" && next.qrAccess) {
    next.qrAccess = false;
    reasons.push("qr");
  }
  return { state: next, reasons };
}

function countsAsLiveManager(user: RoleSyncUser): boolean {
  return user.isRoot !== true && user.isActive !== false && !user.archivedAt;
}

export function planRoleSync(input: {
  users: RoleSyncUser[];
  accountOwnerIds: ReadonlySet<string>;
}): RoleSyncFix[] {
  const planned = input.users.map((user) => ({ user, from: stateOf(user), ...desiredRoleState(user) }));

  // Человек остаётся как был (роль, «Роль», QR), снимается только галка.
  // «Роль» не сбрасываем на «по должности»: у руководителя это
  // «Администратор», а наблюдателю или кассиру его никто не выдавал
  // (ревью 2026-12-18).
  const guard = (entry: (typeof planned)[number]) => {
    entry.state = {
      ...entry.from,
      canManageSettings: false,
    };
    entry.reasons = [...entry.reasons.filter((reason) => reason !== "role" && reason !== "qr"), "guard"];
  };
  // Владелец аккаунта — «Администратор»: роль руководителя, явная «Роль»
  // не «Администратор» снимается (QR тогда как был).
  for (const entry of planned) {
    if (entry.user.isRoot || !input.accountOwnerIds.has(entry.user.id)) continue;
    const fix = accountOwnerRoleFix({ role: entry.state.role, permissionPreset: entry.state.permissionPreset });
    if (!fix) continue;
    entry.state = {
      ...entry.state,
      ...(fix.role ? { role: fix.role } : {}),
      ...(fix.permissionPreset === null ? { permissionPreset: null, qrAccess: entry.from.qrAccess } : {}),
    };
    entry.reasons = [
      ...entry.reasons.filter((reason) => reason !== "role" && reason !== "qr"),
      ...(entry.state.role !== entry.from.role ? ["role"] : []),
      "owner",
    ];
  }

  // Организация без живого руководителя после выравнивания — пониженных
  // руководителей этой организации не понижаем.
  const byOrganization = new Map<string, typeof planned>();
  for (const entry of planned) {
    byOrganization.set(entry.user.organizationId, [...(byOrganization.get(entry.user.organizationId) ?? []), entry]);
  }
  for (const entries of byOrganization.values()) {
    const live = entries.filter((entry) => countsAsLiveManager(entry.user));
    const hadManager = live.some((entry) => normalizeUserRole(entry.from.role) === "manager");
    const keepsManager = live.some((entry) => entry.state.role === "manager");
    if (!hadManager || keepsManager) continue;
    for (const entry of live) {
      if (normalizeUserRole(entry.from.role) === "manager" && entry.state.role !== "manager") guard(entry);
    }
  }

  return planned
    .filter((entry) => !sameState(entry.from, entry.state))
    .map((entry) => ({
      id: entry.user.id,
      organizationId: entry.user.organizationId,
      from: entry.from,
      to: entry.state,
      roleChanged: entry.from.role !== entry.state.role,
      reasons: entry.reasons,
    }));
}

/** «Администратор» (admin.full) — только у роли «Администратор». */
export function planOrgPresetSync(orgs: RoleSyncOrg[]): RoleSyncOrgFix[] {
  const fixes: RoleSyncOrgFix[] = [];
  for (const org of orgs) {
    const raw = org.presetCapabilitiesJson;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const from = raw as Record<string, unknown>;
    let changed = false;
    const to: Record<string, string[]> = {};
    const before: Record<string, string[]> = {};
    for (const [preset, caps] of Object.entries(from)) {
      if (!Array.isArray(caps)) continue;
      const list = caps.filter((cap): cap is string => typeof cap === "string");
      before[preset] = list;
      const kept = preset === "admin" ? list : list.filter((cap) => cap !== "admin.full");
      if (kept.length !== list.length) changed = true;
      to[preset] = kept;
    }
    if (changed) fixes.push({ id: org.id, from: before, to: Object.keys(to).length ? to : null });
  }
  return fixes;
}

/** Итог для лога выкладки: только числа. */
export function summarizeRoleSync(fixes: RoleSyncFix[]): Record<string, number> {
  const summary: Record<string, number> = {};
  const bump = (key: string) => {
    summary[key] = (summary[key] ?? 0) + 1;
  };
  for (const fix of fixes) {
    if (fix.roleChanged) bump(`${fix.from.role}->${fix.to.role}`);
    if (fix.from.canManageSettings && !fix.to.canManageSettings) bump("flag-off");
    if (fix.from.qrAccess && !fix.to.qrAccess) bump("qr-off");
    if (fix.reasons.includes("guard")) bump("guarded");
    if (fix.reasons.includes("owner")) bump("account-owner");
  }
  return summary;
}
