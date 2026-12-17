/**
 * Журнал «Мониторинг ККТ» (`ccp_monitoring`) — журнал записей: каждое
 * измерение в критической контрольной точке плана ХАССП — отдельная
 * `JournalEntry` с полями ниже. Блок ППК «ККТ» сверяет эти записи с
 * пределами точек (`src/lib/ppk/ccp-monitoring.ts`), поэтому ключи полей
 * менять нельзя.
 *
 * Поля — один источник для сида шаблона (`prisma/seed.ts`) и образца
 * бланка (`journal-sample-fixtures.ts`).
 */
import { parseMeasurement } from "@/lib/ppk/ccp-monitoring";

export const CCP_MONITORING_TEMPLATE_CODE = "ccp_monitoring";

export const CCP_MONITORING_FIELDS = [
  { key: "ccpName", label: "Название ККТ", type: "text", required: true },
  { key: "controlParameter", label: "Параметр контроля", type: "text", required: true },
  { key: "criticalLimit", label: "Критический предел", type: "text", required: true },
  { key: "actualValue", label: "Фактическое значение", type: "text", required: true },
  { key: "withinLimit", label: "В пределах нормы", type: "boolean", required: true },
  {
    key: "correctiveAction",
    label: "Корректирующее действие",
    type: "text",
    required: false,
    showIf: { field: "withinLimit", equals: false },
  },
] as const;

/**
 * Критический предел из текста записи: «Не менее 35», «не ниже +75 °C»,
 * «≤ −18 °C», «+2…+6 °C», «от 2 до 6». Без чисел или без понятного
 * направления («75 °C», «по техкарте») — `null`: тогда «В пределах нормы»
 * остаётся отметкой человека.
 */
export type CcpCriticalLimit = {
  min: number | null;
  max: number | null;
  minStrict: boolean;
  maxStrict: boolean;
};

type LimitNumber = { value: number; index: number; end: number; afterDash: boolean };

function limitNumbers(text: string): LimitNumber[] {
  const out: LimitNumber[] = [];
  const re = /([+-]?)\s*(\d+(?:\.\d+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    // «2-6», «2 °C - 6 °C»: дефис сразу за числом — знак диапазона, а не минус.
    const afterDash = match[1] === "-" && /\d\s*(?:°\s*[cс])?\s*$/.test(text.slice(0, match.index));
    const negative = match[1] === "-" && !afterDash;
    const value = Number(match[2]);
    if (!Number.isFinite(value)) continue;
    out.push({ value: negative ? -value : value, index: match.index, end: match.index + match[0].length, afterDash });
  }
  return out;
}

type LimitWord = { kind: "min" | "max"; strict: boolean; index: number; end: number };

// Порядок важен: сначала отрицания и составные знаки — в «не более» есть
// «более», в «не выше» — «выше», в «>=» — «>». Вложенное слово уже занятого
// места не считается.
const LIMIT_WORDS: Array<[RegExp, LimitWord["kind"], boolean]> = [
  [/не\s+менее|не\s+ниже|не\s+меньше|>=|=>|≥|\bmin\b|мин(?:имум|\.)/gu, "min", false],
  [/не\s+более|не\s+выше|не\s+больше|<=|=<|≤|\bmax\b|макс(?:имум|\.)/gu, "max", false],
  [/(?:^|\s)от(?=[\s\d+-])/gu, "min", false],
  [/(?:^|\s)до(?=[\s\d+-])/gu, "max", false],
  [/более|больше|выше|>/gu, "min", true],
  [/менее|меньше|ниже|</gu, "max", true],
];

function limitWords(text: string): LimitWord[] {
  const words: LimitWord[] = [];
  for (const [re, kind, strict] of LIMIT_WORDS) {
    for (const match of text.matchAll(re)) {
      const index = match.index ?? 0;
      const end = index + match[0].length;
      if (words.some((word) => index < word.end && end > word.index)) continue;
      words.push({ kind, strict, index, end });
    }
  }
  return words.sort((a, b) => a.index - b.index);
}

export function parseCcpCriticalLimit(raw: unknown): CcpCriticalLimit | null {
  if (typeof raw !== "string") return null;
  const text = raw
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[−–—]/g, "-")
    .replace(/минус\s*/g, "-")
    .replace(/плюс\s*/g, "+")
    .replace(/(\d),(\d)/g, "$1.$2");
  const numbers = limitNumbers(text);
  if (numbers.length === 0) return null;

  const range = (a: number, b: number): CcpCriticalLimit => ({
    min: Math.min(a, b),
    max: Math.max(a, b),
    minStrict: false,
    maxStrict: false,
  });

  // «2…6», «+2..+6», «2-6», «2 ÷ 6», «2 °C … 6 °C».
  for (let i = 0; i + 1 < numbers.length; i += 1) {
    const next = numbers[i + 1];
    const between = text.slice(numbers[i].end, next.index);
    if (next.afterDash && /^\s*(?:°\s*[cс])?\s*$/.test(between)) return range(numbers[i].value, next.value);
    if (/^\s*(?:°\s*[cс])?\s*(?:\.{2,3}|…|÷)\s*$/.test(between)) return range(numbers[i].value, next.value);
  }

  const words = limitWords(text);
  const minWord = words.find((word) => word.kind === "min") ?? null;
  const maxWord = words.find((word) => word.kind === "max") ?? null;
  const numberAfter = (word: LimitWord | null) => (word ? numbers.find((n) => n.index >= word.end) ?? null : null);
  const minNumber = numberAfter(minWord);
  const maxNumber = numberAfter(maxWord);

  // «от 2 до 6», «не ниже 2 и не выше 6».
  if (minWord && maxWord) {
    if (!minNumber || !maxNumber || minNumber === maxNumber) return null;
    // «от −18 до −22» — тот же диапазон, что «от −22 до −18».
    if (minNumber.value > maxNumber.value) return range(minNumber.value, maxNumber.value);
    return { min: minNumber.value, max: maxNumber.value, minStrict: minWord.strict, maxStrict: maxWord.strict };
  }
  // Одно направление — число сразу за словом: «не ниже 75 °C, 2 мин».
  if (minWord && minNumber) return { min: minNumber.value, max: null, minStrict: minWord.strict, maxStrict: false };
  if (maxWord && maxNumber) return { min: null, max: maxNumber.value, minStrict: false, maxStrict: maxWord.strict };
  return null;
}

