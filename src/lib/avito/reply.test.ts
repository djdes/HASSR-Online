import assert from "node:assert/strict";
import test from "node:test";
import { replyToAvitoChat, type AvitoReplyDeps } from "./reply.server";

const input = { chatId: "u2i-old~chat", telegramChatId: "999", message: "Добрый вечер" };

function fixture(overrides: Partial<AvitoReplyDeps> = {}) {
  const sent: string[] = [];
  const recorded: Parameters<AvitoReplyDeps["record"]>[0][] = [];
  const deps: AvitoReplyDeps = {
    findConversation: async (chatId) => {
      assert.equal(chatId, input.chatId);
      return { contactId: "contact", ownerId: "owner" };
    },
    allowed: async (telegramChatId, ownerId) => {
      assert.equal(telegramChatId, "999"); assert.equal(ownerId, "owner");
      return true;
    },
    send: async (chatId, text) => {
      sent.push(chatId); assert.equal(text, input.message);
      return { id: "msg", created: 1800000000 };
    },
    record: async (items) => {
      recorded.push(items);
      return { created: 1, skipped: 0, contactsCreated: 0, items: [] };
    },
    ...overrides,
  };
  return { deps, sent, recorded };
}

test("reply goes to the notification chat and records the same destination and contact", async () => {
  const f = fixture();
  await replyToAvitoChat(input, f.deps);
  assert.deepEqual(f.sent, ["u2i-old~chat"]);
  assert.equal(f.recorded[0][0].externalKey, "avito:u2i-old~chat:msg");
  assert.equal(f.recorded[0][0].contactId, "contact");
  assert.equal(f.recorded[0][0].direction, "out");
  assert.equal(f.recorded[0][0].body, input.message);
  assert.equal(f.recorded[0][0].occurredAt.toISOString(), new Date(1800000000000).toISOString());
});

test("unknown conversations and unauthorized Telegram senders never send or record", async () => {
  for (const overrides of [
    { findConversation: async () => null },
    { allowed: async () => false },
  ]) {
    const f = fixture(overrides);
    await assert.rejects(replyToAvitoChat(input, f.deps));
    assert.deepEqual(f.sent, []); assert.deepEqual(f.recorded, []);
  }
});

test("API rejection or missing acknowledgement is not saved as a delivered reply", async () => {
  for (const send of [async () => { throw new Error("Avito unavailable"); }, async () => ({ id: "", created: 0 })]) {
    const f = fixture({ send });
    await assert.rejects(replyToAvitoChat(input, f.deps));
    assert.deepEqual(f.recorded, []);
  }
});
