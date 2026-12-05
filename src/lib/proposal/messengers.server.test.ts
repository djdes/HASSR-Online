import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import { proposalMaxText, proposalTelegramText } from "./messengers.server";

/*
 * КП в Telegram и MAX ботом WeSetup (2026-12-05): текст окна с жирным, ссылка
 * и кнопка «Открыть предложение», PDF-копия отдельным файлом. Файл не ушёл —
 * сообщение со ссылкой всё равно у клиента (успех с предупреждением); бот не
 * настроен или мессенджер не привязан — понятная ошибка, без запроса.
 */

const FILE = path.join(process.cwd(), "src/lib/proposal/messengers.server.ts");
const require = createRequire(FILE);
const URL = "https://wesetup.ru/kp/c/cmxlink000001.abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";
const PDF = { bytes: new Uint8Array([37, 80, 68, 70]), filename: "КП WeSetup — ООО «БФС».pdf" };
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

type Call = [string, ...unknown[]];

function harness(options: { telegramToken?: string; maxToken?: string; telegramOk?: boolean; documentOk?: boolean; maxFails?: "message" | "file" } = {}) {
  const calls: Call[] = [];
  const env = { ...process.env, TELEGRAM_BOT_TOKEN: options.telegramToken ?? "tg-token" };
  const mocks: Record<string, unknown> = {
    "@/lib/telegram": {
      sendTelegramMessage: async (...args: unknown[]) => {
        calls.push(["sendTelegramMessage", ...args]);
        return options.telegramOk ?? true;
      },
      sendTelegramDocument: async (...args: unknown[]) => {
        calls.push(["sendTelegramDocument", ...args]);
        return options.documentOk ?? true;
      },
    },
    "@/lib/max/client": {
      maxSendMessage: async (...args: unknown[]) => {
        calls.push(["maxSendMessage", ...args]);
        if (options.maxFails === "message") throw new Error("MAX API returned 403");
      },
      maxSendFile: async (...args: unknown[]) => {
        calls.push(["maxSendFile", ...args]);
        if (options.maxFails === "file") throw new Error("MAX API returned 400");
      },
    },
    "@/lib/max/config": {
      maxConfig: () => ({ token: options.maxToken ?? "max-token" }),
    },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const source = ts.transpileModule(readFileSync(FILE, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    process: { ...process, env },
    require: (name: string) => (name in mocks ? mocks[name] : require(name)),
  });
  return { calls, mod: fakeModule.exports as Record<string, (...args: never[]) => Promise<unknown>> };
}

const PERSON = { userId: "user-1", name: "Ольга Иванова", chatId: "100500" };

test("texts: Telegram — HTML with <b> and the link; MAX — markdown with the link at the end", () => {
  assert.equal(proposalTelegramText("**Цена** <x>", URL), `<b>Цена</b> &lt;x&gt;\n\n<a href="${URL}">Открыть предложение</a>`);
  const max = proposalMaxText("Первые **14 дней** бесплатно", URL);
  assert.equal(max, `Первые **14 дней** бесплатно\n\n[Открыть предложение](${URL})`);
  const long = proposalMaxText("я".repeat(3990), URL);
  assert.ok(long.length <= 4000, "MAX takes up to 4000 characters: the text link is dropped, the button stays");
  assert.equal(long, "я".repeat(3990));
});

test("Telegram: the message with the button, then the PDF; without the PDF — the message only", async () => {
  const { calls, mod } = harness();
  const outcome = await mod.sendProposalTelegram(PERSON as never, { organizationId: "org-1", message: "**Цена**", url: URL, pdf: PDF } as never);
  assert.deepEqual(plain(outcome), { userId: "user-1", name: "Ольга Иванова", ok: true });
  assert.equal(calls.length, 2);
  const [name, chatId, text, opts] = calls[0] as [string, string, string, Record<string, unknown>];
  assert.equal(name, "sendTelegramMessage");
  assert.equal(chatId, "100500");
  assert.equal(text, proposalTelegramText("**Цена**", URL));
  const markup = opts.reply_markup as { inline_keyboard: Array<Array<{ text: string; url: string }>> };
  assert.equal(markup.inline_keyboard[0][0].url, URL);
  assert.equal(markup.inline_keyboard[0][0].text, "Открыть предложение");
  assert.deepEqual(plain(opts.delivery), { organizationId: "org-1", kind: "proposal", dedupeKey: null });
  assert.equal("userId" in opts, false, "no quiet-hours deferral: the KP is sent by hand");
  const [docName, docChat, doc] = calls[1] as [string, string, { bytes: Uint8Array; filename: string; caption: string }];
  assert.equal(docName, "sendTelegramDocument");
  assert.equal(docChat, "100500");
  assert.equal(doc.filename, PDF.filename);
  assert.equal(doc.caption, "PDF-копия коммерческого предложения");
  const noPdf = harness();
  await noPdf.mod.sendProposalTelegram(PERSON as never, { organizationId: "org-1", message: "Текст", url: URL, pdf: null } as never);
  assert.deepEqual(noPdf.calls.map(([n]) => n), ["sendTelegramMessage"]);
});

test("Telegram: not linked, bot not configured, message not delivered — errors; the PDF failed — success with a warning", async () => {
  const unlinked = harness();
  assert.deepEqual(plain(await unlinked.mod.sendProposalTelegram({ ...PERSON, chatId: null } as never, { organizationId: "org-1", message: "Т", url: URL, pdf: null } as never)), {
    userId: "user-1",
    name: "Ольга Иванова",
    ok: false,
    error: "Telegram не привязан",
  });
  assert.equal(unlinked.calls.length, 0);
  const noBot = harness({ telegramToken: " " });
  assert.equal(((await noBot.mod.sendProposalTelegram(PERSON as never, { organizationId: "org-1", message: "Т", url: URL, pdf: null } as never)) as { error: string }).error, "Бот Telegram не настроен");
  assert.equal(noBot.calls.length, 0);
  const failed = harness({ telegramOk: false });
  const outcome = (await failed.mod.sendProposalTelegram(PERSON as never, { organizationId: "org-1", message: "Т", url: URL, pdf: PDF } as never)) as { ok: boolean; error: string };
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error, "Не удалось отправить в Telegram");
  assert.deepEqual(failed.calls.map(([n]) => n), ["sendTelegramMessage"], "no PDF after a failed message");
  const noDoc = harness({ documentOk: false });
  assert.deepEqual(plain(await noDoc.mod.sendProposalTelegram(PERSON as never, { organizationId: "org-1", message: "Т", url: URL, pdf: PDF } as never)), {
    userId: "user-1",
    name: "Ольга Иванова",
    ok: true,
    warning: "PDF в Telegram не загрузился — ушла ссылка",
  });
});

