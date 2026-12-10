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
type Messenger = "ok" | "fails" | "pdf-warning";

/** Сотрудники клиента с мессенджерами — как их отдаёт `db.user.findMany`. */
const CLIENT_USERS = [
  { id: "user-1", name: "Ольга Иванова", telegramChatId: "tg-100", maxIdentity: null },
  { id: "user-2", name: "Пётр Смирнов", telegramChatId: null, maxIdentity: { privateChatId: "max-200" } },
];
const SUMMARY = { planName: "Премиум", price: "1 499 ₽ за объект в месяц при оплате помесячно", trial: "14 дней — бесплатно и без карты", validUntil: null };

function harness(opts: { mail?: Mail; storedPrices?: unknown; telegram?: Messenger; max?: Messenger; audit?: unknown[]; history?: unknown[]; lastAudit?: unknown } = {}) {
  const calls: Array<[string, Args]> = [];
  let links = 0;
  const outcome = (kind: Messenger | undefined, target: { userId: string; name: string }, channel: string) => {
    const person = { userId: target.userId, name: target.name };
    return kind === "fails"
      ? { ...person, ok: false, error: `Не удалось отправить в ${channel}` }
      : kind === "pdf-warning"
        ? { ...person, ok: true, warning: `PDF в ${channel} не загрузился — ушла ссылка` }
        : { ...person, ok: true };
  };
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
      findMany: async (args: { where: { id: { in: string[] }; organizationId: string } }) => {
        calls.push(["user.findMany", args as unknown as Args]);
        return CLIENT_USERS.filter((user) => args.where.id.in.includes(user.id) && args.where.organizationId === "org-1");
      },
    },
    paymentOrder: { findFirst: async () => null },
    clientContract: { findFirst: async () => null },
    building: { count: async () => 3 },
    auditLog: {
      findFirst: async () => opts.lastAudit ?? null,
      findMany: async (args: Args) => {
        calls.push(["auditLog.findMany", args]);
        return opts.audit ?? [];
      },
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
    "@/lib/platform-access.server": { platformViewerForSession: async () => ({ superadmin: true, sections: [] }) },
    "@/lib/platform-mail.server": {
      sendStaffEmail: async (args: Args) => {
        calls.push(["sendStaffEmail", args]);
        if (opts.mail === "throws") throw new Error("SMTP упал");
        return opts.mail === "refused" ? { ok: false, error: "Почта не настроена" } : { ok: true, via: "personal", from: "anna@wesetup.example" };
      },
    },
    "@/lib/proposal": {
      renderProposalPdfAndSummary: async (vars: Args) => {
        calls.push(["renderProposalPdf", vars]);
        return { bytes: new Uint8Array([37, 80, 68, 70]), summary: SUMMARY };
      },
    },
    "@/lib/proposal/messengers.server": {
      sendProposalTelegram: async (target: { userId: string; name: string }, args: Args) => {
        calls.push(["sendProposalTelegram", { target, ...args }]);
        return outcome(opts.telegram, target, "Telegram");
      },
      sendProposalMax: async (target: { userId: string; name: string }, args: Args) => {
        calls.push(["sendProposalMax", { target, ...args }]);
        return outcome(opts.max, target, "MAX");
      },
      messengerBots: () => ({ telegram: true, max: false }),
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
      setProposalLinkChannels: async (id: string, channels: unknown) => {
        calls.push(["setProposalLinkChannels", { id, channels }]);
      },
      lastProposalLink: async () => null,
      listProposalHistory: async () => opts.history ?? [],
    },
    "@/lib/proposal/root.server": {
      resolveProposalForm: async (form: { sphere: string; companyName: string; promoCode: string | null }) => ({
        vars: { sphere: form.sphere, companyName: form.companyName, promoCode: form.promoCode },
        warnings: [],
      }),
      listProposalPromoOptions: async () => [],
    },
    "@/lib/root-client-card.server": {
      loadClientContacts: async () => ({
        owner: { id: "owner-1", name: "Ольга Иванова", email: "owner@bfs.example" },
        company: { emails: [], accountantEmail: null },
        people: [
          { id: "staff-0", name: "Без мессенджеров", position: null, email: null, telegram: false, max: false, isOwner: false, isActive: true, archived: false, isRoot: false },
          { id: "user-2", name: "Пётр Смирнов", position: "Технолог", email: null, telegram: false, max: true, isOwner: false, isActive: true, archived: false, isRoot: false },
          { id: "owner-1", name: "Ольга Иванова", position: "Директор", email: "owner@bfs.example", telegram: true, max: true, isOwner: true, isActive: true, archived: false, isRoot: false },
          { id: "gone-1", name: "Уволен", position: null, email: null, telegram: true, max: false, isOwner: false, isActive: false, archived: true, isRoot: false },
          { id: "root-9", name: "ROOT", position: null, email: null, telegram: true, max: false, isOwner: false, isActive: true, archived: false, isRoot: true },
        ],
      }),
    },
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
const SEND = {
  organizationId: "org-1",
  input: INPUT,
  email: { to: ["client@bfs.example"], subject: "КП WeSetup" },
  message: "Добрый **день**!",
  telegram: [] as string[],
  max: [] as string[],
  attachPdf: true,
  senderUserId: "root-1",
};
type SendResult = {
  result: { ok: boolean } | null;
  telegram: Array<Record<string, unknown>>;
  max: Array<Record<string, unknown>>;
  warnings: string[];
  linkId: string | null;
  delivered: { email: string[]; telegram: string[]; max: string[] };
};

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
  assert.match(String(mail.html), />Открыть предложение</);
  assert.match(String(mail.html), /<strong[^>]*>день<\/strong>/);
  assert.match(String(mail.html), /PDF-копия — во вложении: КП WeSetup — ООО «БФС»\.pdf/);
  assert.ok(String(mail.text).includes(`Открыть предложение: ${proposalLinkUrl("cmxlink1")}`), "a text part for mail apps without HTML");
  assert.deepEqual(plain(mail.to), ["client@bfs.example"]);
  const [attachment] = mail.attachments as Array<{ filename: string; contentType: string }>;
  assert.equal(attachment.contentType, "application/pdf");
  assert.equal(attachment.filename, "КП WeSetup — ООО «БФС».pdf");
  assert.equal(sent.linkId, "cmxlink1");
  assert.equal(sent.result?.ok, true);
  assert.deepEqual(plain(named("setProposalLinkChannels")), [
    { id: "cmxlink1", channels: { email: ["client@bfs.example"], telegram: [], max: [], link: false } },
  ]);
  assert.deepEqual(plain(sent.delivered), { email: ["client@bfs.example"], telegram: [], max: [] });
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
  assert.equal(sent.result?.ok, false);
});

