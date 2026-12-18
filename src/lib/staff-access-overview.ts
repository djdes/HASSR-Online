/**
 * Сводка страницы «Доступ и права» (`/settings/access`): кто какой набор прав
 * получает и какие разделы меню он откроет. Разделы считает та же функция,
 * что строит меню (`visibleNav`), — новой настройки нет. Чистый модуль.
 */

import { NAV_SECTIONS, visibleNav, type NavActor, type NavFacts, type NavSectionKey } from "@/lib/app-nav";
import { decideJournalAcl } from "@/lib/journal-acl";
import { autoPresetFor, roleForPreset, savedPresetChoice } from "@/lib/staff-preset-change";
import {
  ALL_PRESETS,
  effectivePreset,
  isControlGroupMember,
  isObserverMember,
  isValidPreset,
  OBSERVER_PRESET,
  type PermissionPreset,
} from "@/lib/permission-presets";
import { actorHasPermission, type PermissionActor } from "@/lib/permissions";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { isManagementRole } from "@/lib/user-roles";

export type SectionVisibility = "visible" | "hidden" | "depends";

/** Разделы меню в порядке `NAV_SECTIONS` — с иконками. */
export const ACCESS_SECTIONS: ReadonlyArray<{ key: NavSectionKey; icon: string }> = NAV_SECTIONS.map((section) => ({
  key: section.key,
  icon: section.icon,
}));

/**
 * Роль в базе у человека с этой «Ролью» (2026-12-18: роль идёт за «Ролью»):
 * «Администратор» — руководитель, «Заведующий» — шеф, остальные — сотрудник.
 */
function roleOfPreset(preset: PermissionPreset): string {
  return roleForPreset(preset, { currentRole: preset === "waiter" ? "waiter" : "cook", positionCategoryKey: null });
}

/**
 * Личные факты меню у роли «вообще»: наименьшие и наибольшие. Журнал
 * чек-листов руководство и контроль-группа читают всегда, сотрудникам — по
 * личному доступу; право `settings.permissions` бывает только у руководства.
 */
function factRange(preset: PermissionPreset): [NavFacts, NavFacts] {
  const subject = { role: roleOfPreset(preset), isRoot: false, permissionPreset: preset };
  const readsAllJournals = isControlGroupMember(subject) || isManagementRole(subject.role);
  return [
    { checklists: readsAllJournals, settingsPermissions: false },
    { checklists: true, settingsPermissions: hasFullWorkspaceAccess(subject) },
  ];
}

/**
 * Какие разделы откроет роль. «depends» — раздел зависит не от роли, а от
 * личного доступа (к журналу чек-листов, права из «Прав доступа»): у одного
 * человека он есть, у другого — нет.
 */
export function presetSections(
  preset: PermissionPreset,
  orgPresetOverrides: Record<string, string[]> | null,
  /** Разделы роли «Наблюдатель» в организации (для пресета observer). */
  observerSections: readonly string[] = [],
): Record<NavSectionKey, SectionVisibility> {
  // Наблюдатель смотрит как руководство, но только свои разделы.
  const actor: NavActor =
    preset === OBSERVER_PRESET
      ? { role: "owner", permissionPreset: preset, orgPresetOverrides, observerSections }
      : { role: roleOfPreset(preset), permissionPreset: preset, orgPresetOverrides };
  const [least, most] = factRange(preset);
  const without = new Set(visibleNav(actor, least).map((section) => section.key));
  const withAll = new Set(visibleNav(actor, most).map((section) => section.key));
  return Object.fromEntries(
    ACCESS_SECTIONS.map(({ key }) => [
      key,
      without.has(key) ? "visible" : withAll.has(key) ? "depends" : "hidden",
    ])
  ) as Record<NavSectionKey, SectionVisibility>;
}

export type AccessPerson = {
  id: string;
  role: string;
  isRoot?: boolean;
  permissionPreset: string | null;
  /** Доступ к журналу чек-листов: перешёл ли человек на ACL и его строка. */
  checklistAcl: {
    migrated: boolean;
    row: { templateCode: string; canRead: boolean; canWrite: boolean; canFinalize: boolean } | undefined;
  };
  /** Для права `settings.permissions` (см. `src/lib/permissions.ts`). */
  permissionActor: PermissionActor;
  /** Руководитель точки: общие разделы компании ему закрыты (lib/point-scope.ts). */
  pointScope?: readonly string[] | null;
  /** «Наблюдатель»: его действующие разделы (свои или роли). */
  observerSections?: readonly string[] | null;
};

