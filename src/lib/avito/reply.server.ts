import { db } from "@/lib/db";
import { ingestCrmItems } from "@/lib/crm/ingest.server";
import { avitoChatUrl, avitoExternalKey } from "./messenger";
import { readAvitoNotify, telegramTargets } from "./notify.server";
import { sendAvitoMessage } from "./sync.server";
import { isPlatformAdminChat } from "@/lib/platform-admin";

type Conversation = { contactId: string; ownerId: string | null };
export type AvitoReplyDeps = {
  findConversation: (chatId: string) => Promise<Conversation | null>;
  allowed: (telegramChatId: string, ownerId: string | null) => Promise<boolean>;
  send: typeof sendAvitoMessage;
  record: typeof ingestCrmItems;
};

const defaults: AvitoReplyDeps = {
  async findConversation(chatId) {
    const row = await db.crmInteraction.findFirst({
      where: { channel: "avito", direction: "in", href: avitoChatUrl(chatId), contactId: { not: null } },
      orderBy: { occurredAt: "desc" },
      select: { contact: { select: { id: true, ownerId: true } } },
    });
    return row?.contact ? { contactId: row.contact.id, ownerId: row.contact.ownerId } : null;
  },
  async allowed(telegramChatId, ownerId) {
    if (await isPlatformAdminChat(telegramChatId)) return true;
    return (await telegramTargets(ownerId, await readAvitoNotify())).includes(telegramChatId);
  },
  send: sendAvitoMessage,
  record: ingestCrmItems,
};

/** Reply to this notification's conversation, even if the contact has newer chats. */
export async function replyToAvitoChat(
  input: { chatId: string; telegramChatId: string; message: string },
  deps: AvitoReplyDeps = defaults,
): Promise<void> {
  const conversation = await deps.findConversation(input.chatId);
  if (!conversation || !(await deps.allowed(input.telegramChatId, conversation.ownerId))) {
    throw new Error("Avito reply destination is unavailable");
  }
  const sent = await deps.send(input.chatId, input.message);
  if (!sent.id) throw new Error("Avito did not acknowledge the message");
  await deps.record([{
    contactId: conversation.contactId,
    externalKey: avitoExternalKey(input.chatId, sent.id),
    channel: "avito", direction: "out", subject: "Авито", body: input.message,
    href: avitoChatUrl(input.chatId),
    occurredAt: sent.created ? new Date(sent.created * 1000) : new Date(),
    authorName: "Telegram", identity: {},
  }]);
}
