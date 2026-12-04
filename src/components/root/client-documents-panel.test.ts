import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

/*
 * «Документы клиенту» в карточке клиента (2026-12-04): окно КП — «Объектов у
 * клиента» со строкой «В КП: …», «Цены действуют до», заполнение по прошлому
 * КП и «Начать заново»; окно счёта — «По индивидуальной цене из КП»; плитка
 * КП — открытия веб-версии. Логика — в чистых функциях `client-documents.ts`
 * (там и тесты); здесь — что панель их подключает, и тексты во всех языках.
 */

const SOURCE = readFileSync(path.join(process.cwd(), "src/components/root/client-documents-panel.tsx"), "utf8");

function block(name: string): string {
  const start = SOURCE.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} not found`);
  const next = SOURCE.indexOf("\nfunction ", start + 1);
  return SOURCE.slice(start, next === -1 ? undefined : next);
}

test("панель рисуется из свежих props: после router.refresh() — новые данные", () => {
  assert.match(SOURCE, /const ctx = initial;/);
  assert.doesNotMatch(SOURCE, /useState\(initial\)/);
});

test("окно КП: объекты, строка на сеть, срок цен, заполнение по прошлому КП и «Начать заново»", () => {
  const dialog = block("ProposalDialog") + block("IndividualPricesEditor");
  for (const id of ["proposal-objects", "proposal-network", "proposal-valid-until", "proposal-prefilled", "proposal-restart"]) {
    assert.ok(dialog.includes(`data-testid="${id}"`), id);
  }
  assert.match(dialog, /proposalDialogFields\(ctx\.proposal\.last, \{ about: ctx\.proposal\.about \}\)/);
  assert.match(dialog, /proposalDialogFields\(null, \{ about: ctx\.proposal\.about \}\)/, "«Начать заново» — поля по умолчанию");
  assert.match(dialog, /proposalNetworkPreview\(/);
  assert.match(dialog, /objectsDraftError\(/);
  assert.match(dialog, /validUntilError\(/);
  assert.match(dialog, /validUntilBounds\(/);
  assert.match(dialog, /individual: \{ on: individualOn, cycle, tiers, objects \}/);
  assert.doesNotMatch(dialog, /objects: ""/, "no placeholder objects");
  assert.doesNotMatch(dialog, /validUntil: ""/, "no placeholder validity date");
});

test("окно счёта: переключатель цен КП, тариф и период из КП, промокод не уходит, ориентир по цене КП", () => {
  const dialog = block("InvoiceDialog");
  assert.ok(dialog.includes('data-testid="invoice-individual"'));
  assert.match(dialog, /invoiceDialogDefaults\(ctx\.invoice\)/);
  assert.match(dialog, /invoiceDraft\(\{/);
  assert.match(dialog, /JSON\.stringify\(\{ \.\.\.draft\.body, payerEmail:/);
  assert.match(dialog, /t\("invoice\.individual", \{ date: fmtDate\(stored\.sentAt\) \}\)/);
});

test("окно счёта: выключили цены КП — точки как сегодня, включили — снова объекты из КП", () => {
  const dialog = block("InvoiceDialog");
  assert.match(dialog, /setUseIndividual\(on\);\s*setPoints\(invoiceDefaultPoints\(ctx\.invoice, on\)\);/);
});

test("плитка КП: открытия веб-версии последнего КП или «Ссылку ещё не открывали»", () => {
  assert.match(SOURCE, /t\("proposal\.opened", \{ count: ctx\.proposal\.link\.openCount/);
  assert.match(SOURCE, /t\("proposal\.notOpened"\)/);
  assert.ok(SOURCE.includes('data-testid="proposal-opens"'));
});

const NEW_KEYS = {
  proposal: ["objects", "objectsHint", "objectsError", "networkPreview", "validUntil", "validUntilHint", "validUntilError", "prefilled", "restart", "opened", "notOpened"],
  invoice: ["individual", "individualHint", "individualEstimate"],
} as const;

test("новые тексты — во всех словарях (ru, en, uz), открытия — с формами множественного числа", () => {
  for (const locale of ["ru", "en", "uz"]) {
    const messages = JSON.parse(readFileSync(path.join(process.cwd(), `src/i18n/messages/${locale}.json`), "utf8")) as {
      rootClientDocuments: Record<string, Record<string, unknown>>;
    };
    const section = messages.rootClientDocuments;
    for (const [group, keys] of Object.entries(NEW_KEYS)) {
      for (const key of keys) {
        const value = section[group]?.[key];
        assert.equal(typeof value, "string", `${locale}: rootClientDocuments.${group}.${key}`);
        assert.ok((value as string).trim().length > 0, `${locale}: rootClientDocuments.${group}.${key} is empty`);
      }
    }
    assert.match(section.proposal.opened as string, /\{count, plural,/, `${locale}: opened is plural`);
    assert.match(section.proposal.opened as string, /\{date\}/, `${locale}: opened names the date`);
    assert.match(section.proposal.networkPreview as string, /\{line\}/, `${locale}: network preview`);
    assert.match(section.proposal.prefilled as string, /\{date\}/, `${locale}: prefilled`);
    assert.match(section.invoice.individual as string, /\{date\}/, `${locale}: invoice switch`);
    assert.match(section.invoice.individualHint as string, /\{plan\}.*\{cycle\}/, `${locale}: invoice hint`);
    assert.match(section.invoice.individualEstimate as string, /\{amount\}.*\{price\}/, `${locale}: invoice estimate`);
  }
});
