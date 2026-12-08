import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { notifyOwnJournalViolation } from "./own-journal-schedule.server";

type Sent = { chatId: string; text: string; opts: { userId: string; reply_markup?: unknown; delivery?: { organizationId: string; kind: string; dedupeKey: string } } };

const record = { journalId: "j1", title: "Температура камеры", status: "completed", completedById: "cook", completedByName: "Анна Волкова" };
const chef = { id: "chef", telegramChatId: "300" };
const owner = { id: "owner", telegramChatId: "100" };

function input(patch: Partial<{ violations: { title: string; value: string }[]; reportTo: typeof chef | null; managers: { id: string; telegramChatId: string | null }[] }> = {}) {
  return {
    organizationId: "org1",
    record,
    violations: [{ title: "Температура, °C", value: "9" }],
    reportTo: chef as typeof chef | null,
    managers: [owner] as { id: string; telegramChatId: string | null }[],
    ...patch,
  };
}

function collector(result: boolean | Error = true) {
  const sent: Sent[] = [];
  const send = async (chatId: string, text: string, opts: Sent["opts"]) => {
    sent.push({ chatId, text, opts });
    if (result instanceof Error) throw result;
    return result;
  };
  return { sent, send };
}

describe("notifyOwnJournalViolation", () => {
  it("sends one message to the person named in the schedule, with the journal button", async () => {
    const { sent, send } = collector();
    const outcome = await notifyOwnJournalViolation("rec1", { load: async () => input(), send, miniAppUrl: (path) => `https://app.test${path}` });
    assert.equal(outcome.sent, 1);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].chatId, "300");
    assert.match(sent[0].text, /Нарушение в журнале: Температура камеры/);
    assert.match(sent[0].text, /Температура, °C: 9/);
    assert.equal(sent[0].opts.userId, "chef");
    assert.deepEqual(sent[0].opts.delivery, { organizationId: "org1", kind: "own_journal_violation", dedupeKey: "own-journal-violation:rec1:chef" });
    assert.deepEqual(sent[0].opts.reply_markup, { inline_keyboard: [[{ text: "Открыть журнал", web_app: { url: "https://app.test/journals/own/j1" } }]] });
  });

  it("falls back to the managers of the area when nobody is named", async () => {
    const { sent, send } = collector();
    const outcome = await notifyOwnJournalViolation("rec1", { load: async () => input({ reportTo: null, managers: [owner, { id: "silent", telegramChatId: null }] }), send, miniAppUrl: () => null });
    assert.equal(outcome.sent, 1);
    assert.deepEqual(sent.map((item) => item.opts.userId), ["owner"]);
    // No Mini App address configured: the message goes without the button.
    assert.equal("reply_markup" in sent[0].opts, false);
  });

  it("sends nothing for a record without violations or a missing record", async () => {
    const { sent, send } = collector();
    assert.deepEqual(await notifyOwnJournalViolation("rec1", { load: async () => input({ violations: [] }), send, miniAppUrl: () => null }), { sent: 0, reason: "no-violations" });
    assert.deepEqual(await notifyOwnJournalViolation("gone", { load: async () => null, send, miniAppUrl: () => null }), { sent: 0, reason: "not-found" });
    assert.deepEqual(await notifyOwnJournalViolation("rec1", { load: async () => input({ reportTo: null, managers: [] }), send, miniAppUrl: () => null }), { sent: 0, reason: "no-recipients" });
    assert.equal(sent.length, 0);
  });

  it("a failed or refused delivery is counted, not thrown", async () => {
    const broken = collector(new Error("telegram is down"));
    assert.equal((await notifyOwnJournalViolation("rec1", { load: async () => input(), send: broken.send, miniAppUrl: () => null })).sent, 0);
    const refused = collector(false);
    assert.equal((await notifyOwnJournalViolation("rec1", { load: async () => input(), send: refused.send, miniAppUrl: () => null })).sent, 0);
    assert.equal(broken.sent.length + refused.sent.length, 2);
  });
});
