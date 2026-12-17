import { prettifyKey } from "@/lib/field-labels";

type FieldCopy = { label?: unknown } | undefined;

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function templateLabel(fields: unknown, key: string): string | undefined {
  if (!Array.isArray(fields)) return undefined;
  for (const field of fields) {
    if (!field || typeof field !== "object") continue;
    const record = field as { key?: unknown; label?: unknown };
    if (record.key === key) return text(record.label);
  }
  return undefined;
}

/**
 * Подпись поля на карточке записи журнала (`/journals/[code]/[entryId]`).
 *
 * Карточка знала только общий словарь ключей, и поля «Мониторинга ККТ»
 * (`controlParameter`, `actualValue`, `withinLimit`) выходили сырыми
 * ключами (2026-12-17). Порядок источников:
 *  1. подпись из схемы шаблона — её человек видел, когда заполнял;
 *     если она совпадает с русской подписью каталога, показываем перевод
 *     на язык интерфейса (своё название организации не переводим);
 *  2. перевод каталога `journalFields.<code>.<key>`;
 *  3. общий словарь карточки;
 *  4. разобранный ключ.
 */
export function resolveEntryFieldLabel(
  key: string,
  input: {
    templateFields: unknown;
    localized?: Record<string, FieldCopy>;
    canonical?: Record<string, FieldCopy>;
    dictionary: Record<string, string>;
  }
): string {
  const source = templateLabel(input.templateFields, key);
  const localized = text(input.localized?.[key]?.label);
  if (source) {
    const canonical = text(input.canonical?.[key]?.label);
    return localized && source === canonical ? localized : source;
  }
  return localized ?? text(input.dictionary[key]) ?? prettifyKey(key);
}