test("отправка упала с ошибкой: строка веб-версии удаляется, ошибка уходит дальше", async () => {
  const { named, linkFlow, mod } = harness({ mail: "throws" });
  await assert.rejects(mod.sendClientProposal(SEND as never), /SMTP упал/);
  assert.deepEqual(linkFlow(), ["createProposalLink", "sendStaffEmail", "deleteProposalLink"]);
  assert.equal(named("deleteProposalLink")[0].id, "cmxlink1");
});

test("без вложения: письмо без PDF и без строки о вложении, в мессенджеры — тоже без файла", async () => {
  const { named, mod } = harness();
  await mod.sendClientProposal({ ...SEND, attachPdf: false, telegram: ["user-1"] } as never);
  const [mail] = named("sendStaffEmail");
  assert.deepEqual(plain(mail.attachments), []);
  assert.doesNotMatch(String(mail.html), /во вложении/);
  assert.doesNotMatch(String(mail.text), /во вложении/);
  const [telegram] = named("sendProposalTelegram");
  assert.equal(telegram.pdf, null);
});

test("мессенджеры: каждому — свой чат, текст окна, ссылка этого КП и PDF; каналы ссылки — имена", async () => {
  const { named, mod } = harness();
  const sent = (await mod.sendClientProposal({ ...SEND, email: null, telegram: ["user-1"], max: ["user-2"] } as never)) as SendResult;
  assert.equal(named("sendStaffEmail").length, 0, "no email recipients — no letter");
  const [telegram] = named("sendProposalTelegram");
  assert.deepEqual(plain(telegram.target), { userId: "user-1", name: "Ольга Иванова", chatId: "tg-100" });
  assert.equal(telegram.organizationId, "org-1");
  assert.equal(telegram.message, "Добрый **день**!");
  assert.equal(telegram.url, proposalLinkUrl("cmxlink1"));
  assert.equal((telegram.pdf as { filename: string }).filename, "КП WeSetup — ООО «БФС».pdf");
  const [max] = named("sendProposalMax");
  assert.deepEqual(plain(max.target), { userId: "user-2", name: "Пётр Смирнов", chatId: "max-200" });
  assert.equal(sent.result, null);
  assert.equal(sent.linkId, "cmxlink1");
  assert.deepEqual(plain(named("setProposalLinkChannels")[0].channels), { email: [], telegram: ["Ольга Иванова"], max: ["Пётр Смирнов"], link: false });
  assert.deepEqual(plain(sent.delivered), { email: [], telegram: ["Ольга Иванова"], max: ["Пётр Смирнов"] });
  // Ищем только сотрудников этой организации.
  assert.equal((named("user.findMany")[0].where as { organizationId: string }).organizationId, "org-1");
});

