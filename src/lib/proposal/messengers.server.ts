import { maxSendFile, maxSendMessage } from "@/lib/max/client";
import { maxConfig } from "@/lib/max/config";
import { sendTelegramDocument, sendTelegramMessage } from "@/lib/telegram";

import { emphasisTelegram } from "./rich-text";

/**
 * КП в Telegram и MAX ботом WeSetup (2026-12-05) — сотрудникам клиента,
 * которые привязали мессенджер. Текст тот же, что в письме (с жирным), плюс
 * ссылка и кнопка «Открыть предложение»; PDF-копия — отдельным файлом. Файл
 * не ушёл — сообщение со ссылкой у клиента уже есть: успех с предупреждением.
 * Тихих часов нет (`userId` не передаём): КП отправляют руками, как письмо.
 */

export type MessengerTarget = { userId: string; name: string; chatId: string | null };

export type MessengerOutcome =
  | { userId: string; name: string; ok: true; warning?: string }
  | { userId: string; name: string; ok: false; error: string };

type ProposalPdf = { bytes: Uint8Array; filename: string };

const BUTTON = "Открыть предложение";
/** Потолок текста сообщения MAX. */
const MAX_TEXT = 4000;

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Текст для Telegram (`parse_mode: "HTML"`): жирное — `<b>`, ссылка — в конце. */
export function proposalTelegramText(message: string, url: string): string {
  return `${emphasisTelegram(message.trim())}\n\n<a href="${escapeAttribute(url)}">${BUTTON}</a>`;
}

/** Текст для MAX (markdown): «**жирное**» как есть, ссылка — в конце, если влезает (кнопка есть всегда). */
export function proposalMaxText(message: string, url: string): string {
  const text = message.trim();
  const withLink = `${text}\n\n[${BUTTON}](${url})`;
  return withLink.length <= MAX_TEXT ? withLink : text.slice(0, MAX_TEXT);
}

function telegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim());
}

function maxConfigured(): boolean {
  try {
    return Boolean(maxConfig().token);
  } catch {
    return false;
  }
}

/** Какие боты настроены — окно КП выключает выбор мессенджера без бота. */
export function messengerBots(): { telegram: boolean; max: boolean } {
  return { telegram: telegramConfigured(), max: maxConfigured() };
}

export async function sendProposalTelegram(
  target: MessengerTarget,
  args: { organizationId: string; message: string; url: string; pdf: ProposalPdf | null },
): Promise<MessengerOutcome> {
  const person = { userId: target.userId, name: target.name };
  if (!telegramConfigured()) return { ...person, ok: false, error: "Бот Telegram не настроен" };
  if (!target.chatId) return { ...person, ok: false, error: "Telegram не привязан" };
  const delivery = { organizationId: args.organizationId, kind: "proposal", dedupeKey: null };
  try {
    const sent = await sendTelegramMessage(target.chatId, proposalTelegramText(args.message, args.url), {
      reply_markup: { inline_keyboard: [[{ text: BUTTON, url: args.url }]] },
      delivery,
    });
    if (!sent) return { ...person, ok: false, error: "Не удалось отправить в Telegram" };
  } catch (error) {
    console.error("[client-proposal] telegram message failed", error);
    return { ...person, ok: false, error: "Не удалось отправить в Telegram" };
  }
  if (args.pdf) {
    const sent = await sendTelegramDocument(
      target.chatId,
      { bytes: args.pdf.bytes, filename: args.pdf.filename, caption: "PDF-копия коммерческого предложения" },
      { delivery },
    ).catch((error: unknown) => {
      console.error("[client-proposal] telegram document failed", error);
      return false;
    });
    if (!sent) return { ...person, ok: true, warning: "PDF в Telegram не загрузился — ушла ссылка" };
  }
  return { ...person, ok: true };
}

export async function sendProposalMax(
  target: MessengerTarget,
  args: { message: string; url: string; pdf: ProposalPdf | null },
): Promise<MessengerOutcome> {
  const person = { userId: target.userId, name: target.name };
  if (!maxConfigured()) return { ...person, ok: false, error: "Бот MAX не настроен" };
  if (!target.chatId) return { ...person, ok: false, error: "MAX не привязан" };
  try {
    await maxSendMessage(
      target.chatId,
      { text: proposalMaxText(args.message, args.url), buttons: [[{ type: "link", text: BUTTON, url: args.url }]] },
      "markdown",
    );
  } catch (error) {
    console.error("[client-proposal] max message failed", error instanceof Error ? error.message : "unknown");
    return { ...person, ok: false, error: "Не удалось отправить в MAX" };
  }
  if (args.pdf) {
    try {
      await maxSendFile(target.chatId, args.pdf.bytes, args.pdf.filename);
    } catch (error) {
      console.error("[client-proposal] max file failed", error instanceof Error ? error.message : "unknown");
      return { ...person, ok: true, warning: "PDF в MAX не загрузился — ушла ссылка" };
    }
  }
  return { ...person, ok: true };
}
