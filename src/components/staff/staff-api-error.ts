export type StaffApiErrorKey =
  | "managerOnly"
  | "employeeNotFound"
  | "positionNotFound"
  | "recordNotFound"
  | "endBeforeStart"
  | "invalidDate"
  | "rootCannotArchive"
  | "cannotArchiveSelf"
  | "cannotLeaveManagement"
  | "accountOwnerStaysManager"
  | "cannotChangeOwnManaged"
  | "accountOwnerCompanyWide"
  | "staffTargetReadOnly"
  | "staffTargetRoot"
  | "staffTargetAccountOwner"
  | "staffTargetManager";

const KNOWN_ERRORS: Record<string, StaffApiErrorKey> = {
  "Это действие доступно руководителю": "managerOnly",
  "Сотрудник не найден": "employeeNotFound",
  "Должность не найдена": "positionNotFound",
  "Должность не найдена в этой организации": "positionNotFound",
  "Запись не найдена": "recordNotFound",
  "Дата окончания раньше даты начала": "endBeforeStart",
  "Некорректная дата": "invalidDate",
  "Некорректная дата увольнения": "invalidDate",
  "Некорректная дата периода": "invalidDate",
  "ROOT-учётную запись нельзя архивировать": "rootCannotArchive",
  "Нельзя архивировать самого себя": "cannotArchiveSelf",
  // Смена должности (staff-position-change.ts → MANAGEMENT_LOSS_ERRORS).
  "Нельзя убрать себя из руководства": "cannotLeaveManagement",
  "Владельца аккаунта нельзя убрать из руководства": "accountOwnerStaysManager",
  // Объекты руководства сотрудника офиса (office-managed.ts → MANAGED_CHANGE_ERRORS).
  "Свои объекты руководства изменить нельзя": "cannotChangeOwnManaged",
  "Владельца аккаунта нельзя ограничить объектами": "accountOwnerCompanyWide",
  // Кто кого меняет (staff-target-guard.ts → STAFF_TARGET_ERRORS, ревью ролей 2026-12-17).
  "Вы только смотрите — менять сотрудников и смотреть их данные для входа нельзя": "staffTargetReadOnly",
  "ROOT-учётную запись менять нельзя": "staffTargetRoot",
  "Вход, увольнение и роль владельца аккаунта меняет только он сам": "staffTargetAccountOwner",
  "Руководителя меняет только руководитель": "staffTargetManager",
};

export function staffApiErrorKey(message: string | undefined): StaffApiErrorKey | null {
  return message ? KNOWN_ERRORS[message] ?? null : null;
}
