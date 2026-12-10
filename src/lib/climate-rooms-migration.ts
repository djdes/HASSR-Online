/**
 * Разовая выкладка 2026-12-10 (`prisma/seed-climate-rooms-2026-12.ts`) —
 * чистое решение, что поменять в `Room.climateNorms`.
 *
 * 1. «Климат выключен» хранился двумя способами — пустым значением БД и
 *    JSON `null` (или объектом без норм). Всё, что не читается как нормы
 *    (`normalizeClimateRoomNorms`), становится пустым значением БД.
 * 2. Организации, где климат не включён ни у одного помещения, жили на
 *    правиле «ни у кого — значит у всех»: их документы климата засеяны всеми
 *    помещениями, плакаты печатались всем. Правило убрано, поэтому всем их
 *    помещениям климат включается — с нормами строки помещения в последнем
 *    документе климата (их и видят сотрудники), а без строки — 18…25 °C и
 *    15…75 % (`newRoomClimateNorms`). Организации, где климатом уже
 *    пользовались, не трогаются: выключенное там выключено намеренно.
 */

import {
  normalizeClimateRoomNorms,
  newRoomClimateNorms,
  type ClimateRoomConfig,
  type ClimateRoomNorms,
} from "@/lib/climate-document";

export type ClimateMigrationRoom = {
  id: string;
  organizationId: string;
  /** Значение как прочитано из БД (JSON `null` и пустое значение — оба `null`). */
  climateNorms: unknown;
  /** Пустое значение БД (а не JSON `null`). */
  isDbNull: boolean;
};

export type ClimateMigrationPlan = {
  /** Помещения, у которых «нет климата» записано не пустым значением БД. */
  clear: string[];
  /** Помещения, которым включается климат, и их нормы. */
  enable: Array<{ id: string; organizationId: string; norms: ClimateRoomNorms }>;
  /** Сколько организаций переводится. */
  organizations: number;
};

/** Нормы строки документа климата — если хоть одна норма включена. */
export function climateRowNorms(row: Pick<ClimateRoomConfig, "temperature" | "humidity">): ClimateRoomNorms | null {
  if (!row.temperature?.enabled && !row.humidity?.enabled) return null;
  return normalizeClimateRoomNorms({ temperature: row.temperature, humidity: row.humidity });
}

export function planClimateRoomsMigration(
  rooms: readonly ClimateMigrationRoom[],
  /** Нормы строки помещения в последнем документе климата, где она есть. */
  documentNorms: ReadonlyMap<string, ClimateRoomNorms>,
): ClimateMigrationPlan {
  const controlledOrgs = new Set<string>();
  for (const room of rooms) {
    if (normalizeClimateRoomNorms(room.climateNorms) !== null) controlledOrgs.add(room.organizationId);
  }
  const clear: string[] = [];
  const enable: ClimateMigrationPlan["enable"] = [];
  const organizations = new Set<string>();
  for (const room of rooms) {
    const controlled = normalizeClimateRoomNorms(room.climateNorms) !== null;
    if (controlled) continue;
    if (!controlledOrgs.has(room.organizationId)) {
      organizations.add(room.organizationId);
      enable.push({ id: room.id, organizationId: room.organizationId, norms: documentNorms.get(room.id) ?? newRoomClimateNorms() });
    } else if (!room.isDbNull) {
      clear.push(room.id);
    }
  }
  return { clear, enable, organizations: organizations.size };
}
