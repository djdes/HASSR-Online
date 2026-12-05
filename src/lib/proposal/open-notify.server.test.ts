import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import { proposalOpenedText } from "./open-notify.server";

/*
 * Клиент впервые открыл КП по ссылке (2026-12-05) — отправителю сообщение:
 * в Telegram, если он привязан, иначе письмом на настоящий адрес. Компания,
 * время по Москве, вариант и тариф КП, ссылка на карточку клиента. Ошибки
 * пишутся в лог и ничего не ломают.
 */

const FILE = path.join(process.cwd(), "src/lib/proposal/open-notify.server.ts");
const require = createRequire(FILE);

test("text: company escaped, time and date by Moscow, variant, plan and the client card", () => {
  const text = proposalOpenedText({
    company: "ООО «Б&Ф» <script>",
    openedAt: new Date("2026-12-05T11:30:00.000Z"),
    sentAt: new Date("2026-12-04T21:10:00.000Z"),
    layoutLabel: "Вопросы и ответы",
    planName: "Премиум",
    cardUrl: "https://wesetup.ru/root/organizations/org-1",
  });
  assert.equal(text.subject, "Клиент открыл КП — ООО «Б&Ф» <script>");
  assert.equal(
    text.telegramHtml,
    "<b>Клиент открыл КП</b>\n" +
      "ООО «Б&amp;Ф» &lt;script&gt;\n" +
      "05.12.2026, 14:30 МСК · КП от 05.12.2026: «Вопросы и ответы», тариф «Премиум»\n" +
      '<a href="https://wesetup.ru/root/organizations/org-1">Карточка клиента</a>',
  );
  assert.ok(text.emailHtmlBody.includes("ООО «Б&amp;Ф» &lt;script&gt;"));
  assert.ok(text.emailHtmlBody.includes("05.12.2026, 14:30 МСК · КП от 05.12.2026: «Вопросы и ответы», тариф «Премиум»"));
  assert.ok(text.emailHtmlBody.includes('href="https://wesetup.ru/root/organizations/org-1"'));
  assert.ok(text.text.includes("https://wesetup.ru/root/organizations/org-1"));
  const anonymous = proposalOpenedText({ company: null, openedAt: new Date(), sentAt: new Date(), layoutLabel: "Подробно", planName: "Стандарт", cardUrl: "https://x" });
  assert.equal(anonymous.subject, "Клиент открыл КП");
  assert.doesNotMatch(anonymous.telegramHtml, /\n\n/);
});

type Sender = { isActive: boolean; archivedAt: Date | null; telegramChatId: string | null; email: string; contactEmail: string | null } | null;

function harness(options: { sender?: Sender; telegramOk?: boolean; link?: unknown; emailOk?: boolean; dbThrows?: boolean } = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const errors: unknown[] = [];
  const link =
    options.link === undefined
      ? {
          id: "link-1",
          organizationId: "org-1",
          vars: { sphere: "restaurant", companyName: "ООО «БФС»", plan: "premium", layout: "faq" },
          sentAt: new Date("2026-12-04T10:00:00.000Z"),
          sentById: "root-1",
        }
      : options.link;
  const sender: Sender =
    options.sender === undefined ? { isActive: true, archivedAt: null, telegramChatId: "tg-7", email: "anna@wesetup.ru", contactEmail: null } : options.sender;
  const db = {
    clientProposalLink: {
      findUnique: async () => {
        if (options.dbThrows) throw new Error("db down");
        return link;
      },
    },
    user: { findUnique: async () => sender },
    organization: { findUnique: async () => ({ name: "БФС" }) },
  };
  const mocks: Record<string, unknown> = {
    "@/lib/db": { db },
    "@/lib/telegram": {
      sendTelegramMessage: async (...args: unknown[]) => {
        calls.push(["telegram", ...args]);
        return options.telegramOk ?? true;
      },
    },
    "@/lib/email": {
      renderEmailLayout: (title: string, body: string) => `<h1>${title}</h1>${body}`,
      sendRawEmail: async (...args: unknown[]) => {
        calls.push(["email", ...args]);
        return options.emailOk ?? true;
      },
    },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const source = ts.transpileModule(readFileSync(FILE, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console: { ...console, error: (...args: unknown[]) => void errors.push(args), info: () => undefined },
    process,
    require: (name: string) => (name in mocks ? mocks[name] : require(name)),
  });
  const notify = fakeModule.exports.notifyProposalOpened as (linkId: string, now?: Date) => Promise<string>;
  return { calls, errors, notify };
}

const NOW = new Date("2026-12-05T11:30:00.000Z");

test("notify: Telegram when the sender linked it — the variant and plan of this KP, the client card", async () => {
  const { calls, notify } = harness();
  assert.equal(await notify("link-1", NOW), "telegram");
  assert.equal(calls.length, 1);
  const [kind, chatId, html] = calls[0] as [string, string, string];
  assert.equal(kind, "telegram");
  assert.equal(chatId, "tg-7");
  assert.match(html, /ООО «БФС»/);
  assert.match(html, /«Вопросы и ответы», тариф «Премиум»/);
  assert.match(html, /\/root\/organizations\/org-1">Карточка клиента/);
});

test("notify: no Telegram (or it failed) — email to a real address; technical address — nobody", async () => {
  const byEmail = harness({ sender: { isActive: true, archivedAt: null, telegramChatId: null, email: "anna@wesetup.ru", contactEmail: "Anna.Work@wesetup.ru" } });
  assert.equal(await byEmail.notify("link-1", NOW), "email");
  const [kind, to, subject] = byEmail.calls[0] as [string, string, string];
  assert.equal(kind, "email");
  assert.equal(to, "anna.work@wesetup.ru");
  assert.equal(subject, "Клиент открыл КП — ООО «БФС»");
  const telegramFailed = harness({ telegramOk: false });
  assert.equal(await telegramFailed.notify("link-1", NOW), "email");
  assert.deepEqual(telegramFailed.calls.map(([name]) => name), ["telegram", "email"]);
  const technical = harness({ sender: { isActive: true, archivedAt: null, telegramChatId: null, email: "tg_100500@telegram.local", contactEmail: null } });
  assert.equal(await technical.notify("link-1", NOW), "skipped");
  assert.equal(technical.calls.length, 0);
});

test("notify: an inactive or deleted sender, a deleted link, a link without a sender — skipped", async () => {
  assert.equal(await harness({ sender: { isActive: false, archivedAt: null, telegramChatId: "tg-7", email: "a@wesetup.ru", contactEmail: null } }).notify("link-1", NOW), "skipped");
  assert.equal(await harness({ sender: null }).notify("link-1", NOW), "skipped");
  assert.equal(await harness({ link: null }).notify("link-1", NOW), "skipped");
  assert.equal(await harness({ link: { id: "link-1", organizationId: "org-1", vars: {}, sentAt: NOW, sentById: null } }).notify("link-1", NOW), "skipped");
});

test("notify: an error is logged and never thrown", async () => {
  const { errors, notify } = harness({ dbThrows: true });
  assert.equal(await notify("link-1", NOW), "skipped");
  assert.equal(errors.length, 1);
});
