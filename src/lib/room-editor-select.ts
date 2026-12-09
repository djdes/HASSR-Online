import type { Prisma } from "@prisma/client";

/**
 * Поля помещения, нужные окну помещения (`RoomEditorDialog` через
 * `roomEditorInitial`): название и вид, уборка, ответственные, «Кто
 * заполняет по QR» и нормы климата. Без `climateNorms` окно показало бы
 * «не контролируется» и при сохранении стёрло бы нормы (2026-11-23).
 * Одно место для страницы «Цеха» и ответа `POST /api/areas` (2026-12-09).
 */
export const ROOM_EDITOR_SELECT = {
  id: true,
  name: true,
  kind: true,
  sortOrder: true,
  buildingId: true,
  cleanerUserIds: true,
  verifierUserIds: true,
  fillerUserIds: true,
  detergent: true,
  currentScope: true,
  generalScope: true,
  currentDays: true,
  generalDays: true,
  currentScheduleType: true,
  generalScheduleType: true,
  currentMonthDays: true,
  generalMonthDays: true,
  requirePhoto: true,
  climateNorms: true,
} as const satisfies Prisma.RoomSelect;
