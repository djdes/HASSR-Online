import assert from "node:assert/strict";
import test from "node:test";
import { formatAdminAlert } from "./admin-alert-format";
import { adminNotificationEmail } from "./platform-admin-mail";

test("admin alert: bold title first, details in a quote, note and link last", () => {
  const text = formatAdminAlert({
    icon: "💳",
    title: "Оплата по счёту №125 получена",
    subtitle: "Сбер · распознано автоматически по номеру счёта",
    fields: [["🏢", "Плательщик", "ООО &quot;РАНКОН&quot;"], null, ["💰", "Сумма", "23 413 ₽"]],
    note: "✅ Счёт отмечен оплаченным, тариф подключён.",
    action: { label: "Открыть счета", url: "https://wesetup.ru/root/invoices?a=1&b=2" },
  });
  assert.equal(text, [
    "💳 <b>Оплата по счёту №125 получена</b>",
    "<i>Сбер · распознано автоматически по номеру счёта</i>",
    "",
    "<blockquote>🏢 Плательщик: <b>ООО &quot;РАНКОН&quot;</b>\n💰 Сумма: <b>23 413 ₽</b></blockquote>",
    "✅ Счёт отмечен оплаченным, тариф подключён.",
    '👉 <a href="https://wesetup.ru/root/invoices?a=1&amp;b=2">Открыть счета</a>',
  ].join("\n"));
  const mail = adminNotificationEmail(text);
  assert.equal(mail.subject, "WeSetup · 💳 Оплата по счёту №125 получена");
  assert.match(mail.bodyHtml, /<blockquote style=/);
});

test("admin alert without fields keeps extra lines separated from the title", () => {
  assert.equal(formatAdminAlert({ icon: "💬", title: "Новый ответ", lines: ["• один"] }), "💬 <b>Новый ответ</b>\n\n• один");
});

test("bank recognition note only for orders settled from the Sber statement", async () => {
  const { bankRecognitionNote } = await import("./admin-alert-format");
  assert.equal(bankRecognitionNote({ source: "sber-statement", matchedBy: "number" }), "🏦 Сбер: оплата распознана автоматически по номеру счёта");
  assert.equal(bankRecognitionNote({ source: "sber-statement", kind: "balance-credit" }), "🏦 Сбер: оплата распознана автоматически по ИНН плательщика");
  assert.equal(bankRecognitionNote({ manual: true }), null);
  assert.equal(bankRecognitionNote(null), null);
});