/**
 * «В пределах нормы» по фактическому значению и критическому пределу
 * записи. `null` — посчитать нельзя (нет числа или предел не разобран),
 * тогда решает отметка человека.
 *
 * Раньше это была только галочка, по умолчанию «Нет»: запись «39,9 при
 * пределе „не менее 35“» уходила в журнал как выход за предел и слала
 * тревогу (2026-12-17).
 */
export function computeCcpWithinLimit(actualValue: unknown, criticalLimit: unknown): boolean | null {
  const limit = parseCcpCriticalLimit(criticalLimit);
  if (!limit) return null;
  const value =
    typeof actualValue === "number" ? actualValue : typeof actualValue === "string" ? parseMeasurement(actualValue) : null;
  if (value === null || !Number.isFinite(value)) return null;
  const aboveMin = limit.min === null || (limit.minStrict ? value > limit.min : value >= limit.min);
  const belowMax = limit.max === null || (limit.maxStrict ? value < limit.max : value <= limit.max);
  return aboveMin && belowMax;
}

/**
 * Данные записи с посчитанным «В пределах нормы». Посчитать удалось —
 * значение из расчёта, иначе остаётся то, что поставил человек.
 */
export function withCcpWithinLimit<T extends Record<string, unknown>>(data: T): T {
  const computed = computeCcpWithinLimit(data.actualValue, data.criticalLimit);
  if (computed === null || data.withinLimit === computed) return data;
  return { ...data, withinLimit: computed };
}

/**
 * Значение вне критического предела без корректирующего действия —
 * запись не принимается (владелец, 2026-12-17: «сделай обязательным
 * корректирующее действие при „Нет“»). «Нет» берётся из расчёта по пределу
 * и факту, а если посчитать нельзя — из отметки человека.
 */
export const CCP_CORRECTIVE_ACTION_REQUIRED_ERROR =
  "Значение вне критического предела — заполните «Корректирующее действие».";

export function ccpCorrectiveActionMissing(data: Record<string, unknown>): boolean {
  const withinLimit = computeCcpWithinLimit(data.actualValue, data.criticalLimit) ?? data.withinLimit;
  if (withinLimit !== false) return false;
  const action = data.correctiveAction;
  return typeof action !== "string" || action.trim() === "";
}

export type CcpWithinLimitFix = {
  id: string;
  organizationId: string;
  /** Что стояло: `null` — отметки не было. */
  from: boolean | null;
  to: boolean;
};

/**
 * Разовый пересчёт сохранённых записей ККТ (владелец, 2026-12-17:
 * «пересчитай старые записи ККТ»). В план идут только записи, где предел
 * и факт разобраны и посчитанное расходится с сохранённым; записи, которые
 * посчитать нельзя, остаются как есть.
 */
export function planCcpWithinLimitFixes(
  entries: ReadonlyArray<{ id: string; organizationId: string; data: unknown }>
): CcpWithinLimitFix[] {
  const fixes: CcpWithinLimitFix[] = [];
  for (const entry of entries) {
    if (!entry.data || typeof entry.data !== "object" || Array.isArray(entry.data)) continue;
    const data = entry.data as Record<string, unknown>;
    const to = computeCcpWithinLimit(data.actualValue, data.criticalLimit);
    if (to === null) continue;
    const from = typeof data.withinLimit === "boolean" ? data.withinLimit : null;
    if (from === to) continue;
    fixes.push({ id: entry.id, organizationId: entry.organizationId, from, to });
  }
  return fixes;
}
