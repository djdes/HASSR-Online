import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import * as clientDocuments from "@/lib/client-documents";
import { MAX_POINTS } from "@/lib/tariff-plans";

/*
 * «Счёт клиенту» из карточки (2026-12-04): с `individual: true` сумма — по
 * индивидуальным ценам последнего КП, которые сервер берёт сам (браузер
 * присылает только флаг); промокод с ними не уходит; в аудите — флаг и цена.
 */

const require = createRequire(import.meta.url);
const FILE = "src/app/api/root/organizations/[id]/invoices/route.ts";
const ORDER = { id: 77, tariffKey: "premium_month", points: 120, amountRub: 179_880, description: "Тариф «Премиум»" };

type Issue = Record<string, unknown>;

function load(outcome: "ok" | "no-prices") {
  const audits: Array<{ action: string; details: Record<string, unknown> }> = [];
  const issues: Issue[] = [];
  const mocks: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/auth-helpers": { requireRoot: async () => ({ user: { id: "root-1", name: "Анна Петрова" } }) },
    "@/lib/audit-log": { recordAuditLog: async (entry: { action: string; details: Record<string, unknown> }) => void audits.push(entry) },
    "@/lib/client-documents": clientDocuments,
    "@/lib/client-documents.server": {
      issueClientInvoice: async (args: Issue) => {
        issues.push(args);
        if (outcome === "no-prices") return { ok: false, status: 409, error: "Индивидуальные цены не сохранены: отправьте клиенту КП с индивидуальными ценами" };
        return { ok: true, order: ORDER, created: true, individualPriceRub: args.individual ? 1499 : null };
      },
    },
    "@/lib/tariff-plans": { MAX_POINTS },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const source = ts.transpileModule(readFileSync(path.join(process.cwd(), FILE), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    Response,
    Request,
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  const POST = fakeModule.exports.POST as (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  const post = async (body: Record<string, unknown>) => {
    const response = await POST(new Request("https://wesetup.example/api/root/organizations/org-1/invoices", { method: "POST", body: JSON.stringify(body) }), {
      params: Promise.resolve({ id: "org-1" }),
    });
    return { status: response.status, json: (await response.json()) as Record<string, unknown> };
  };
  return { post, audits, issues };
}

test("individual: true — the flag goes to the server side, the promo code does not; the audit records the price", async () => {
  const { post, audits, issues } = load("ok");
  const response = await post({ tier: "premium", cycle: "month", points: 120, promoCode: "ROMASHKA10", individual: true });
  assert.equal(response.status, 200);
  assert.equal(issues[0].individual, true);
  assert.equal(issues[0].promoCode, null);
  assert.equal(Object.hasOwn(issues[0], "tiers"), false, "цены из браузера не принимаются");
  assert.equal(audits[0].action, "client_invoice.issue");
  assert.equal(audits[0].details.individual, true);
  assert.equal(audits[0].details.individualPriceRub, 1499);
});

test("no stored KP prices — 409 with the server's message, nothing audited", async () => {
  const { post, audits } = load("no-prices");
  const response = await post({ tier: "premium", cycle: "month", points: 120, individual: true });
  assert.equal(response.status, 409);
  assert.equal(response.json.error, "Индивидуальные цены не сохранены: отправьте клиенту КП с индивидуальными ценами");
  assert.equal(audits.length, 0);
});

test("without the flag — list price as before, the promo code is passed", async () => {
  const { post, audits, issues } = load("ok");
  const response = await post({ tier: "standard", cycle: "year", points: 2, promoCode: "ROMASHKA10" });
  assert.equal(response.status, 200);
  assert.equal(issues[0].individual, false);
  assert.equal(issues[0].promoCode, "ROMASHKA10");
  assert.equal(audits[0].details.individual, false);
  assert.equal(audits[0].details.individualPriceRub, null);
});
