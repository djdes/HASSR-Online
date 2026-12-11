import { normalizeFinishedProductDocumentConfig } from "@/lib/finished-product-document";

/**
 * Выпуск продукции для поля «Наименование ПФ» журнала прослеживаемости:
 * строки бракеражного журнала готовой продукции (`finished_product`) точки
 * документа за последние FINISHED_OUTPUT_DAYS дней. Забракованное
 * («к реализации: нет») не предлагается: его не выпускали
 * (spec journal-receipts-reuse-2026-12-11, AC5).
 */
export const FINISHED_OUTPUT_TEMPLATE_CODE = "finished_product";
export const FINISHED_OUTPUT_DAYS = 14;
export const FINISHED_OUTPUT_LIMIT = 300;

export type FinishedOutput = {
  /** `<doc>:<row>` — ключ в списке. */
  key: string;
  productName: string;
  /** День изготовления (ISO), если записан. */
  madeAt: string;
  /** Время изготовления «HH:MM», если записано. */
  madeTime: string;
  /** «Результат взвешивания порционных блюд» как записан: «150», «200/10». */
  portionWeight: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function splitDateTime(value: string): { day: string; time: string } {
  const iso = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(value.trim());
  if (iso) return { day: iso[1], time: iso[2] ?? "" };
  const ru = /^(\d{2})[.-](\d{2})[.-](\d{4})(?:\s+(\d{2}:\d{2}))?/.exec(value.trim());
  if (ru) return { day: `${ru[3]}-${ru[2]}-${ru[1]}`, time: ru[4] ?? "" };
  return { day: "", time: "" };
}

export function buildFinishedOutputs(params: {
  documents: readonly { id: string; config: unknown }[];
  now?: Date;
}): FinishedOutput[] {
  const now = params.now ?? new Date();
  const sinceDay = new Date(now.getTime() - FINISHED_OUTPUT_DAYS * DAY_MS).toISOString().slice(0, 10);
  const byName = new Map<string, FinishedOutput>();

  for (const document of params.documents) {
    const config = normalizeFinishedProductDocumentConfig(document.config);
    for (const row of config.rows) {
      const productName = row.productName.trim();
      if (!productName || row.releaseAllowed === "no") continue;
      const { day, time } = splitDateTime(row.productionDateTime);
      if (day && day < sinceDay) continue;
      const output: FinishedOutput = {
        key: `${document.id}:${row.id}`,
        productName,
        madeAt: day,
        madeTime: time,
        portionWeight: (row.portionWeight ?? "").trim(),
      };
      // Одно наименование — одна строка списка: самое свежее изготовление.
      const nameKey = productName.toLowerCase();
      const previous = byName.get(nameKey);
      if (!previous || compareOutputs(output, previous) < 0) byName.set(nameKey, output);
    }
  }

  return Array.from(byName.values()).sort(compareOutputs).slice(0, FINISHED_OUTPUT_LIMIT);
}

/** Свежие сверху; без даты — в конце, по алфавиту. */
function compareOutputs(a: FinishedOutput, b: FinishedOutput): number {
  const left = `${a.madeAt} ${a.madeTime}`;
  const right = `${b.madeAt} ${b.madeTime}`;
  if (left !== right) {
    if (!a.madeAt) return 1;
    if (!b.madeAt) return -1;
    return left < right ? 1 : -1;
  }
  return a.productName.localeCompare(b.productName, "ru");
}

export function matchesFinishedOutputQuery(output: FinishedOutput, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return output.productName.toLowerCase().includes(needle);
}
