import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import { DEFAULT_INDIVIDUAL_TIERS } from "./proposal/individual";
import { proposalLinkUrl } from "./proposal/link";

/*
 * Серверная часть «Документов клиенту» (2026-12-04), которую тесты маршрутов
 * подменяют целиком: отправка КП создаёт веб-версию до письма и кладёт её
 * ссылку в письмо, неотправленное письмо удаляет строку; цены КП сохраняются
 * для счёта (КП без них — очищает); счёт по ценам КП берёт их только из
 * организации и без промокода, а без сохранённых цен — 409.
 */

process.env.NEXTAUTH_SECRET ||= "client-documents-test-secret-0123456789";

const FILE = path.join(process.cwd(), "src/lib/client-documents.server.ts");
const require = createRequire(FILE);
/** Объекты из песочницы vm — с её прототипами: сравниваем по содержимому. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;
/** `Prisma.DbNull` — сравнивается по ссылке: колонка очищается SQL NULL. */
const DB_NULL = { dbNull: true };
const TIERS = [...DEFAULT_INDIVIDUAL_TIERS];

type Args = Record<string, unknown>;
type Mail = "sent" | "refused" | "throws";

function harness(opts: { mail?: Mail; storedPrices?: unknown } = {}) {
  const calls: Array<[string, Args]> = [];
  let links = 0;
  const db = {
    organization: {
      findUnique: async (args: Args) => {
        calls.push(["organization.findUnique", args]);
        return { type: "restaurant", individualPricesJson: opts.storedPrices ?? null };
      },
      update: async (args: Args) => {
        calls.push(["organization.update", args]);
        return {};
      },
    },
    platformMailSender: {
      findUnique: async () => ({ fromName: "Анна Петрова", position: "Менеджер", phone: null, fromEmail: "anna@wesetup.example", enabled: true, verifiedAt: new Date() }),
    },
    user: {
      findUnique: async () => ({ name: "Анна", email: "anna@wesetup.example", contactEmail: null, phone: null, positionTitle: null, platformTitle: null, platformRole: null }),
    },
  };
  const mocks: Record<string, unknown> = {
    "@prisma/client": { Prisma: { DbNull: DB_NULL } },
    "@/lib/db": { db },
    "@/lib/document-org-block.server": {
      loadDocumentOrgBlock: async () => ({ org: { shortName: "ООО «БФС»", inn: "7700000000", directorName: null, directorPost: null } }),
    },
    "@/lib/email": { renderEmailLayout: (subject: string, body: string) => `<h1>${subject}</h1>${body}` },
    "@/lib/invoices/build": { invoiceFilename: () => "invoice.pdf", invoiceRequisitesReady: () => true },
    "@/lib/invoices/service": {
      createInvoiceOrder: async (args: Args) => {
        calls.push(["createInvoiceOrder", args]);
        return { ok: true, orderId: 7, amountRub: 179880, created: true };
      },
      renderInvoice: async () => null,
    },
    "@/lib/platform-access.server": { platformViewerForSession: async () => null },
    "@/lib/platform-mail.server": {
      sendStaffEmail: async (args: Args) => {
        calls.push(["sendStaffEmail", args]);
        if (opts.mail === "throws") throw new Error("SMTP упал");
        return opts.mail === "refused" ? { ok: false, error: "Почта не настроена" } : { ok: true, via: "personal", from: "anna@wesetup.example" };
      },
    },
    "@/lib/proposal": {
      renderProposalPdf: async (vars: Args) => {
        calls.push(["renderProposalPdf", vars]);
        return new Uint8Array([37, 80, 68, 70]);
      },
    },
    "@/lib/proposal/link.server": {
      createProposalLink: async (args: Args) => {
        links += 1;
        calls.push(["createProposalLink", args]);
        return `cmxlink${links}`;
      },
      deleteProposalLink: async (id: string) => {
        calls.push(["deleteProposalLink", { id }]);
      },
      lastProposalLink: async () => null,
    },
    "@/lib/proposal/root.server": {
      resolveProposalForm: async (form: { sphere: string; companyName: string; promoCode: string | null }) => ({
        vars: { sphere: form.sphere, companyName: form.companyName, promoCode: form.promoCode },
        warnings: [],
      }),
      listProposalPromoOptions: async () => [],
    },
    "@/lib/root-client-card.server": { loadClientContacts: async () => ({ owner: { id: "owner-1", email: "owner@bfs.example" } }) },
    "@/lib/client-documents-package.server": { loadPackageCandidates: async () => ({ contract: null, invoice: null }) },
    "@/lib/closing-documents/requisites": { readPlatformRequisites: async () => null },
    "@/lib/tariffs": { readPlanPricing: async () => ({ rates: {}, legacyMonthlyRub: 0 }) },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const source = ts.transpileModule(readFileSync(FILE, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    process,
    require: (name: string) => (name in mocks ? mocks[name] : require(name)),
  });
  const named = (name: string) => calls.filter(([call]) => call === name).map(([, args]) => args);
  const linkFlow = () => calls.map(([name]) => name).filter((name) => ["createProposalLink", "sendStaffEmail", "deleteProposalLink"].includes(name));
  return { named, linkFlow, mod: fakeModule.exports as Record<string, (...args: never[]) => Promise<unknown>> & { INDIVIDUAL_PRICES_MISSING: string } };
}

const INPUT = {
  plan: "premium",
  addressee: "Генеральному директору Ивановой Анне Сергеевне",
  greeting: "Уважаемая Анна Сергеевна!",
  extras: { ppk: true, equipment: false },
  promoCode: null,
  individual: { cycle: "month", tiers: TIERS, objects: 120 },
  about: null,
  included: null,
  validUntil: "2026-12-31",
};
const SEND = { organizationId: "org-1", input: INPUT, to: ["client@bfs.example"], subject: "КП WeSetup", message: "Добрый день!", senderUserId: "root-1" };
type SendResult = { result: { ok: boolean }; warnings: string[]; linkId: string | null };

test("отправка КП: веб-версия создаётся до письма с отправленными переменными, ссылка на неё — в письме", async () => {
  const { named, linkFlow, mod } = harness();
  const sent = (await mod.sendClientProposal(SEND as never)) as SendResult;
  assert.deepEqual(linkFlow(), ["createProposalLink", "sendStaffEmail"], "the row exists before the letter carries its link");
  const [link] = named("createProposalLink");
  assert.equal(link.organizationId, "org-1");
  assert.equal(link.sentById, "root-1");
  assert.equal(link.sentByName, "Анна Петрова");
  const vars = plain(link.vars) as Record<string, unknown>;
  assert.equal(vars.companyName, "ООО «БФС»");
  assert.equal(vars.plan, "premium");
  assert.equal(vars.addressee, INPUT.addressee);
  assert.deepEqual(vars.individual, INPUT.individual);
  assert.equal(vars.validUntil, "2026-12-31");
  const [mail] = named("sendStaffEmail");
  assert.ok(String(mail.html).includes(`href="${proposalLinkUrl("cmxlink1")}"`), "the letter links the web version of this KP");
  assert.match(String(mail.html), /Посмотреть предложение в браузере/);
  assert.deepEqual(plain(mail.to), ["client@bfs.example"]);
  const [attachment] = mail.attachments as Array<{ filename: string; contentType: string }>;
  assert.equal(attachment.contentType, "application/pdf");
  assert.equal(attachment.filename, "КП WeSetup — ООО «БФС».pdf");
  assert.equal(sent.linkId, "cmxlink1");
  assert.equal(sent.result.ok, true);
});

test("вариант КП из окна — в переменных PDF и веб-версии; без варианта — переменные без него («Подробно»)", async () => {
  const letter = harness();
  await letter.mod.sendClientProposal({ ...SEND, input: { ...INPUT, layout: "letter" } } as never);
  assert.equal((plain(letter.named("renderProposalPdf")[0]) as Record<string, unknown>).layout, "letter");
  assert.equal((plain(letter.named("createProposalLink")[0].vars) as Record<string, unknown>).layout, "letter");
  const classic = harness();
  await classic.mod.sendClientProposal(SEND as never);
  assert.equal((plain(classic.named("renderProposalPdf")[0]) as Record<string, unknown>).layout, undefined);
});

test("письмо не ушло: строка веб-версии удаляется, ссылки в ответе нет", async () => {
  const { named, linkFlow, mod } = harness({ mail: "refused" });
  const sent = (await mod.sendClientProposal(SEND as never)) as SendResult;
  assert.deepEqual(linkFlow(), ["createProposalLink", "sendStaffEmail", "deleteProposalLink"]);
  assert.equal(named("deleteProposalLink")[0].id, "cmxlink1");
  assert.equal(sent.linkId, null);
  assert.equal(sent.result.ok, false);
});

test("отправка упала с ошибкой: строка веб-версии удаляется, ошибка уходит дальше", async () => {
  const { named, linkFlow, mod } = harness({ mail: "throws" });
  await assert.rejects(mod.sendClientProposal(SEND as never), /SMTP упал/);
  assert.deepEqual(linkFlow(), ["createProposalLink", "sendStaffEmail", "deleteProposalLink"]);
  assert.equal(named("deleteProposalLink")[0].id, "cmxlink1");
});

test("цены КП для счёта: тариф, период, строки, объекты, дата и отправитель; КП без них очищает колонку", async () => {
  const { named, mod } = harness();
  const before = Date.now();
  await mod.saveIndividualPrices("org-1" as never, INPUT as never, "Анна Петрова" as never);
  await mod.saveIndividualPrices("org-1" as never, { ...INPUT, individual: { cycle: "year", tiers: TIERS } } as never, null as never);
  await mod.saveIndividualPrices("org-1" as never, { ...INPUT, individual: null } as never, "Анна Петрова" as never);
  const [withObjects, withoutObjects, cleared] = named("organization.update").map((args) => args as { where: Args; data: { individualPricesJson: unknown } });
  assert.deepEqual(plain(withObjects.where), { id: "org-1" });
  const { sentAt, ...stored } = plain(withObjects.data.individualPricesJson) as Record<string, unknown>;
  assert.deepEqual(stored, { plan: "premium", cycle: "month", tiers: TIERS, objects: 120, sentBy: "Анна Петрова" });
  assert.ok(typeof sentAt === "string" && Date.parse(sentAt) >= before - 1000, "sentAt is the send time, ISO");
  const second = plain(withoutObjects.data.individualPricesJson) as Record<string, unknown>;
  assert.equal(second.cycle, "year");
  assert.equal(second.objects, null);
  assert.equal(second.sentBy, null);
  assert.equal(cleared.data.individualPricesJson, DB_NULL, "a KP without individual prices clears the column");
});

const STORED = { plan: "premium", cycle: "month", tiers: TIERS, objects: 120, sentAt: "2026-12-04T10:00:00.000Z", sentBy: "Анна Петрова" };
const INVOICE = { organizationId: "org-1", tier: "premium", cycle: "month", points: 120, promoCode: "ROMASHKA10", payerEmail: null, issuedByUserId: "root-1" };

test("счёт по ценам КП: цены — из организации, промокод не уходит, цена за объект — по строке", async () => {
  const { named, mod } = harness({ storedPrices: STORED });
  const issued = (await mod.issueClientInvoice({ ...INVOICE, individual: true } as never)) as Args;
  const [order] = named("createInvoiceOrder");
  assert.deepEqual(plain(order.individual), STORED, "the prices stored with the organization, never from the request");
  assert.equal(order.promoCode, null);
  assert.deepEqual(plain(order.target), { tier: "premium", cycle: "month", points: 120 });
  assert.equal(order.allowIndividual, true);
  assert.equal(order.userId, "owner-1");
  assert.equal(order.email, "owner@bfs.example");
  assert.equal(issued.ok, true);
  assert.equal(issued.individualPriceRub, 1499);
});

test("счёт по ценам КП без сохранённых или с испорченными ценами — 409, счёт не создаётся", async () => {
  const broken = [null, { plan: "premium", cycle: "month", tiers: "сломано", sentAt: STORED.sentAt }, { ...STORED, tiers: [{ from: 2, priceRub: 1000 }] }, { ...STORED, sentAt: "вчера" }];
  for (const storedPrices of broken) {
    const { named, mod } = harness({ storedPrices });
    const issued = (await mod.issueClientInvoice({ ...INVOICE, individual: true } as never)) as Args;
    assert.deepEqual(plain(issued), { ok: false, status: 409, error: mod.INDIVIDUAL_PRICES_MISSING }, JSON.stringify(storedPrices));
    assert.match(mod.INDIVIDUAL_PRICES_MISSING, /Индивидуальные цены не сохранены/);
    assert.equal(named("createInvoiceOrder").length, 0);
  }
});

test("счёт по прайсу: сохранённые цены не читаются и не уходят, промокод — как ввели", async () => {
  const { named, mod } = harness({ storedPrices: STORED });
  const issued = (await mod.issueClientInvoice({ ...INVOICE, individual: false } as never)) as Args;
  const [order] = named("createInvoiceOrder");
  assert.equal(order.individual, null);
  assert.equal(order.promoCode, "ROMASHKA10");
  assert.equal(issued.individualPriceRub, null);
  assert.equal(named("organization.findUnique").length, 0, "the stored prices are read only for an invoice at the KP price");
});
