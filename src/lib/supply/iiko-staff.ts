import type { HrEmployee } from "@/lib/hr1c/plan";
import { matchJobPositions, type JobPositionLite } from "@/lib/job-position-match";
import { normalizePhone } from "@/lib/phone";

import type { IikoEmployee, IikoRole } from "./iiko";

/**
 * Сотрудники iiko → вход плана синхронизации кадров (тот же `planHrSync`,
 * что у 1С:ЗУП, 2026-12-15): принять, связать по ФИО, обновить, уволить.
 *
 *  - id связи — `iiko:<id>`, чтобы не путаться с сотрудниками из 1С;
 *  - должность — основная должность iiko, сопоставленная с должностями
 *    WeSetup (точное имя, синонимы, уточнение: «Повар горячего цеха» → «Повар»);
 *    не нашли — исходное название (план возьмёт должность по умолчанию);
 *  - удалён в iiko — уволен; карточки поставщиков и гостей и служебные
 *    учётки без должности пропускаем;
 *  - кривой телефон не мешает принять человека — просто без телефона.
 */
export const IIKO_LINK_PREFIX = "iiko:";

/** Уверенность сопоставления должности, с которой подставляем её сами. */
const MATCH_THRESHOLD = 0.7;

export type IikoStaffInput = {
  employees: HrEmployee[];
  /** Должности iiko без пары в WeSetup — для подсказки на экране. */
  unmatchedRoles: string[];
  skipped: number;
};

export function iikoEmployeesToHr(
  employees: readonly IikoEmployee[],
  roles: readonly IikoRole[],
  positions: readonly JobPositionLite[],
): IikoStaffInput {
  const roleById = new Map(roles.map((role) => [role.id, role]));
  const roleByCode = new Map(roles.flatMap((role) => (role.code ? [[role.code, role] as const] : [])));
  const roleName = (employee: IikoEmployee): string | null =>
    (employee.mainRoleId ? roleById.get(employee.mainRoleId)?.name : undefined) ??
    (employee.mainRoleCode ? roleByCode.get(employee.mainRoleCode)?.name : undefined) ??
    null;

  const staff = employees.filter((employee) => !employee.notStaff && (employee.mainRoleId || employee.mainRoleCode));
  const names = [...new Set(staff.map(roleName).filter((name): name is string => Boolean(name)))];
  const matched = new Map<string, string>();
  const unmatchedRoles: string[] = [];
  if (names.length > 0) {
    for (const match of matchJobPositions(names, [...positions])) {
      // «Повар горячего цеха» → «Повар»: должность iiko уточняет должность WeSetup.
      const narrower =
        match.strategy === "substring" &&
        match.positionName !== null &&
        match.input.toLocaleLowerCase("ru").includes(match.positionName.toLocaleLowerCase("ru"));
      if (match.positionName && (match.confidence >= MATCH_THRESHOLD || narrower)) matched.set(match.input, match.positionName);
      else unmatchedRoles.push(match.input);
    }
  }

  return {
    employees: staff.map((employee) => {
      const role = roleName(employee);
      return {
        externalId: `${IIKO_LINK_PREFIX}${employee.id}`,
        fullName: employee.name,
        position: role ? matched.get(role) ?? role : null,
        hiredAt: employee.hireDate,
        dismissedAt: null,
        archived: employee.deleted,
        phone: normalizePhone(employee.phone),
      };
    }),
    unmatchedRoles: unmatchedRoles.sort((a, b) => a.localeCompare(b, "ru")),
    skipped: employees.length - staff.length,
  };
}