test("почта не ушла, а Telegram — да: ссылка остаётся с каналом Telegram, ошибка почты — в предупреждениях", async () => {
  const { named, linkFlow, mod } = harness({ mail: "refused", max: "pdf-warning" });
  const sent = (await mod.sendClientProposal({ ...SEND, telegram: ["user-1"], max: ["user-2"] } as never)) as SendResult;
  assert.deepEqual(linkFlow(), ["createProposalLink", "sendStaffEmail"], "the link is kept");
  assert.equal(sent.linkId, "cmxlink1");
  assert.deepEqual(plain(named("setProposalLinkChannels")[0].channels), { email: [], telegram: ["Ольга Иванова"], max: ["Пётр Смирнов"], link: false });
  assert.ok(sent.warnings.includes("Почта: Почта не настроена"), sent.warnings.join(" | "));
  assert.ok(sent.warnings.includes("MAX — Пётр Смирнов: PDF в MAX не загрузился — ушла ссылка"), sent.warnings.join(" | "));
});

test("ничего не ушло: ссылка удаляется; ошибки мессенджеров — в ответе", async () => {
  const { named, mod } = harness({ mail: "refused", telegram: "fails" });
  const sent = (await mod.sendClientProposal({ ...SEND, telegram: ["user-1"] } as never)) as SendResult;
  assert.equal(named("deleteProposalLink")[0].id, "cmxlink1");
  assert.equal(named("setProposalLinkChannels").length, 0);
  assert.equal(sent.linkId, null);
  assert.deepEqual(plain(sent.telegram), [{ userId: "user-1", name: "Ольга Иванова", ok: false, error: "Не удалось отправить в Telegram" }]);
  assert.deepEqual(plain(sent.delivered), { email: [], telegram: [], max: [] });
});

test("получатель не из этой организации — ошибка получателя до ссылки и письма", async () => {
  const { named, mod } = harness();
  await assert.rejects(
    mod.sendClientProposal({ ...SEND, telegram: ["user-1", "stranger"] } as never),
    (error: Error) => error.name === "ProposalRecipientError" && /не найден/.test(error.message),
  );
  assert.equal(named("createProposalLink").length, 0);
  assert.equal(named("sendStaffEmail").length, 0);
});

