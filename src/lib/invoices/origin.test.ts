import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { formatAdminAlert } from "@/lib/admin-alert-format";
import { invoiceOriginField } from "./origin";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

describe("пометка «как выставлен» в заметке о счёте", () => {
  it("клиент сам — вручную, с именем и почтой", () => {
    const field = invoiceOriginField({ kind: "manual" }, { name: "Муханов Антон", email: "a@b.ru" });
    assert.deepEqual(field, ["✋", "Как выставлен", "Вручную пользователем — Муханов Антон (a@b.ru)"]);
    assert.match(formatAdminAlert({ icon: "🧾", title: "Выставлен счёт №1", fields: [field] }), /Как выставлен: <b>Вручную пользователем/);
  });

  it("без пользователя — просто «вручную», имя экранируется", () => {
    assert.equal(invoiceOriginField({ kind: "manual" }, null)[2], "Вручную пользователем");
    assert.equal(invoiceOriginField({ kind: "manual" }, { name: "<b>", email: null })[2], "Вручную пользователем — &lt;b&gt;");
  });

  it("сценарий — автовыставление с причиной", () => {
    assert.deepEqual(invoiceOriginField({ kind: "auto", reason: "продление по сценарию CRM" }, null), [
      "🤖",
      "Как выставлен",
      "Автовыставление — продление по сценарию CRM",
    ]);
  });

  it("каждый вызов deliverInvoice указывает, кто выставил", () => {
    assert.match(read("src/app/api/payments/invoice/route.ts"), /deliverInvoice\([^)]*\{ kind: "manual" \}\)/);
    assert.match(read("src/app/api/balance/topup/route.ts"), /deliverInvoice\([^)]*\{ kind: "manual" \}\)/);
    assert.match(read("src/lib/lifecycle/job.server.ts"), /deliverInvoice\([^)]*kind: "auto"/);
  });
});
