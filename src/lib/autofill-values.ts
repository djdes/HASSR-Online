/**
 * Правдоподобные значения для автозаполнения замеров (2026-12-13).
 *
 * ПОЧЕМУ: прежний генератор брал значение равномерно по ВСЕЙ норме и
 * округлял до целого. Регулярно выходили ровно +6, −18, 25,0 °C и
 * влажность 74 % — формально в норме, но проверяющий первым делом смотрит
 * на значения у границы. Кроме того, соседние дни прыгали от края до края
 * (+2 → +6), а живой холодильник так себя не ведёт.
 *
 * Теперь:
 *   - значение берётся из «внутренней полосы» нормы — с запасом от границ;
 *   - день ко дню значение меняется плавно (гладкий шум по дням);
 *   - второй и третий замер дня — рядом с первым, а не случайные.
 * Функции чистые и детерминированные: один и тот же день и прибор дают
 * одно и то же значение при повторном прогоне.
 */

const MS_DAY = 86_400_000;

/** FNV-1a → [0, 1]. Лучше перемешивает похожие строки, чем `h*31`. */
export function fnvUnit(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  // Финальное перемешивание, чтобы младшие биты тоже были случайны.
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x2c1b3c6d) >>> 0;
  hash ^= hash >>> 12;
  return (hash >>> 0) / 0xffffffff;
}

function dayNumber(dateKey: string): number {
  const time = Date.parse(`${dateKey.slice(0, 10)}T00:00:00.000Z`);
  return Number.isFinite(time) ? Math.floor(time / MS_DAY) : 0;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Гладкий шум по дням: [0, 1], соседние дни близки. */
export function smoothDailyNoise(seedKey: string, dateKey: string, periodDays = 4): number {
  const t = dayNumber(dateKey) / periodDays;
  const i = Math.floor(t);
  const f = t - i;
  const a = fnvUnit(`${seedKey}:${i}`);
  const b = fnvUnit(`${seedKey}:${i + 1}`);
  return a + (b - a) * smoothstep(f);
}

function roundTo(value: number, decimals: number): number {
  const k = 10 ** decimals;
  return Math.round(value * k) / k;
}

/**
 * Внутренняя полоса нормы: запас 15 % ширины, но не меньше шага
 * округления. Узкая норма (запас съедает всё) — середина нормы.
 */
export function innerBand(low: number, high: number, decimals: number): [number, number] {
  const step = 10 ** -decimals;
  const margin = Math.max((high - low) * 0.15, step);
  const lo = low + margin;
  const hi = high - margin;
  if (lo > hi) {
    const mid = roundTo((low + high) / 2, decimals);
    return [mid, mid];
  }
  return [lo, hi];
}

/**
 * Замер в норме: `seedKey` — стабильный ключ прибора/помещения (не дата),
 * `slotIndex` — номер замера за день (0 — первый).
 */
export function realisticReading(params: {
  min: number | null;
  max: number | null;
  seedKey: string;
  dateKey: string;
  slotIndex?: number;
  decimals?: number;
}): number | null {
  const { min, max, seedKey, dateKey } = params;
  const slotIndex = params.slotIndex ?? 0;
  const decimals = params.decimals ?? 0;
  if (min == null && max == null) return null;
  if (min != null && max == null) return min;
  if (min == null && max != null) return max;
  if (min === max) return min;

  const low = Math.min(min as number, max as number);
  const high = Math.max(min as number, max as number);
  const [lo, hi] = innerBand(low, high, decimals);
  if (lo === hi) return lo;

  const base = lo + (hi - lo) * smoothDailyNoise(seedKey, dateKey);
  let value = base;
  if (slotIndex > 0) {
    // Следующий замер дня — рядом: сдвиг до 15 % полосы, но хотя бы шаг.
    const spread = Math.max((hi - lo) * 0.15, 10 ** -decimals);
    const shift = (fnvUnit(`${seedKey}:${dateKey}:slot${slotIndex}`) * 2 - 1) * spread;
    value = base + shift;
  }
  const rounded = roundTo(Math.min(hi, Math.max(lo, value)), decimals);
  // После округления значение не должно сесть на границу нормы.
  if (rounded <= low || rounded >= high) return roundTo((lo + hi) / 2, decimals);
  return rounded;
}
