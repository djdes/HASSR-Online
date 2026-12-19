import { escapeHtml } from "@/lib/html-escape";
import type { OrganizationRecipient } from "@/lib/management-recipients";
import { organizationAlertPush } from "@/lib/mobile-push";
import { telegramHtmlToPlain } from "@/lib/platform-admin-mail";
import { isUrgentKind } from "@/lib/quiet-hours";
import {
  decideAlertDelivery,
  DEFERRED_STATUS,
  MAX_DEFERRED_CHAT_PREFIX,
  type AlertDeliveryDecision,
  type AppPushMessage,
  type DeferredDeliveryRow,
} from "@/lib/telegram-delivery-policy";

/**
 * Тревога руководству одному получателю по всем его каналам — Telegram,
 * push в приложение и MAX — с одним решением `decideAlertDelivery` (AC18):
 * срочное сразу, «Отложить» — ничего, тихие часы — всё на утро, ни один
 * канал не теряется. Чистый модуль: отправку и базу даёт вызывающий
 * (`telegram.ts`), тесты подставляют фейки.
 */
export type OrganizationAlert = {
  organizationId: string;
  /** Название организации: им подписан текст участнику сети (`via: "member"`). */
  organizationName: string | null;
  /** Текст Telegram (HTML), может содержать {name} и другие подстановки. */
  message: string;
  /** Тип уведомления руководству (`NotificationType`): настройки и правило push. */
  type?: string | null;
  /** Вид доставки: срочность (`isUrgentKind`) и `TelegramLog.kind`. */
  kind: string | null;
  /** Подпись консультанта партнёра (Telegram-HTML) или пустая строка. */
  footer: string;
  replyMarkup?: unknown;
  /** Куда ведёт push. */
  url: string | null;
  /**
   * false — домашним без push: то же событие уже шлёт push колокольчика
   * (`notifyManagement`). Участники сети колокольчика не получают — им push идёт.
   */
  appPush: boolean;
  /** Push в приложение настроен. */
  push: boolean;
  /** MAX включён: бот настроен и интеграция организации не выключена. */
  max: boolean;
  now: Date;
};

export type OrganizationAlertDeps = {
  /** Конец тихих часов человека (null — не тихо). */
  quietUntil: (userId: string) => Promise<Date | null>;
  personalize: (text: string, name: string | null) => string;
  sendTelegram: (
    chatId: string,
    text: string,
    opts: { userId: string; replyMarkup?: unknown; delivery: { organizationId: string; kind: string | null } },
  ) => Promise<unknown>;
  sendPush: (userId: string, msg: AppPushMessage) => unknown;
  sendMax: (chatId: string, text: string) => Promise<unknown>;
  /** Отложенная тихими часами строка (`TelegramLog`, статус `deferred`). */
  defer: (row: DeferredDeliveryRow) => Promise<void>;
};

type ChannelOutcome = "sent" | "deferred" | "none";

export type OrganizationAlertOutcome = {
  decision: AlertDeliveryDecision["action"];
  telegram: ChannelOutcome;
  push: ChannelOutcome;
  max: ChannelOutcome;
};

const PUSH_TITLE_MAX = 80;

function memberPushTitle(organizationName: string, title: string): string {
  const full = `${organizationName}: ${title}`;
  return full.length > PUSH_TITLE_MAX ? `${full.slice(0, PUSH_TITLE_MAX - 1)}…` : full;
}

async function attempt(label: string, run: () => Promise<unknown> | unknown): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (error) {
    // Сбой одного канала не отменяет другие и саму тревогу.
    console.error(`[org-alert] ${label} failed`, error);
    return false;
  }
}

export async function deliverOrganizationAlert(
  recipient: OrganizationRecipient,
  alert: OrganizationAlert,
  deps: OrganizationAlertDeps,
): Promise<OrganizationAlertOutcome> {
  const quietUntil = isUrgentKind(alert.kind) ? null : await deps.quietUntil(recipient.id);
  const decision = decideAlertDelivery({
    kind: alert.kind,
    prefs: recipient.notificationPrefs,
    now: alert.now,
    quietUntil,
  });
  const outcome: OrganizationAlertOutcome = { decision: decision.action, telegram: "none", push: "none", max: "none" };
  if (decision.action === "skip") return outcome;

  const member = recipient.via === "member" && Boolean(alert.organizationName);
  const personal = deps.personalize(alert.message, recipient.name);
  // Участник сети руководит несколькими организациями — пишем, из какой тревога.
  const text = (member ? `<b>${escapeHtml(alert.organizationName as string)}</b>\n` : "") + personal;
  const telegramText = text + alert.footer;
  const deferRow = (chatId: string, body: string, until: Date): DeferredDeliveryRow => ({
    chatId,
    body,
    userId: recipient.id,
    organizationId: alert.organizationId,
    kind: alert.kind,
    dedupeKey: null,
    status: DEFERRED_STATUS,
    deliverAfter: until,
  });

  if (recipient.telegramChatId) {
    const chatId = recipient.telegramChatId;
    if (decision.action === "defer") {
      if (await attempt("telegram defer", () => deps.defer(deferRow(chatId, telegramText, decision.until)))) {
        outcome.telegram = "deferred";
      }
    } else if (
      await attempt("telegram", () =>
        deps.sendTelegram(chatId, telegramText, {
          userId: recipient.id,
          replyMarkup: alert.replyMarkup,
          delivery: { organizationId: alert.organizationId, kind: alert.kind },
        }),
      )
    ) {
      outcome.telegram = "sent";
    }
  }

  // Сводки и отчёты push'ем не шлём — правило смотрит на сам текст, без подписи организации.
  const pushAllowed = alert.push && recipient.hasPushDevice && (alert.appPush || recipient.via === "member");
  const payload = pushAllowed ? organizationAlertPush(personal, alert.type) : null;
  if (payload) {
    if (decision.action === "defer") {
      if (await attempt("push defer", () => deps.defer(deferRow("", text, decision.until)))) outcome.push = "deferred";
    } else {
      const title = member ? memberPushTitle(alert.organizationName as string, payload.title) : payload.title;
      let started = false;
      await attempt("push", () => {
        started = deps.sendPush(recipient.id, { title, body: payload.body, url: alert.url }) !== false;
      });
      if (started) outcome.push = "sent";
    }
  }

  if (alert.max && recipient.maxChatId) {
    const chatId = recipient.maxChatId;
    // MAX — обычный текст: разметку Telegram снимаем, длину режет клиент MAX.
    const plain = telegramHtmlToPlain(telegramText).trim();
    if (decision.action === "defer") {
      if (await attempt("max defer", () => deps.defer(deferRow(MAX_DEFERRED_CHAT_PREFIX + chatId, plain, decision.until)))) {
        outcome.max = "deferred";
      }
    } else if (await attempt("max", () => deps.sendMax(chatId, plain))) {
      outcome.max = "sent";
    }
  }
  return outcome;
}
