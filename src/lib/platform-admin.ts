/**
 * Единая точка «уведомить админа платформы».
 *
 * До этого модуля служебные события расползались по двум разным env:
 * регистрации и оплаты уходили в `PLATFORM_ADMIN_TELEGRAM_CHAT_ID`, а
 * обратная связь — в `FEEDBACK_ADMIN_TG_CHAT_ID`, то есть двум разным
 * людям, и владелец не понимал, кто что видит. Здесь один источник
 * правды. Получатели — аккаунты команды с включённой отметкой «Служебные
 * уведомления» (`User.platformNotify`, переключатель в «Команда и доступы»)
 * и подходящей ролью; роль и отметка проверяются на каждой отправке. Env
 * (`PLATFORM_ADMIN_TELEGRAM_CHAT_ID` и т. п.) получателей не добавляет.
 */

import { appendAdminClientLines } from "@/lib/admin-client-context";
import { resolveAdminClientInfo, type AdminClientContext } from "@/lib/admin-client-context.server";
import { db } from "@/lib/db";
import { renderEmailLayout, sendRawEmail } from "@/lib/email";
import { escapeHtml } from "@/lib/html-escape";
import { isPlatformAdministrator, PLATFORM_SECTION_KEYS } from "@/lib/platform-access";
import { adminNotificationEmail, mergeAdminEmails, mergeChatIds } from "@/lib/platform-admin-mail";
import { sendTelegramMessage } from "@/lib/telegram";

/** Разбор списка chat id: «111, 222» → ["111", "222"] (дубликаты убираем). */
export function parseChatIdList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const ids = raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return Array.from(new Set(ids));
}

/**
 * Chat id(ы) админа платформы.
 *
 * `PLATFORM_ADMIN_TELEGRAM_CHAT_ID` — источник правды, можно перечислить
 * несколько через запятую (владелец + помощник). `FEEDBACK_ADMIN_TG_CHAT_ID`
 * добавляется следом как legacy: пока прод-env не почищен, обращения должны
 * продолжать приходить туда, куда приходили.
 */
export function getPlatformAdminChatIds(): string[] {
  const primary = parseChatIdList(process.env.PLATFORM_ADMIN_TELEGRAM_CHAT_ID);
  const legacy = parseChatIdList(process.env.FEEDBACK_ADMIN_TG_CHAT_ID);
  return Array.from(new Set([...primary, ...legacy]));
}

/**
 * Почта админа платформы из env (для показа в панели). `PLATFORM_ADMIN_EMAIL`
 * новее, `FEEDBACK_ADMIN_EMAIL` — legacy. Кому реально уходят письма —
 * {@link getPlatformAdminEmails}: только разрешённые активные аккаунты.
 */
export function getPlatformAdminEmail(): string | null {
  const primary = process.env.PLATFORM_ADMIN_EMAIL?.trim();
  if (primary) return primary;
  const legacy = process.env.FEEDBACK_ADMIN_EMAIL?.trim();
  return legacy || null;
}

type PlatformAdministrator = { email: string; telegramChatId: string | null };

/**
 * Кому уходит уведомление. `admins` — администраторы платформы (`isRoot` или
 * пресет «Администратор»). `support` — они же плюс все, кому в панели открыт
 * раздел «Обратная связь» (менеджер поддержки): обращения с сайта, онлайн-чат,
 * бот — их работа, а не только администраторов. `sales` — администраторы и
 * РОП (`platformSalesHead`): заявки — показ, услуги, счета, партнёры,
 * регистрации — идут руководителю продаж, даже если он не администратор.
 */
export type PlatformAudience = "admins" | "support" | "sales";

type StaffRow = PlatformAdministrator & {
  isRoot: boolean;
  platformSections: string[];
  platformSalesHead?: boolean;
  platformNotify: boolean;
};

/**
 * Получатель уведомления по аудитории — чистая функция, проверяется тестом.
 * Сначала отметка «Служебные уведомления» (её ставит владелец в «Команда и
 * доступы»), потом роль: отметка без роли администратора/РОП/поддержки
 * ничего не даёт, роль без отметки — тоже.
 */
