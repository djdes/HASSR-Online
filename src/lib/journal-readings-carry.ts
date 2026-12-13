/**
 * Число замеров в день переходит в новый документ (чистые функции, без БД).
 *
 * ПОЧЕМУ: у холодильников режим замеров (`readingMode`: 1/2/3 раза в день)
 * задаётся по каждой единице оборудования, у климата — сроки контроля
 * (`controlTimes`). Новый документ собирался из справочника с дефолтами
 * («1 раз», «10:00»), и клиент, перешедший на два замера, переделывал это
 * каждый период (2026-12-13). Теперь и ручное создание, и автосоздание
 * берут настройку из последнего документа того же журнала на том же
 * объекте. Состав строк — по-прежнему из справочника.
 */
import {
  CLIMATE_DOCUMENT_TEMPLATE_CODE,
  normalizeClimateControlTime,
} from "@/lib/climate-document";
import {
  COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE,
  COLD_EQUIPMENT_READING_MODES,
  type ColdEquipmentReadingModeId,
} from "@/lib/cold-equipment-document";

/** Журналы, у которых число замеров переносится из прошлого документа. */
export const READINGS_CARRY_TEMPLATE_CODES: ReadonlySet<string> = new Set([
  COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE,
  CLIMATE_DOCUMENT_TEMPLATE_CODE,
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readingMode(value: unknown): ColdEquipmentReadingModeId | null {
  return COLD_EQUIPMENT_READING_MODES.some((mode) => mode.id === value)
    ? (value as ColdEquipmentReadingModeId)
    : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/**
 * Холодильники: режим замеров каждой строки — как у той же строки прошлого
 * документа. Строка ищется по оборудованию справочника
 * (`sourceEquipmentId`), ручная — по своему id. Новое оборудование
 * остаётся с режимом по умолчанию.
 */
function inheritColdReadingModes(
  config: Record<string, unknown>,
  previous: Record<string, unknown>
): Record<string, unknown> {
  if (!Array.isArray(config.equipment) || !Array.isArray(previous.equipment)) return config;
  const bySource = new Map<string, ColdEquipmentReadingModeId>();
  const byId = new Map<string, ColdEquipmentReadingModeId>();
  for (const raw of previous.equipment) {
    const item = asRecord(raw);
    const mode = item ? readingMode(item.readingMode) : null;
    if (!item || !mode) continue;
    const source = nonEmptyString(item.sourceEquipmentId);
    if (source) bySource.set(source, mode);
    const id = nonEmptyString(item.id);
    if (id) byId.set(id, mode);
  }
  if (bySource.size === 0 && byId.size === 0) return config;

  let changed = false;
  const equipment = config.equipment.map((raw) => {
    const item = asRecord(raw);
    if (!item) return raw;
    const source = nonEmptyString(item.sourceEquipmentId);
    const id = nonEmptyString(item.id);
    const mode = source ? bySource.get(source) : id ? byId.get(id) : undefined;
    if (!mode || mode === item.readingMode) return raw;
    changed = true;
    return { ...item, readingMode: mode };
  });
  return changed ? { ...config, equipment } : config;
}

/** Климат: сроки контроля — как в прошлом документе (если они там заданы). */
function inheritClimateControlTimes(
  config: Record<string, unknown>,
  previous: Record<string, unknown>
): Record<string, unknown> {
  if (!Array.isArray(previous.controlTimes)) return config;
  const times = [
    ...new Set(
      previous.controlTimes
        .map(normalizeClimateControlTime)
        .filter((time): time is string => time !== null)
    ),
  ];
  if (times.length === 0) return config;
  const current = Array.isArray(config.controlTimes) ? config.controlTimes : [];
  if (current.length === times.length && current.every((time, index) => time === times[index])) {
    return config;
  }
  return { ...config, controlTimes: times };
}

/**
 * Конфиг нового документа с числом замеров из прошлого документа того же
 * журнала. Другие журналы, пустой прошлый конфиг или конфиг не-объект —
 * возвращаются как есть (та же ссылка).
 */
export function inheritReadingsFromPrevious<T>(
  templateCode: string,
  config: T,
  previousConfig: unknown
): T {
  const record = asRecord(config);
  const previous = asRecord(previousConfig);
  if (!record || !previous) return config;
  if (templateCode === COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE) {
    return inheritColdReadingModes(record, previous) as T;
  }
  if (templateCode === CLIMATE_DOCUMENT_TEMPLATE_CODE) {
    return inheritClimateControlTimes(record, previous) as T;
  }
  return config;
}
