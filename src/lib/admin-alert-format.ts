/**
 * Единый вид уведомлений администраторам в Telegram: иконка и жирный
 * заголовок (первая строка — она же тема письма), детали в цитате, чтобы
 * сообщение выделялось в общем чате, затем итог и ссылка-действие.
 *
 * Значения полей и строки — уже готовый Telegram-HTML: экранирует вызывающий.
 */
export type AdminAlertField = readonly [icon: string, label: string, valueHtml: string];

export type AdminAlert = {
  icon: string;
  title: string;
  /** Короткая подпись под заголовком курсивом: источник, способ. */
  subtitle?: string | null;
  fields?: ReadonlyArray<AdminAlertField | null | false | undefined>;
  /** Произвольные строки после полей (списки, пояснения). */
  lines?: ReadonlyArray<string | null | false | undefined>;
  /** Итог или что сделать — отдельной строкой. */
  note?: string | null;
  action?: { label: string; url: string } | null;
};

const escapeAttr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function formatAdminAlert(alert: AdminAlert): string {
  const out = [`${alert.icon} <b>${alert.title}</b>`];
  if (alert.subtitle) out.push(`<i>${alert.subtitle}</i>`);
  const fields = (alert.fields ?? []).filter((field): field is AdminAlertField => Boolean(field));
  if (fields.length) {
    out.push("", `<blockquote>${fields.map(([icon, label, value]) => `${icon} ${label}: <b>${value}</b>`).join("\n")}</blockquote>`);
  }
  const lines = (alert.lines ?? []).filter((line): line is string => typeof line === "string" && line.length > 0);
  if (lines.length) out.push(...(fields.length ? [] : [""]), ...lines);
  if (alert.note) out.push(alert.note);
  if (alert.action) out.push(`👉 <a href="${escapeAttr(alert.action.url)}">${alert.action.label}</a>`);
  return out.join("\n");
}

/** Строка «оплату распознал Сбер» для заказа, отмеченного сверкой выписки (rawResult заказа). */
export function bankRecognitionNote(rawResult: unknown): string | null {
  if (!rawResult || typeof rawResult !== "object") return null;
  const raw = rawResult as { source?: unknown; matchedBy?: unknown; kind?: unknown };
  if (raw.source !== "sber-statement") return null;
  const how = raw.matchedBy === "number" ? "по номеру счёта" : raw.kind === "balance-credit" ? "по ИНН плательщика" : "по ИНН и сумме";
  return `🏦 Сбер: оплата распознана автоматически ${how}`;
}