test("MAX: markdown text with the link button, then the file; a file failure keeps the message", async () => {
  const { calls, mod } = harness();
  assert.deepEqual(plain(await mod.sendProposalMax(PERSON as never, { message: "**Цена**", url: URL, pdf: PDF } as never)), { userId: "user-1", name: "Ольга Иванова", ok: true });
  const [name, chatId, view, format] = calls[0] as [string, string, { text: string; buttons: unknown }, string];
  assert.equal(name, "maxSendMessage");
  assert.equal(chatId, "100500");
  assert.equal(view.text, proposalMaxText("**Цена**", URL));
  assert.deepEqual(plain(view.buttons), [[{ type: "link", text: "Открыть предложение", url: URL }]]);
  assert.equal(format, "markdown");
  assert.deepEqual(calls[1].slice(0, 2), ["maxSendFile", "100500"]);
  assert.equal(calls[1][3], PDF.filename);
  const fileFails = harness({ maxFails: "file" });
  assert.deepEqual(plain(await fileFails.mod.sendProposalMax(PERSON as never, { message: "Т", url: URL, pdf: PDF } as never)), {
    userId: "user-1",
    name: "Ольга Иванова",
    ok: true,
    warning: "PDF в MAX не загрузился — ушла ссылка",
  });
});

test("MAX: not linked, bot not configured, message failed — errors without the file", async () => {
  const unlinked = harness();
  assert.equal(((await unlinked.mod.sendProposalMax({ ...PERSON, chatId: null } as never, { message: "Т", url: URL, pdf: PDF } as never)) as { error: string }).error, "MAX не привязан");
  const noBot = harness({ maxToken: "" });
  assert.equal(((await noBot.mod.sendProposalMax(PERSON as never, { message: "Т", url: URL, pdf: PDF } as never)) as { error: string }).error, "Бот MAX не настроен");
  assert.equal(noBot.calls.length + unlinked.calls.length, 0);
  const failed = harness({ maxFails: "message" });
  assert.equal(((await failed.mod.sendProposalMax(PERSON as never, { message: "Т", url: URL, pdf: PDF } as never)) as { error: string }).error, "Не удалось отправить в MAX");
  assert.deepEqual(failed.calls.map(([n]) => n), ["maxSendMessage"]);
});

test("bots: which messenger bots are configured", () => {
  const both = harness();
  assert.deepEqual(plain((both.mod.messengerBots as unknown as () => unknown)()), { telegram: true, max: true });
  const none = harness({ telegramToken: "", maxToken: "" });
  assert.deepEqual(plain((none.mod.messengerBots as unknown as () => unknown)()), { telegram: false, max: false });
});
