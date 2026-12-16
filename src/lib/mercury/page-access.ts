import { ACCEPTANCE_DOCUMENT_TEMPLATE_CODES } from "@/lib/acceptance-document";

/**
 * Кто открывает «Входящие ВСД» (2026-12-16): руководство и те, кто видит
 * хотя бы один журнал приёмки — гашение ВСД пишет строку в такой журнал.
 * `readable` — коды журналов человека (`getAllowedJournalCodes`), null — все.
 */
export function mercuryPageAllowed(fullAccess: boolean, readable: string[] | null): boolean {
  if (fullAccess || readable === null) return true;
  return ACCEPTANCE_DOCUMENT_TEMPLATE_CODES.some((code) => readable.includes(code));
}
