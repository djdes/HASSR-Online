/**
 * Where two equipment units with the same name get mixed up (2026-12-09).
 *
 * With journals kept per object (`Organization.perLocationJournals`) each
 * object has its own journals and QR posters: «ШХ-1 Овощи, фрукты» in two
 * kindergartens never meet, and a client with 17 objects names fridges and UV
 * lamps the same everywhere. Equipment without an object (its area has no
 * building) is shown in every object's documents, so it meets everyone. With
 * one shared set of journals everything meets everything — callers then pass
 * `buildingId: null` for all units.
 */
export type EquipmentNameEntry = {
  id: string;
  name: string;
  /** Object of the unit's area; null — shared, or journals are not split by object. */
  buildingId: string | null;
};

const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** The two units appear in the same journal / on the same QR posters. */
export function sameEquipmentScope(a: string | null, b: string | null): boolean {
  return a === null || b === null || a === b;
}

/** A unit with this name already exists where the candidate will be shown. */
export function hasEquipmentNameClash(
  entries: readonly EquipmentNameEntry[],
  candidate: { name: string; buildingId: string | null; excludeId?: string | null },
): boolean {
  const key = nameKey(candidate.name);
  if (!key) return false;
  return entries.some(
    (entry) =>
      entry.id !== candidate.excludeId &&
      nameKey(entry.name) === key &&
      sameEquipmentScope(entry.buildingId, candidate.buildingId),
  );
}

/**
 * Names a brand-new object already «sees»: only shared units (its own list is
 * empty). Used by the new-object wizard to number «Холодильник 1, 2…» from 1.
 */
export function namesSeenByNewObject(entries: readonly EquipmentNameEntry[]): string[] {
  return entries.filter((entry) => entry.buildingId === null).map((entry) => entry.name);
}
