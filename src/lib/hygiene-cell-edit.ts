/**
 * Правка ячейки гигиенического журнала старой формы в таблице сайта
 * (клик, покраска, меню). Чистый модуль для клиента и тестов.
 *
 * `current` — ячейка после `normalizeHygieneEntryData`: статус, T° и поля
 * отметки по QR и допуска ответственного (`confirmations`, `verification`,
 * `editedBy*`…). Новая ячейка собирается поверх неё — до 2026-11-26 она
 * собиралась заново из статуса и T°, и правка стирала подписи и допуск.
 */

import type { HygieneEntryData, HygieneStatus } from "@/lib/hygiene-document";

/** Новый статус ячейки; null — «Очистить» (пустая ячейка). */
export function hygieneStatusCell(current: HygieneEntryData | undefined, nextStatus: HygieneStatus | null): HygieneEntryData {
  if (!nextStatus) return {};
  if (nextStatus === "healthy") {
    return { ...current, status: "healthy", temperatureAbove37: current?.temperatureAbove37 === true };
  }
  return { ...current, status: nextStatus, temperatureAbove37: null };
}

/** Отметка «T° выше 37» ячейки: статус дня остаётся, без статуса — «Здоров». */
export function hygieneTemperatureCell(current: HygieneEntryData | undefined, temperatureAbove37: boolean): HygieneEntryData {
  return { ...current, status: current?.status ?? "healthy", temperatureAbove37 };
}