export function inPlatformAudience(
  user: { isRoot: boolean; platformSections: readonly string[]; platformSalesHead?: boolean; platformNotify?: boolean },
  audience: PlatformAudience
): boolean {
  if (user.platformNotify !== true) return false;
  if (isPlatformAdministrator(user)) return true;
  if (audience === "sales") return user.platformSalesHead === true && user.platformSections.includes("crm");
  return audience === "support" && user.platformSections.includes("support");
}

async function loadPlatformStaff(): Promise<StaffRow[]> {
  try {
    const rows = await db.user.findMany({
      where: {
        isActive: true,
        archivedAt: null,
        platformNotify: true,
        OR: [
          { isRoot: true },
          { platformSections: { hasEvery: [...PLATFORM_SECTION_KEYS] } },
          { platformSections: { has: "support" } },
          { platformSalesHead: true },
        ],
      },
      select: { email: true, telegramChatId: true, isRoot: true, platformSections: true, platformSalesHead: true, platformNotify: true },
      orderBy: { createdAt: "asc" },
    });
    return rows;
  } catch (error) {
    console.error("[platform-admin] не удалось получить команду платформы:", error);
    return [];
  }
}

/**
 * Активные получатели уведомлений платформы (по умолчанию — администраторы:
 * `isRoot` или пресет «Администратор») с включённой отметкой уведомлений.
 * Fresh role checks on every delivery; a DB failure returns no recipients.
 */
export async function getPlatformAdministrators(audience: PlatformAudience = "admins"): Promise<PlatformAdministrator[]> {
  const rows = await loadPlatformStaff();
  return rows
    .filter((row) => inPlatformAudience(row, audience))
    .map((row) => ({ email: row.email, telegramChatId: row.telegramChatId }));
}

/** Only verified role recipients; legacy env addresses cannot bypass the policy. */
export async function getPlatformAdminEmails(audience: PlatformAudience = "admins"): Promise<string[]> {
  const users = await getPlatformAdministrators(audience);
  return mergeAdminEmails([users.map((user) => user.email)]);
}

/** Telegram identities come from the same authorized accounts as email. */
export async function getPlatformAdminRecipientChatIds(audience: PlatformAudience = "admins"): Promise<string[]> {
  const users = await getPlatformAdministrators(audience);
  return mergeChatIds([users.map((user) => user.telegramChatId)]);
}

/** Чат команды поддержки: ответ из него на обращение уходит клиенту (свайп в боте). */
export async function isPlatformAdminChat(chatId: string): Promise<boolean> {
  return (await getPlatformAdminRecipientChatIds("support")).includes(chatId);
}

/**
 * Своё подробное письмо (обращение с вложениями, заявка) — каждому
 * адресату {@link getPlatformAdminEmails}. Сбой одного не мешает другим;
 * true, если ушло хотя бы одно.
 */
export async function sendToPlatformAdminEmails(
  send: (to: string) => Promise<boolean>,
  audience: PlatformAudience = "admins"
): Promise<boolean> {
  const emails = await getPlatformAdminEmails(audience);
  const results = await Promise.all(
    emails.map((to) =>
      send(to).catch((error: unknown) => {
        console.error("[platform-admin] письмо админу не ушло:", error);
        return false;
      })
    )
  );
  return results.some(Boolean);
}

/** Общее письмо из текста уведомления — тем, у кого нет своего письма. */
async function emailPlatformAdmins(text: string, audience: PlatformAudience): Promise<boolean> {
  const mail = adminNotificationEmail(text);
  const html = renderEmailLayout(escapeHtml(mail.title), mail.bodyHtml ? `<div style="color:#3f3f46;font-size:14px;line-height:1.6">${mail.bodyHtml}</div>` : "", null, {
    preheader: mail.title,
    footerHtml: `<p style="margin:6px 0 0;font-size:12px;color:#a1a1aa;text-align:center">Письмо администратору платформы WeSetup. Такое же уведомление приходит в Telegram, если он привязан.</p>`,
  });
  return sendToPlatformAdminEmails((to) => sendRawEmail(to, mail.subject, html), audience);
}

