import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import * as clientDocuments from "@/lib/client-documents";
import { DEFAULT_INDIVIDUAL_TIERS } from "@/lib/proposal/individual";
import { PROPOSAL_OVERFLOW_MESSAGE, ProposalOverflowError } from "@/lib/proposal/pdf";
import { mskToday } from "@/lib/proposal/validity";

/*
 * КП из карточки клиента с индивидуальными ценами (2026-12-04): лист,
 * который не помещается на A4, — ответ 422 с понятным текстом, а не 500;
 * в аудит отправки пишутся индивидуальные цены, промокод с ними не действует.
 */

const require = createRequire(import.meta.url);
const PREVIEW = "src/app/api/root/organizations/[id]/proposal/route.ts";
const SEND = "src/app/api/root/organizations/[id]/proposal/send/route.ts";
const MAIL = { to: ["client@cafe.example"], subject: "КП WeSetup", message: "Добрый день!" };
const INDIVIDUAL = { cycle: "year", tiers: [...DEFAULT_INDIVIDUAL_TIERS] };

function load(file: string, outcome: "ok" | "overflow" | "mail-failed") {
  const audits: Array<{ action: string; details: Record<string, unknown> }> = [];
  const inputs: Array<Record<string, unknown>> = [];
  const saved: Array<{ organizationId: string; input: Record<string, unknown>; sentBy: string | null }> = [];
  const render = (input: Record<string, unknown>) => {
    inputs.push(input);
    if (outcome === "overflow") throw new ProposalOverflowError("restaurant");
  };
  const mocks: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/auth-helpers": { requireRoot: async () => ({ user: { id: "root-1", name: "Анна Петрова" } }) },
    "@/lib/audit-log": { recordAuditLog: async (entry: { action: string; details: Record<string, unknown> }) => void audits.push(entry) },
    "@/lib/client-documents": clientDocuments,
    "@/lib/client-documents.server": {
      CLIENT_PROPOSAL_AUDIT: "client_proposal.send",
      renderClientProposal: async (_id: string, input: Record<string, unknown>) => {
        render(input);
        return { bytes: Buffer.from("%PDF-1.3"), fileName: "КП WeSetup — ООО «БФС».pdf", warnings: [] };
      },
      sendClientProposal: async (args: { input: Record<string, unknown> }) => {
        render(args.input);
        if (outcome === "mail-failed") return { result: { ok: false, error: "Почта недоступна" }, warnings: [], linkId: null };
        return { result: { ok: true, via: "personal", from: "manager@wesetup.example" }, warnings: [], linkId: "link-1" };
      },
      saveIndividualPrices: async (organizationId: string, input: Record<string, unknown>, sentBy: string | null) =>
        void saved.push({ organizationId, input, sentBy }),
    },
    "@/lib/proposal/pdf": { PROPOSAL_OVERFLOW_MESSAGE, ProposalOverflowError },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const source = ts.transpileModule(readFileSync(path.join(process.cwd(), file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    Response,
    Request,
    Uint8Array,
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  const POST = fakeModule.exports.POST as (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  const post = async (body: Record<string, unknown>) => {
    const response = await POST(new Request("https://wesetup.example/api/root/organizations/org-1/proposal", { method: "POST", body: JSON.stringify(body) }), {
      params: Promise.resolve({ id: "org-1" }),
    });
    const json = response.headers.get("content-type")?.includes("application/json") ? ((await response.json()) as Record<string, unknown>) : null;
    return { status: response.status, json };
  };
  return { post, audits, inputs, saved };
}

test("PDF не помещается на A4 — скачивание отвечает 422 с понятным текстом", async () => {
  const { post } = load(PREVIEW, "overflow");
  const response = await post({ plan: "premium", individual: INDIVIDUAL });
  assert.equal(response.status, 422);
  assert.deepEqual(response.json, { error: PROPOSAL_OVERFLOW_MESSAGE });
});

test("PDF не помещается на A4 — отправка отвечает 422, в аудит ничего не пишется", async () => {
  const { post, audits } = load(SEND, "overflow");
  const response = await post({ ...MAIL, plan: "premium", individual: INDIVIDUAL });
  assert.equal(response.status, 422);
  assert.deepEqual(response.json, { error: PROPOSAL_OVERFLOW_MESSAGE });
  assert.equal(audits.length, 0);
});

test("индивидуальные цены и тексты доходят до отрисовки; в аудите — цены, промокода нет", async () => {
  const { post, audits, inputs } = load(SEND, "ok");
  const response = await post({ ...MAIL, plan: "premium", promoCode: "ROMASHKA10", individual: INDIVIDUAL, about: "О сервисе", included: ["Пункт"] });
  assert.equal(response.status, 200);
  assert.deepEqual(inputs[0].individual, { ...INDIVIDUAL, objects: null });
  assert.equal(inputs[0].about, "О сервисе");
  assert.deepEqual(inputs[0].included, ["Пункт"]);
  assert.deepEqual(audits[0].details.individual, { ...INDIVIDUAL, objects: null });
  assert.equal(audits[0].details.promoCode, null);
});

test("скачивание PDF без индивидуальных цен работает как раньше", async () => {
  const { post, inputs } = load(PREVIEW, "ok");
  const response = await post({ plan: "standard", promoCode: "ROMASHKA10" });
  assert.equal(response.status, 200);
  assert.equal(inputs[0].promoCode, "ROMASHKA10");
  assert.equal(inputs[0].individual, null);
});

test("успешная отправка: цены для счёта сохраняются, в аудите все поля окна и ссылка", async () => {
  const { post, audits, saved } = load(SEND, "ok");
  const individual = { ...INDIVIDUAL, objects: 120 };
  // Через месяц по Москве: 31.12 по году UTC вечером 31 декабря — уже вчера (сервер отвечает 400).
  const validUntil = mskToday(new Date(Date.now() + 30 * 86_400_000));
  const response = await post({
    ...MAIL,
    plan: "premium",
    addressee: "Генеральному директору Ивановой Анне Сергеевне",
    greeting: "Уважаемая Анна Сергеевна!",
    individual,
    validUntil,
  });
  assert.equal(response.status, 200);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].organizationId, "org-1");
  assert.equal(saved[0].sentBy, "Анна Петрова");
  assert.deepEqual(saved[0].input.individual, individual);
  assert.equal(audits[0].action, "client_proposal.send");
  const details = audits[0].details;
  assert.equal(details.addressee, "Генеральному директору Ивановой Анне Сергеевне");
  assert.equal(details.greeting, "Уважаемая Анна Сергеевна!");
  assert.equal(details.about, null);
  assert.equal(details.included, null);
  assert.equal(details.validUntil, validUntil);
  assert.deepEqual(details.individual, individual);
  assert.equal(details.linkId, "link-1");
  // Вариант не выбран — «Подробно».
  assert.equal(details.layout, "detailed");
});

test("письмо не ушло: цены для счёта не трогаются, в аудите ошибки — те же поля без ссылки", async () => {
  const { post, audits, saved } = load(SEND, "mail-failed");
  const response = await post({ ...MAIL, plan: "premium", individual: INDIVIDUAL, about: "О сервисе", included: ["Пункт"] });
  assert.equal(response.status, 503);
  assert.equal(saved.length, 0);
  assert.equal(audits[0].action, "client_proposal.send_failed");
  assert.equal(audits[0].details.about, "О сервисе");
  assert.deepEqual(audits[0].details.included, ["Пункт"]);
  assert.equal(audits[0].details.validUntil, null);
  assert.deepEqual(audits[0].details.individual, { ...INDIVIDUAL, objects: null });
  assert.equal(Object.hasOwn(audits[0].details, "linkId"), false);
});

test("отправка без индивидуальных цен тоже обновляет сохранённые цены (очищает их)", async () => {
  const { post, saved } = load(SEND, "ok");
  const response = await post({ ...MAIL, plan: "standard" });
  assert.equal(response.status, 200);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].input.individual, null);
});

test("вариант КП из окна доходит до отправки и пишется в аудит — и удачной, и неудачной", async () => {
  const ok = load(SEND, "ok");
  assert.equal((await ok.post({ ...MAIL, plan: "standard", layout: "letter" })).status, 200);
  assert.equal(ok.inputs[0].layout, "letter");
  assert.equal(ok.audits[0].action, "client_proposal.send");
  assert.equal(ok.audits[0].details.layout, "letter");
  const failed = load(SEND, "mail-failed");
  assert.equal((await failed.post({ ...MAIL, plan: "standard", layout: "letter" })).status, 503);
  assert.equal(failed.audits[0].action, "client_proposal.send_failed");
  assert.equal(failed.audits[0].details.layout, "letter");
});

test("скачивание PDF: вариант доходит до отрисовки; неизвестный вариант — 400", async () => {
  const { post, inputs } = load(PREVIEW, "ok");
  assert.equal((await post({ plan: "standard", layout: "short" })).status, 200);
  assert.equal(inputs[0].layout, "short");
  assert.equal((await post({ plan: "standard", layout: "bogus" })).status, 400);
  assert.equal(inputs.length, 1);
});
