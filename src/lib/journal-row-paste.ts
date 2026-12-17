/**
 * Общие мелочи вставки скопированных строк (`journal-row-clipboard.ts`):
 * чтение строк из буфера браузера и подстановки, одинаковые для всех
 * журналов.
 */

/** Объект из буфера, иначе null: буфер правится руками и чужими версиями. */
export function pasteRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Строка из буфера: всё, что не строка (и не число), — пусто. */
export function pasteText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

/** Свои колонки строки (`custom:<id>` → текст): пустые и не строки — прочь. */
export function pasteTextCells(value: unknown): Record<string, string> | undefined {
  const record = pasteRecord(value);
  if (!record) return undefined;
  const cells = Object.fromEntries(
    Object.entries(record)
      .map(([key, cell]) => [key, pasteText(cell)] as const)
      .filter(([, cell]) => cell !== "")
  );
  return Object.keys(cells).length > 0 ? cells : undefined;
}

/**
 * Сотрудник из копии, которого нет среди сотрудников документа (уволен,
 * строка из другой организации). Пустой список — судить не по чему.
 */
export function isForeignEmployee(employeeId: string | null | undefined, employeeIds: ReadonlySet<string>): boolean {
  return employeeIds.size > 0 && Boolean(employeeId) && !employeeIds.has(employeeId!);
}

/** «09:05» → { hour: "09", minute: "05" }; не время — пусто. */
export function splitPasteTime(value: string): { hour: string; minute: string } {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return { hour: "", minute: "" };
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return { hour: "", minute: "" };
  return { hour: String(hour).padStart(2, "0"), minute: String(minute).padStart(2, "0") };
}

/** Часы и минуты строки → «09:05» для поля времени; неполное — пусто. */
export function joinPasteTime(hour: string | number | null | undefined, minute: string | number | null | undefined): string {
  if (hour === null || hour === undefined || hour === "" || minute === null || minute === undefined || minute === "") return "";
  const h = Number(hour);
  const m = Number(minute);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return "";
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** «2026-12-17» или пусто: поле даты окна отдаёт ISO-день. */
export function pasteIsoDay(value: string): string {
  const trimmed = value.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : "";
}