/**
 * Маскированное значение для показа в админке: «…638». Владелец не должен
 * гадать, чей chat id настроен, но и целиком светить его в UI незачем.
 */
export function maskChatId(chatId: string): string {
  return chatId.length <= 4 ? chatId : `…${chatId.slice(-4)}`;
}

/** Маска почты для той же цели: «yor…@gmail.com». */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) return email;
  const local = email.slice(0, at);
  const domain = email.slice(at);
  const head = local.slice(0, Math.min(3, local.length));
  return `${head}…${domain}`;
}

/**
 * Уведомление разрешённым администраторам платформы: Telegram из их
 * аккаунтов (`sendTelegramMessage`: TelegramLog и retry на 429) и их почта.
 * `audience: "support"` — обращения и чаты: ещё и менеджерам с разделом
 * «Обратная связь». `email: false` — у события своё подробное письмо (обращения, заявки),
 * его вызывающий шлёт сам через {@link sendToPlatformAdminEmails}.
 *
 * `client` — контекст клиента: место, местное время и «Открыть» (см. ниже).
 *
 * `kind` попадает в `TelegramLog.kind` как `admin:<kind>` — по логу видно,
 * какие именно служебные уведомления реально ушли. `dedupeKey` пишется
 * туда же: по паре kind+dedupeKey алерты о сбоях считают свой кулдаун
 * (см. `raisePlatformAlert`), не заводя отдельной таблицы.
 *
 * Возвращает true, если хотя бы одна отправка успешна (с `email: false` —
 * только Telegram): вызывающий код (форма обратной связи, бот) записывает по
 * этому флагу `adminTgNotifiedAt`.
 */
export async function notifyPlatformAdmin(
  text: string,
  opts?: {
    kind?: string;
    dedupeKey?: string;
    email?: boolean;
    audience?: PlatformAudience;
    /**
     * Действие клиента: в конец текста — его место с местным временем и
     * ссылка «Открыть» на клиента в админке (спека tg-client-location-2026-11).
     */
    client?: AdminClientContext | null;
    /** Inline-кнопки под сообщением в Telegram (в письмо не попадают). */
    reply_markup?: unknown;
  }
): Promise<boolean> {
  if (opts?.client) {
    text = appendAdminClientLines(text, await resolveAdminClientInfo(opts.client).catch(() => null));
  }
  const [telegram, email] = await Promise.all([
    telegramPlatformAdmins(text, opts),
    opts?.email === false
      ? Promise.resolve(false)
      : emailPlatformAdmins(text, opts?.audience ?? "admins").catch((error: unknown) => {
          console.error("[platform-admin] email failed:", error);
          return false;
        }),
  ]);
  return telegram || email;
}

async function telegramPlatformAdmins(
  text: string,
  opts?: { kind?: string; dedupeKey?: string; audience?: PlatformAudience; reply_markup?: unknown }
): Promise<boolean> {
  const chatIds = await getPlatformAdminRecipientChatIds(opts?.audience ?? "admins");
  if (chatIds.length === 0) {
    console.error(
      "[platform-admin] нет Telegram-чата: никто из получателей служебных уведомлений не привязал Telegram (Панель → «Моя почта и Telegram»)"
    );
    return false;
  }

  const kind = opts?.kind ? `admin:${opts.kind}` : "admin";
  const results = await Promise.all(
    chatIds.map(async (chatId) => {
      try {
        return await sendTelegramMessage(chatId, text, {
          delivery: { kind, dedupeKey: opts?.dedupeKey },
          ...(opts?.reply_markup ? { reply_markup: opts.reply_markup } : {}),
        });
      } catch (error) {
        console.error("[platform-admin] telegram send failed:", error);
        return false;
      }
    })
  );

  return results.some(Boolean);
}

/** Подробное письмо по обращению — команде поддержки (аудитория `support`). */
export function sendToSupportEmails(send: (to: string) => Promise<boolean>): Promise<boolean> {
  return sendToPlatformAdminEmails(send, "support");
}
