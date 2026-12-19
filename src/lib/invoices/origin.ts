import type { AdminAlertField } from "@/lib/admin-alert-format";
import { escapeHtml } from "@/lib/html-escape";

/**
 * Кто выставил счёт — для заметки админу «🧾 Выставлен счёт»: сам клиент в
 * кабинете или система по сценарию (автопродление CRM). Без пометки по
 * уведомлению не понять, ждать ли оплату от клиента (19.12.2026, счёт №129).
 */
export type InvoiceOrigin =
  | { kind: "manual" }
  | { kind: "auto"; reason: string };

export function invoiceOriginField(
  origin: InvoiceOrigin,
  actor: { name: string | null; email: string | null } | null,
): AdminAlertField {
  if (origin.kind === "auto") {
    return ["🤖", "Как выставлен", `Автовыставление — ${escapeHtml(origin.reason)}`];
  }
  const who = [actor?.name?.trim(), actor?.email?.trim()].filter(Boolean);
  const suffix = who.length === 2 ? `${who[0]} (${who[1]})` : who[0];
  return ["✋", "Как выставлен", `Вручную пользователем${suffix ? ` — ${escapeHtml(suffix)}` : ""}`];
}
