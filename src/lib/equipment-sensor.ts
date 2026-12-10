/**
 * «Датчик подключён» у единицы оборудования — одно правило для страницы
 * объекта и «Оборудования» (2026-12-10): привязка Smart Life, устройство Tuya
 * или показания температуры по API. Раньше страница объекта не видела Tuya.
 */
export type SensorLinkSource = {
  smartLifeBinding?: unknown;
  tuyaDeviceId?: string | null;
  sensorMappings?: ReadonlyArray<{ readingType?: string | null }> | null;
};

export function hasTemperatureSensor(item: SensorLinkSource): boolean {
  if (item.smartLifeBinding) return true;
  if (typeof item.tuyaDeviceId === "string" && item.tuyaDeviceId.trim().length > 0) return true;
  return Boolean(item.sensorMappings?.some((mapping) => mapping.readingType === "temperature"));
}
