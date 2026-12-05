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
const LINK = "src/app/api/root/organizations/[id]/proposal/link/route.ts";
const REVOKE = "src/app/api/root/organizations/[id]/proposal/links/[linkId]/route.ts";
const MAIL = { to: ["client@cafe.example"], subject: "КП WeSetup", message: "Добрый день!" };

class ProposalRecipientError extends Error {
  constructor() {
    super("Получатель в Telegram или MAX не найден — обновите страницу");
    this.name = "ProposalRecipientError";
  }
}

type Outcome = "ok" | "overflow" | "mail-failed" | "telegram-only" | "partial" | "recipient";
/** Объекты из песочницы vm — с её прототипами: сравниваем по содержимому. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value ?? null)) as unknown;
const NOBODY = { email: [], telegram: [], max: [] };
const INDIVIDUAL = { cycle: "year", tiers: [...DEFAULT_INDIVIDUAL_TIERS] };

function load(file: string, outcome: Outcome) {
  const audits: Array<{ action: string; entityId?: string; details: Record<string, unknown> }> = [];
  const inputs: Array<Record<string, unknown>> = [];
  const sends: Array<Record<string, unknown>> = [];
  const revokes: Array<[string, string]> = [];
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
      CLIENT_PROPOSAL_REVOKE_AUDIT: "client_proposal.revoke",
      renderClientProposal: async (_id: string, input: Record<string, unknown>) => {
        render(input);
        return { bytes: Buffer.from("%PDF-1.3"), fileName: "КП WeSetup — ООО «БФС».pdf", warnings: [] };
      },
      sendClientProposal: async (args: { input: Record<string, unknown> } & Record<string, unknown>) => {
        render(args.input);
        sends.push(args);
        if (outcome === "recipient") throw new ProposalRecipientError();
        const olga = { userId: "user-1", name: "Ольга Иванова" };
        if (outcome === "mail-failed") {
          return { result: { ok: false, error: "Почта недоступна" }, telegram: [], max: [], warnings: ["Почта: Почта недоступна"], linkId: null, delivered: NOBODY };
        }
        if (outcome === "telegram-only") {
          return { result: null, telegram: [{ ...olga, ok: true }], max: [], warnings: [], linkId: "link-1", delivered: { ...NOBODY, telegram: ["Ольга Иванова"] } };
        }
        if (outcome === "partial") {
          return {
            result: { ok: false, error: "Почта недоступна" },
            telegram: [{ ...olga, ok: true }],
            max: [],
            warnings: ["Почта: Почта недоступна"],
            linkId: "link-1",
            delivered: { ...NOBODY, telegram: ["Ольга Иванова"] },
          };
        }
        return {
          result: { ok: true, via: "personal", from: "manager@wesetup.example" },
          telegram: [],
          max: [],
          warnings: [],
          linkId: "link-1",
          delivered: { ...NOBODY, email: ["client@cafe.example"] },
        };
      },
      createClientProposalLink: async (_id: string, input: Record<string, unknown>) => {
        render(input);
        return { linkId: "link-9", url: "https://wesetup.example/kp/c/link-9.sig", warnings: ["Промокод снят"] };
      },
      ProposalRecipientError,
      saveIndividualPrices: async (organizationId: string, input: Record<string, unknown>, sentBy: string | null) =>
        void saved.push({ organizationId, input, sentBy }),
    },
    "@/lib/proposal/pdf": { PROPOSAL_OVERFLOW_MESSAGE, ProposalOverflowError },
    "@/lib/proposal/link.server": {
      revokeProposalLink: async (organizationId: string, linkId: string) => {
        revokes.push([organizationId, linkId]);
        return linkId === "link-1";
      },
    },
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
  const DELETE = fakeModule.exports.DELETE as (request: Request, ctx: { params: Promise<{ id: string; linkId: string }> }) => Promise<Response>;
  const read = async (response: Response) => {
    const json = response.headers.get("content-type")?.includes("application/json") ? ((await response.json()) as Record<string, unknown>) : null;
    return { status: response.status, json };
  };
  const post = async (body: Record<string, unknown>) =>
    read(
      await POST(new Request("https://wesetup.example/api/root/organizations/org-1/proposal", { method: "POST", body: JSON.stringify(body) }), {
        params: Promise.resolve({ id: "org-1" }),
      }),
    );
  const remove = async (linkId: string) =>
    read(await DELETE(new Request(`https://wesetup.example/api/root/organizations/org-1/proposal/links/${linkId}`, { method: "DELETE" }), { params: Promise.resolve({ id: "org-1", linkId }) }));
  return { post, remove, audits, inputs, saved, sends, revokes };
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

test("отправка: не выбран ни один канал — 400; адреса без темы — 400", async () => {
  const { post, sends } = load(SEND, "ok");
  const none = await post({ message: "Текст", plan: "standard" });
  assert.equal(none.status, 400);
  assert.equal(none.json?.error, "Выберите, куда отправить КП: почта, Telegram или MAX");
  const noSubject = await post({ to: ["client@cafe.example"], message: "Текст", plan: "standard" });
  assert.equal(noSubject.status, 400);
  assert.equal(noSubject.json?.error, "Укажите тему письма");
  assert.equal(sends.length, 0);
});

test("отправка только в Telegram — 200 без почты; в сервер уходят каналы, текст и галочка PDF", async () => {
  const { post, sends, audits, saved } = load(SEND, "telegram-only");
  const response = await post({ message: "Текст **жирный**", telegram: ["user-1", "user-1"], attachPdf: false, plan: "standard" });
  assert.equal(response.status, 200);
  assert.deepEqual(plain(sends[0].email), null);
  assert.deepEqual(plain(sends[0].telegram), ["user-1"]);
  assert.deepEqual(plain(sends[0].max), []);
  assert.equal(sends[0].attachPdf, false);
  assert.equal(sends[0].message, "Текст **жирный**");
  assert.deepEqual(plain(response.json?.delivered), { email: [], telegram: ["Ольга Иванова"], max: [] });
  assert.equal(saved.length, 1, "delivered — the KP prices are saved for the invoice");
  const details = audits[0].details;
  assert.equal(audits[0].action, "client_proposal.send");
  assert.deepEqual(plain(details.channels), { email: [], telegram: ["Ольга Иванова"], max: [], link: false });
  assert.equal(details.attachPdf, false);
  assert.equal(details.message, "Текст **жирный**");
  assert.deepEqual(plain(details.telegram), ["user-1"]);
  assert.deepEqual(plain(details.to), []);
  assert.equal(details.subject, null);
  assert.equal(details.linkId, "link-1");
});

test("отправка: почта не ушла, Telegram — да — 200 с итогами и предупреждениями", async () => {
  const { post, audits } = load(SEND, "partial");
  const response = await post({ ...MAIL, telegram: ["user-1"], plan: "standard" });
  assert.equal(response.status, 200);
  assert.deepEqual(plain(response.json?.telegram), [{ userId: "user-1", name: "Ольга Иванова", ok: true }]);
  assert.deepEqual(plain(response.json?.warnings), ["Почта: Почта недоступна"]);
  assert.equal(audits[0].action, "client_proposal.send");
  assert.equal(audits[0].details.subject, "КП WeSetup");
  assert.equal(audits[0].details.attachPdf, true, "on by default");
});

test("отправка: ничего не ушло — 503 с причиной; получатель не найден — 400", async () => {
  const failed = load(SEND, "mail-failed");
  const response = await failed.post({ ...MAIL, plan: "standard" });
  assert.equal(response.status, 503);
  assert.equal(response.json?.error, "Почта недоступна");
  assert.equal(failed.audits[0].action, "client_proposal.send_failed");
  const stranger = load(SEND, "recipient");
  const missing = await stranger.post({ message: "Текст", telegram: ["stranger"], plan: "standard" });
  assert.equal(missing.status, 400);
  assert.equal(missing.json?.error, "Получатель в Telegram или MAX не найден — обновите страницу");
  assert.equal(stranger.audits.length, 0);
});

test("ссылка без отправки: 200 с адресом, в аудите — канал «ссылка», цены КП сохраняются", async () => {
  const { post, audits, saved, inputs } = load(LINK, "ok");
  const response = await post({ plan: "premium", layout: "short", individual: INDIVIDUAL });
  assert.equal(response.status, 200);
  assert.deepEqual(plain(response.json), { url: "https://wesetup.example/kp/c/link-9.sig", linkId: "link-9", warnings: ["Промокод снят"] });
  assert.equal(inputs[0].layout, "short");
  assert.equal(audits[0].action, "client_proposal.send");
  assert.deepEqual(plain(audits[0].details.channels), { email: [], telegram: [], max: [], link: true });
  assert.equal(audits[0].details.linkId, "link-9");
  assert.equal(audits[0].details.layout, "short");
  assert.deepEqual(plain(audits[0].details.individual), { ...INDIVIDUAL, objects: null });
  assert.equal(saved.length, 1);
});

test("ссылка без отправки: лист не помещается — 422, ничего не пишется", async () => {
  const { post, audits, saved } = load(LINK, "overflow");
  const response = await post({ plan: "premium", individual: INDIVIDUAL });
  assert.equal(response.status, 422);
  assert.deepEqual(plain(response.json), { error: PROPOSAL_OVERFLOW_MESSAGE });
  assert.equal(audits.length + saved.length, 0);
});

test("отключить ссылку: 200 и запись в аудите; чужая, неизвестная или уже отключённая — 404", async () => {
  const { remove, audits, revokes } = load(REVOKE, "ok");
  const done = await remove("link-1");
  assert.equal(done.status, 200);
  assert.equal(done.json?.ok, true);
  assert.equal(typeof done.json?.revokedAt, "string");
  assert.deepEqual(revokes[0], ["org-1", "link-1"]);
  assert.equal(audits[0].action, "client_proposal.revoke");
  assert.equal(audits[0].details.linkId, "link-1");
  const missing = await remove("link-2");
  assert.equal(missing.status, 404);
  assert.equal(audits.length, 1);
});
