/**
 * `/start` of the Telegram bot with an own-journal payload, offline (spec AC7).
 *
 * The real handler (`registerStartHandler`) runs on a grammy bot whose API calls are caught
 * instead of being sent to Telegram; the database is the local one. Run from the repository root:
 *   node --import tsx .agent/tasks/own-journals-reach-2026-12-08/raw/bot-start.ts '<json>'
 * where <json> is `[{ "name": "...", "chatId": 1, "text": "/start oj_<id>" }, ...]`.
 * Prints `[{ name, calls: [{ method, text, button, url }] }]` as the last line of stdout.
 */
process.env.TELEGRAM_LINK_TOKEN_SECRET ??= "local-secret-for-link-tokens";

import { Bot } from "grammy";
import { registerStartHandler } from "@/lib/bot/handlers/start";
import { db } from "@/lib/db";

type Case = { name: string; chatId: number; text: string };
type Call = { method: string; text: string; button: string; url: string };

async function main() {
  const cases = JSON.parse(process.argv[2] ?? "[]") as Case[];
  const calls: Call[] = [];
  const bot = new Bot("1:offline", {
    botInfo: {
      id: 1,
      is_bot: true,
      first_name: "Offline",
      username: "wesetup_local_bot",
      can_join_groups: false,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
      can_connect_to_business: false,
      has_main_web_app: false,
    } as never,
  });
  bot.api.config.use(async (_prev, method, payload) => {
    const body = payload as { text?: string; reply_markup?: { inline_keyboard?: { text: string; web_app?: { url: string }; url?: string }[][] } };
    const key = body.reply_markup?.inline_keyboard?.[0]?.[0];
    calls.push({ method, text: body.text ?? "", button: key?.text ?? "", url: key?.web_app?.url ?? key?.url ?? "" });
    return { ok: true, result: method === "sendMessage" ? { message_id: 1, date: 0, chat: { id: 1, type: "private" } } : true } as never;
  });
  registerStartHandler(bot);

  const out: { name: string; calls: Call[] }[] = [];
  let updateId = 1000;
  for (const item of cases) {
    calls.length = 0;
    const command = item.text.split(" ")[0];
    await bot.handleUpdate({
      update_id: (updateId += 1),
      message: {
        message_id: updateId,
        date: Math.floor(Date.now() / 1000),
        chat: { id: item.chatId, type: "private", first_name: "Тест" },
        from: { id: item.chatId, is_bot: false, first_name: "Тест" },
        text: item.text,
        entities: [{ type: "bot_command", offset: 0, length: command.length }],
      },
    } as never);
    out.push({ name: item.name, calls: calls.filter((call) => call.method === "sendMessage") });
  }
  await db.$disconnect();
  console.log(JSON.stringify(out));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
