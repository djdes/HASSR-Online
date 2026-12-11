import { randomUUID } from "node:crypto";

import { isLocale, type Locale } from "@/i18n/locales";
import { translatorFor } from "@/i18n/translator";
import { db } from "@/lib/db";
import { isEmailDeliveryConfigured, sendLoginAccessEmail } from "@/lib/email";
import { SIGNUP_MAGIC_LINK_TTL_MS, createMagicLink } from "@/lib/magic-link";
import { mobilePhone } from "@/lib/sms/domain";
import { sendTelegramMessage } from "@/lib/telegram";
import { isTechnicalEmail } from "@/lib/technical-email";

/**
 * «Отправить вход» (владелец, 2026-12-11): ROOT отправляет человеку доступ
 * в кабинет — вместо пересылки пароля в мессенджере.
 *
 * Секрет (одноразовая ссылка входа на 7 дней) уходит только письмом: тело
 * письма не хранится. Telegram и SMS получают лишь уведомление без секрета
 * («доступ отправлен на почту, вход — wesetup.ru/login»): тексты Telegram
 * лежат в `TelegramLog`, тексты SMS — в истории запусков. Пароль не
 * отправляется никуда — его знает тот, кто задал, а с «задать свой» кабинет
 * попросит новый при первом входе.
 */

export const LOGIN_ACCESS_CHANNELS = ["email", "telegram", "sms"] as const;
export type LoginAccessChannel = (typeof LOGIN_ACCESS_CHANNELS)[number];
/** sent — ушло; notConnected — канала у человека нет (нет почты, Telegram, мобильного) или он не настроен на платформе. */
export type LoginAccessOutcome = "sent" | "notConnected" | "failed";
export type LoginAccessResult = Partial<Record<LoginAccessChannel, LoginAccessOutcome>>;

export const LOGIN_ACCESS_DAYS = Math.round(SIGNUP_MAGIC_LINK_TTL_MS / (24 * 60 * 60 * 1000));

function appUrl(): string {
  return (process.env.NEXTAUTH_URL || process.env.APP_URL || "https://wesetup.ru").replace(/\/+$/, "");
}

export class LoginAccessError extends Error {
  constructor(public readonly code: "notFound" | "archived" | "inactive") {
    super(code);
  }
}

/**
 * Отправить доступ человеку организации по выбранным каналам. Каждый канал —
 * отдельно: сбой одного не отменяет другие. Возвращает итог по каждому.
 */
export async function sendLoginAccess(input: {
  organizationId: string;
  userId: string;
  channels: readonly LoginAccessChannel[];
}): Promise<LoginAccessResult> {
  const user = await db.user.findFirst({
    where: { id: input.userId, organizationId: input.organizationId, isRoot: false },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      locale: true,
      isActive: true,
      archivedAt: true,
      telegramChatId: true,
      organization: { select: { name: true } },
    },
  });
  if (!user) throw new LoginAccessError("notFound");
  if (user.archivedAt) throw new LoginAccessError("archived");
  if (!user.isActive) throw new LoginAccessError("inactive");

  const locale: Locale = isLocale(user.locale) ? user.locale : "ru";
  const loginUrl = `${appUrl()}/login`;
  const organizationName = user.organization.name;
  const channels = Array.from(new Set(input.channels));
  const result: LoginAccessResult = {};

  const realEmail = user.email && !isTechnicalEmail(user.email) ? user.email : null;
  if (channels.includes("email")) {
    if (!realEmail || !isEmailDeliveryConfigured()) {
      result.email = "notConnected";
    } else {
      try {
        const autoLoginUrl = await createMagicLink(user.id, SIGNUP_MAGIC_LINK_TTL_MS);
        const ok = await sendLoginAccessEmail({
          to: realEmail,
          name: user.name,
          organizationId: input.organizationId,
          organizationName,
          loginUrl,
          autoLoginUrl,
          autoLoginDays: LOGIN_ACCESS_DAYS,
          locale,
        });
        result.email = ok ? "sent" : "failed";
      } catch (error) {
        console.error("[login-access] email failed", error instanceof Error ? error.message : error);
        result.email = "failed";
      }
    }
  }

  const notice = await loginAccessNotice({
    locale,
    organizationName,
    login: realEmail ?? user.phone ?? "",
    emailed: result.email === "sent" ? realEmail : null,
    loginUrl,
  });

  if (channels.includes("telegram")) {
    if (!user.telegramChatId) {
      result.telegram = "notConnected";
    } else {
      try {
        const ok = await sendTelegramMessage(user.telegramChatId, notice, {
          userId: user.id,
          delivery: { organizationId: input.organizationId, kind: "login-access", dedupeKey: null },
        });
        result.telegram = ok ? "sent" : "failed";
      } catch (error) {
        console.error("[login-access] telegram failed", error instanceof Error ? error.message : error);
        result.telegram = "failed";
      }
    }
  }

  if (channels.includes("sms")) {
    const phone = mobilePhone(user.phone);
    if (!phone) {
      result.sms = "notConnected";
    } else {
      try {
        const { smsService } = await import("@/lib/sms/store.server");
        const account = await smsService.account();
        if (!account.ready) {
          result.sms = "notConnected";
        } else {
          await smsService.launch({
            draft: { channel: "sms_neutral", message: notice, sender: "", source: "manual", phones: "" },
            kind: "test",
            testPhone: phone,
            requestId: `login-access-${randomUUID()}`,
          });
          result.sms = "sent";
        }
      } catch (error) {
        console.error("[login-access] sms failed", error instanceof Error ? error.message : error);
        result.sms = "failed";
      }
    }
  }

  return result;
}

/** Уведомление для Telegram и SMS — без ссылки входа и без пароля. */
export async function loginAccessNotice(input: {
  locale: Locale;
  organizationName: string;
  login: string;
  emailed: string | null;
  loginUrl: string;
}): Promise<string> {
  const t = await translatorFor(input.locale);
  const site = input.loginUrl.replace(/^https?:\/\//, "");
  return input.emailed
    ? t("email.loginAccess.noticeEmailed", { organization: input.organizationName, email: input.emailed, site })
    : t("email.loginAccess.noticePlain", { organization: input.organizationName, login: input.login, site });
}
