export const TEMPERATURE_HISTORY_CODES = ["cold_equipment_control", "temp_control", "climate_control"];

export type TemperaturePoint = { time: string; temperature: number; humidity: number | null };
export type SensorHistoryMapping = {
  templateId: string;
  readingType: string;
  lastReadingAt: Date | null;
  lastValue: string | null;
};

function finiteReading(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Use real timestamps and values; absent readings must never become zero. */
export function equipmentTemperatureHistory(
  entries: ReadonlyArray<{ createdAt: Date; data: unknown }>,
  mappings: ReadonlyArray<SensorHistoryMapping>,
  since: Date
): TemperaturePoint[] {
  const points = new Map<string, TemperaturePoint>();
  const add = (at: Date | null, temperature: number | null, humidity: number | null) => {
    if (!at || !Number.isFinite(at.getTime()) || at < since || temperature === null) return;
    const time = at.toISOString();
    const key = `${time}:${temperature}`;
    const previous = points.get(key);
    points.set(key, { time, temperature, humidity: humidity ?? previous?.humidity ?? null });
  };
  for (const entry of entries) {
    if (!entry.data || typeof entry.data !== "object" || Array.isArray(entry.data)) continue;
    const data = entry.data as Record<string, unknown>;
    add(entry.createdAt, finiteReading(data.temperature), finiteReading(data.humidity));
  }
  for (const mapping of mappings) {
    if (mapping.readingType !== "temperature") continue;
    const humidity = mappings.find((m) => m.readingType === "humidity" &&
      m.templateId === mapping.templateId && m.lastReadingAt?.getTime() === mapping.lastReadingAt?.getTime());
    add(mapping.lastReadingAt, finiteReading(mapping.lastValue), finiteReading(humidity?.lastValue));
  }
  return [...points.values()].sort((a, b) => a.time.localeCompare(b.time));
}

/** The current journal is preferred; old deployments can still use their legacy template. */
export function temperatureCollectionTemplate<T extends { code: string }>(templates: readonly T[]): T | null {
  return templates.find((t) => t.code === "cold_equipment_control") ??
    templates.find((t) => t.code === "temp_control") ?? null;
}