test("ссылка без отправки: строка с каналом «ссылка», адрес — подписанный, предупреждения листа — в ответе", async () => {
  const { named, mod } = harness();
  const created = (await mod.createClientProposalLink("org-1" as never, { ...INPUT, layout: "faq" } as never, "root-1" as never)) as { linkId: string; url: string; warnings: string[] };
  const [link] = named("createProposalLink");
  assert.deepEqual(plain(link.channels), { email: [], telegram: [], max: [], link: true });
  assert.equal(link.sentByName, "Анна Петрова");
  assert.equal((plain(link.vars) as Record<string, unknown>).layout, "faq");
  assert.equal(created.linkId, "cmxlink1");
  assert.equal(created.url, proposalLinkUrl("cmxlink1"));
  assert.deepEqual(created.warnings, []);
  assert.equal(named("sendStaffEmail").length, 0);
});

test("контекст окна: мессенджеры сотрудников (владелец первым), боты, история с почтой старых строк, «моё» КП, без текста письма", async () => {
  const history = [
    { id: "link-new", url: "u1", pdfUrl: "u1/pdf", sentAt: "2026-12-05T09:00:00.000Z", sentByName: "Анна", layout: "faq", plan: "premium", channels: { email: [], telegram: ["Ольга Иванова"], max: [], link: false }, openCount: 0, lastOpenedAt: null, revokedAt: null },
    { id: "link-old", url: "u2", pdfUrl: "u2/pdf", sentAt: "2026-12-04T09:00:00.000Z", sentByName: "Анна", layout: "detailed", plan: "standard", channels: null, openCount: 2, lastOpenedAt: "2026-12-04T12:00:00.000Z", revokedAt: null },
    { id: "link-lost", url: "u3", pdfUrl: "u3/pdf", sentAt: "2026-12-03T09:00:00.000Z", sentByName: null, layout: "detailed", plan: "standard", channels: null, openCount: 0, lastOpenedAt: null, revokedAt: null },
  ];
  const audit = [
    { details: { linkId: "link-new", to: [] } },
    { details: { linkId: "link-old", to: ["client@bfs.example", "buh@bfs.example"] } },
    { details: "сломано" },
  ];
  const lastAudit = { createdAt: new Date("2026-12-05T09:00:00.000Z"), userName: "Анна", userId: "root-1", details: { layout: "faq", telegram: ["owner-1"], message: "Свой текст" } };
  const { mod } = harness({ history, audit, lastAudit });
  const ctx = (await mod.loadClientDocumentsContext("org-1" as never, { user: { id: "root-1" } } as never)) as { proposal: Record<string, unknown> };
  const proposal = ctx.proposal;
  assert.deepEqual(plain(proposal.messengers), [
    { userId: "owner-1", name: "Ольга Иванова", position: "Директор", isOwner: true, telegram: true, max: true },
    { userId: "user-2", name: "Пётр Смирнов", position: "Технолог", isOwner: false, telegram: false, max: true },
  ]);
  assert.deepEqual(plain(proposal.bots), { telegram: true, max: false });
  const items = plain(proposal.history) as Array<{ id: string; channels: unknown }>;
  assert.deepEqual(items.map((item) => item.id), ["link-new", "link-old", "link-lost"]);
  assert.deepEqual(items[0].channels, { email: [], telegram: ["Ольга Иванова"], max: [], link: false });
  assert.deepEqual(items[1].channels, { email: ["client@bfs.example", "buh@bfs.example"], telegram: [], max: [], link: false }, "old rows: the emails from the audit");
  assert.equal(items[2].channels, null, "no audit row — nothing to show");
  const last = proposal.last as { mine: boolean; message: string; telegram: string[] };
  assert.equal(last.mine, true);
  assert.equal(last.message, "Свой текст");
  assert.deepEqual(plain(last.telegram), ["owner-1"]);
  assert.equal(Object.hasOwn(proposal, "message"), false, "the window computes the default letter itself");
  assert.equal(proposal.objects, 3, "«Объектов у клиента» по умолчанию — объекты кабинета");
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