/** Факты меню человека — как `loadNavFacts`, но без сессии и запросов. */
export function personNavFacts(person: AccessPerson): NavFacts {
  const subject = { role: person.role, isRoot: person.isRoot === true, permissionPreset: person.permissionPreset };
  const bypassesAcl = subject.isRoot || isControlGroupMember(subject) || isManagementRole(subject.role);
  const checklists = decideJournalAcl(subject, "read", bypassesAcl ? null : person.checklistAcl);
  const settingsPermissions =
    hasFullWorkspaceAccess(subject) && actorHasPermission(person.permissionActor, "settings.permissions");
  return { checklists, settingsPermissions };
}

/** Разделы, которые человек откроет сейчас (ключи в порядке меню). */
export function personSections(person: AccessPerson, orgPresetOverrides: Record<string, string[]> | null): NavSectionKey[] {
  const observer = isObserverMember(person);
  const actor: NavActor = {
    role: observer ? "owner" : person.role,
    ...(observer ? { observerSections: person.observerSections ?? [] } : {}),
    isRoot: person.isRoot === true,
    permissionPreset: person.permissionPreset,
    orgPresetOverrides,
    pointScope: person.pointScope ?? null,
  };
  return visibleNav(actor, personNavFacts(person)).map((section) => section.key);
}

/**
 * Роль человека: действующая и как получена — по должности или вручную.
 * «По должности» считается по рубрике должности (`autoPresetFor`), а не по
 * роли в базе: при явной «Роли» роль в базе идёт за ней (2026-12-18). Роль в
 * базе, которую должность не даёт (старые данные), тоже «вручную» — иначе
 * строка «Администратор · по должности» обещала бы то, чего должность не даёт.
 */
export function personPreset(person: {
  role: string;
  isRoot?: boolean;
  permissionPreset: string | null;
  positionCategoryKey?: string | null;
}): {
  effective: PermissionPreset;
  byPosition: PermissionPreset;
  manual: boolean;
  /** «Роль» сохранена явно; manual без explicit — роль не по должности, но не закреплена. */
  explicit: boolean;
} {
  const manual =
    savedPresetChoice({
      role: person.role,
      isRoot: person.isRoot,
      permissionPreset: person.permissionPreset,
      positionCategoryKey: person.positionCategoryKey ?? null,
    }) !== null;
  return {
    effective: effectivePreset({ role: person.role, isRoot: person.isRoot, permissionPreset: person.permissionPreset }),
    byPosition: autoPresetFor({ currentRole: person.role, positionCategoryKey: person.positionCategoryKey ?? null }),
    manual,
    explicit: person.isRoot !== true && person.permissionPreset !== null && isValidPreset(person.permissionPreset),
  };
}

export type PresetHolders = {
  /** Должности, чьи люди получают набор автоматически (по роли). */
  positions: string[];
  /** Сколько людей с этим набором сейчас. */
  total: number;
  /** Из них — назначено вручную. */
  manual: number;
};

/** Кто получает каждый набор: по должности (без ручного набора) и вручную. */
export function presetHolders(
  people: ReadonlyArray<{
    role: string;
    isRoot?: boolean;
    permissionPreset: string | null;
    positionName: string | null;
    positionCategoryKey?: string | null;
  }>
): Record<PermissionPreset, PresetHolders> {
  const result = Object.fromEntries(
    ALL_PRESETS.map((preset) => [preset, { positions: [] as string[], total: 0, manual: 0 }])
  ) as Record<PermissionPreset, PresetHolders>;
  for (const person of people) {
    const { effective, manual } = personPreset(person);
    const entry = result[effective];
    entry.total += 1;
    if (manual) {
      entry.manual += 1;
    } else if (person.positionName && !entry.positions.includes(person.positionName)) {
      entry.positions.push(person.positionName);
    }
  }
  for (const entry of Object.values(result)) entry.positions.sort((a, b) => a.localeCompare(b, "ru"));
  return result;
}
