/**
 * «Скопировать оборудование с другого объекта» (2026-12-09).
 *
 * У сети объектов (МАУ «КП «ДК» — 17 объектов) холодильники и УФ-лампы
 * везде одни и те же: «ШХ-1 Овощи, фрукты» в «Кухне» каждого объекта. Вводить
 * их заново на каждом объекте долго, поэтому новый объект берёт список у
 * соседнего — как уже берёт помещения (`copy-rooms`).
 *
 * Единица встаёт в одноимённое помещение нового объекта (его цех или само
 * помещение — тогда цех создаётся). Своего помещения нет — единица
 * пропускается, а не попадает в выдуманное место: сначала помещения.
 * Одноимённая единица, которая уже видна на объекте, тоже пропускается
 * (то же правило дублей, что и в окне оборудования).
 */
import { normalizePlaceName } from "@/lib/orphan-areas";
import { hasEquipmentNameClash, type EquipmentNameEntry } from "@/lib/equipment-name-scope";

export type EquipmentCopyPlace = { areaId: string } | { roomId: string };

export type EquipmentCopyPlan<T> = {
  create: Array<{ unit: T; place: EquipmentCopyPlace }>;
  /** Такое название уже есть там, где единица была бы видна. */
  duplicates: T[];
  /** Помещений с этими названиями на объекте нет. */
  missingPlaces: string[];
};

export function planEquipmentCopy<T extends { name: string; areaName: string }>(params: {
  units: readonly T[];
  /** Объект, куда копируем. */
  targetBuildingId: string;
  /** Цеха этого объекта. */
  targetAreas: ReadonlyArray<{ id: string; name: string }>;
  /** Помещения этого объекта. */
  targetRooms: ReadonlyArray<{ id: string; name: string }>;
  /** Названия оборудования организации — как их видит окно оборудования. */
  existing: readonly EquipmentNameEntry[];
  /** Журналы ведутся по объектам: иначе одноимённые единицы сталкиваются везде. */
  perObject: boolean;
}): EquipmentCopyPlan<T> {
  const areaByKey = new Map<string, string>();
  for (const area of params.targetAreas) {
    const key = normalizePlaceName(area.name);
    if (key && !areaByKey.has(key)) areaByKey.set(key, area.id);
  }
  const roomByKey = new Map<string, string>();
  for (const room of params.targetRooms) {
    const key = normalizePlaceName(room.name);
    if (key && !roomByKey.has(key)) roomByKey.set(key, room.id);
  }

  const scope = params.perObject ? params.targetBuildingId : null;
  const seen: EquipmentNameEntry[] = [...params.existing];
  const plan: EquipmentCopyPlan<T> = { create: [], duplicates: [], missingPlaces: [] };
  const missing = new Set<string>();

  for (const unit of params.units) {
    if (hasEquipmentNameClash(seen, { name: unit.name, buildingId: scope })) {
      plan.duplicates.push(unit);
      continue;
    }
    const key = normalizePlaceName(unit.areaName);
    const areaId = areaByKey.get(key);
    const roomId = areaId ? undefined : roomByKey.get(key);
    if (!areaId && !roomId) {
      const label = unit.areaName.trim();
      if (label && !missing.has(key)) {
        missing.add(key);
        plan.missingPlaces.push(label);
      }
      continue;
    }
    plan.create.push({ unit, place: areaId ? { areaId } : { roomId: roomId! } });
    seen.push({ id: `copy:${seen.length}`, name: unit.name, buildingId: scope });
  }
  return plan;
}
