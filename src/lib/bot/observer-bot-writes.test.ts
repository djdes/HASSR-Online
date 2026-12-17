import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { db } from "@/lib/db";
import { registerPpkHandlers } from "@/lib/bot/handlers/ppk";
import { registerShiftGateHandler } from "@/lib/bot/handlers/shift-gate";
import { registerStaffToolsHandlers } from "@/lib/bot/handlers/staff-tools";
import { OBSERVER_READ_ONLY_ERROR } from "@/lib/observer-access";

// «Наблюдатель» ничего не меняет и через бота (2026-12-16): кнопки бота пишут в
// базу сами, мимо proxy. С 2026-12-17 обработчики запускаются по-настоящему:
// наблюдатель получает отказ, а в базу ничего не пишется.

type Handler = (ctx: unknown) => Promise<void>;
type Registered = { pattern: string | RegExp; handler: Handler };

function fakeComposer(): { composer: never; registered: Registered[] } {
  const registered: Registered[] = [];
  const composer = new Proxy(
    {},
    {
      get: (_target, method) => (pattern: string | RegExp, ...handlers: Handler[]) => {
        if (method === "callbackQuery") registered.push({ pattern, handler: handlers[handlers.length - 1] });
        return composer;
      },
    },
  );
  return { composer: composer as never, registered };
}

let nextChatId = 910_000;
async function press(registered: Registered[], data: string) {
  const entry = registered.find((item) =>
    typeof item.pattern === "string" ? item.pattern === data : item.pattern.test(data),
  );
  assert.ok(entry, `no handler for ${data}`);
  const answers: Array<{ text?: string; show_alert?: boolean }> = [];
  const chatId = nextChatId++;
  const ctx = {
    from: { id: chatId },
    chat: { id: chatId },
    callbackQuery: { data },
    match: typeof entry.pattern === "string" ? data : entry.pattern.exec(data),
    answerCallbackQuery: async (answer: { text?: string; show_alert?: boolean }) => { answers.push(answer); },
    editMessageText: async () => {},
    editMessageReplyMarkup: async () => {},
    reply: async () => {},
  };
  await entry.handler(ctx);
  return answers;
}

const observer = {
  id: "u-observer",
  name: "Пётр Наблюдатель",
  organizationId: "org",
  role: "owner",
  isRoot: false,
  permissionPreset: "observer",
  locale: "ru",
  organization: { locale: "ru" },
};

const writes: string[] = [];
const originals = {
  findFirst: db.user.findFirst,
  ppkFind: db.ppkRecord.findFirst,
  ppkUpdate: db.ppkRecord.update,
  upsert: db.workShift.upsert,
  shiftFind: db.workShift.findFirst,
  shiftUpdate: db.workShift.update,
  shiftCreate: db.workShift.create,
};

function stubDb() {
  writes.length = 0;
  db.user.findFirst = (async () => observer) as unknown as typeof db.user.findFirst;
  const spy = (name: string) => (async () => { writes.push(name); return null; }) as never;
  db.ppkRecord.findFirst = spy("ppkRecord.findFirst");
  db.ppkRecord.update = spy("ppkRecord.update");
  db.workShift.upsert = spy("workShift.upsert");
  db.workShift.findFirst = spy("workShift.findFirst");
  db.workShift.update = spy("workShift.update");
  db.workShift.create = spy("workShift.create");
}

afterEach(() => {
  db.user.findFirst = originals.findFirst;
  db.ppkRecord.findFirst = originals.ppkFind;
  db.ppkRecord.update = originals.ppkUpdate;
  db.workShift.upsert = originals.upsert;
  db.workShift.findFirst = originals.shiftFind;
  db.workShift.update = originals.shiftUpdate;
  db.workShift.create = originals.shiftCreate;
});

function readOnlyText(locale: "ru"): string {
  const messages = JSON.parse(readFileSync(path.join(process.cwd(), `src/i18n/messages/${locale}.json`), "utf8"));
  return messages.telegramWorkday.common.observerReadOnly;
}

test("ППК «Выполнено» is refused to an observer and nothing is read or written", async () => {
  stubDb();
  const { composer, registered } = fakeComposer();
  registerPpkHandlers(composer);
  const answers = await press(registered, "ppk:done:abcdefghij12");
  assert.equal(answers.length, 1);
  assert.equal(answers[0].show_alert, true);
  assert.deepEqual(writes, []);
});

test("the old «Начать смену» button is refused to an observer without a shift", async () => {
  stubDb();
  const { composer, registered } = fakeComposer();
  registerShiftGateHandler(composer);
  const answers = await press(registered, "shift:start");
  assert.deepEqual(answers, [{ text: OBSERVER_READ_ONLY_ERROR, show_alert: true }]);
  assert.deepEqual(writes, []);
});

test("shift start/end buttons are refused to an observer without a shift", async () => {
  for (const data of ["shift-tg:start", "shift-tg:end"]) {
    stubDb();
    const { composer, registered } = fakeComposer();
    registerStaffToolsHandlers(composer);
    const answers = await press(registered, data);
    assert.deepEqual(answers, [{ text: readOnlyText("ru"), show_alert: true }], data);
    assert.deepEqual(writes, [], data);
  }
});

test("telegramWorkday.common.observerReadOnly exists in every language", () => {
  for (const locale of ["ru", "en", "uz"]) {
    const messages = JSON.parse(readFileSync(path.join(process.cwd(), `src/i18n/messages/${locale}.json`), "utf8"));
    const text = messages.telegramWorkday?.common?.observerReadOnly;
    assert.equal(typeof text, "string", locale);
    assert.ok(text.length > 10, locale);
  }
});
