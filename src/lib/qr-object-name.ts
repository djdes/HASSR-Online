import { buildingPrintName, isOfficeBuilding } from "@/lib/building-scope";

/**
 * Объект у QR (владелец, 2026-12-11: «где QR — название объекта, чтобы было
 * понятно всё»). Чистые функции без БД — загрузка в `qr-object-name.server.ts`.
 *
 * Какой объект подписать:
 *   • QR точки (или журнал нескольких точек) — их «наименование для журналов»,
 *     иначе название (`buildingPrintName`, как в портале проверяющего);
 *   • QR всей организации — её единственный объект, а при нескольких —
 *     «Все объекты организации»;
 *   • объектов нет — подписи нет: объект — сама организация из шапки.
 * Офис — не объект.
 */

export type QrObjectBuilding = { id: string; name: string; journalName?: string | null; kind?: string };

export type QrObject = { kind: "named"; names: string[] } | { kind: "all" } | null;

export function qrObject(buildings: readonly QrObjectBuilding[], buildingIds: readonly string[]): QrObject {
  const own = buildingIds
    .map((id) => buildings.find((building) => building.id === id))
    .filter((building): building is QrObjectBuilding => Boolean(building));
  const names = own.map((building) => buildingPrintName(building)).filter(Boolean);
  if (names.length > 0) return { kind: "named", names };
  const objects = buildings.filter((building) => !isOfficeBuilding(building));
  if (objects.length === 1) {
    const name = buildingPrintName(objects[0]);
    return name ? { kind: "named", names: [name] } : null;
  }
  return objects.length > 1 ? { kind: "all" } : null;
}

/** Строка на русских листах (лист проверяющих, сертификат): «Объект: …». */
export function qrObjectLine(object: QrObject): string | null {
  if (!object) return null;
  if (object.kind === "all") return "Все объекты организации";
  return object.names.length > 1 ? `Объекты: ${object.names.join(", ")}` : `Объект: ${object.names[0]}`;
}
