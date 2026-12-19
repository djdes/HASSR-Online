import type { Composer, Context } from "grammy";
import { createTranslator } from "use-intl/core";
import {
  hashBotInviteToken,
  stripBotInvitePrefix,
} from "@/lib/bot-invite-tokens";
import { loadTelegramStartHome } from "@/lib/bot/start-home";
import { resolveLinkedTelegramUser } from "@/lib/bot/linked-user";
import {
  buildTelegramLinkedStartReply,
  buildTelegramUnlinkedStartReply,
  setLocalizedTelegramChatCommands,
  telegramCommandNamesFor,
  telegramStartError,
  type TelegramStaticStartErrorKey,
  type TelegramLinkedStartState,
} from "@/lib/bot/start-response";
import { db } from "@/lib/db";
import { telegramConsultantFooter } from "@/lib/partners/branding";
import { claimLinkToken, parseLinkToken } from "@/lib/telegram";
import { getMiniAppBaseUrlFromEnv } from "@/lib/journal-obligation-links";
import { buildTelegramWebAppKeyboard } from "@/lib/telegram-web-app";
import { resolveLocale, type Locale } from "@/i18n/locales";
import { loadMessages, type Messages } from "@/i18n/messages";
import { BILLING_LIMIT_CODE } from "@/lib/billing-period";
import { parseOwnJournalStartPayload } from "@/lib/own-journal-links";
import { resolveOwnJournalStart } from "@/lib/own-journal-bot.server";

async function localeForUserId(userId: string): Promise<Locale> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { locale: true, organization: { select: { locale: true } } },
  });
  return resolveLocale({
    authenticated: true,
    userLocale: user?.locale,
    organizationLocale: user?.organization.locale,
  });
}

async function localeForChat(chatId: string): Promise<Locale> {
  const user = await resolveLinkedTelegramUser(chatId);
  return resolveLocale({
    authenticated: Boolean(user),
    userLocale: user?.locale,
    organizationLocale: user?.organization.locale,
  });
}

async function replyStartError(ctx: Context, key: TelegramStaticStartErrorKey, locale: Locale = "ru"): Promise<void> {
  const messages = await loadMessages(locale);
  await ctx.reply(telegramStartError(key, locale, messages));
}

async function setChatCommands(
  ctx: Context,
  chatId: string,
  messages: Messages,
  kind: Parameters<typeof telegramCommandNamesFor>[0]
): Promise<void> {
  // Keep the /start reply available even if Telegram rejects a scoped menu update.
  // Меню — по главному экрану (= «Роль»): команды руководства только руководству.
  await setLocalizedTelegramChatCommands(ctx.api, chatId, messages, (error) => {
    console.warn("[bot:start] Failed to localize chat command menu:", error);
  }, telegramCommandNamesFor(kind));
}

function getMiniAppBaseUrl(): string | null {
  return getMiniAppBaseUrlFromEnv();
}

async function replyWithLinkedStart(
  ctx: Context,
  state: TelegramLinkedStartState,
  buttonUrl: string | null,
  consultantFooter = "",
  locale: Locale = "ru",
  messages?: Messages
): Promise<void> {
  const activeMessages = messages ?? await loadMessages(locale);
  const reply = buildTelegramLinkedStartReply(state, buttonUrl, consultantFooter, locale, activeMessages);
  await ctx.reply(reply.text, {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(reply.buttonLabel && reply.buttonUrl
      ? {
          reply_markup: buildTelegramWebAppKeyboard({
            label: reply.buttonLabel,
            url: reply.buttonUrl,
          }),
        }
      : {}),
  });
}

export async function replyWithLoadedStartHome(
  ctx: Context,
  fromId: string
): Promise<void> {
  const home = await loadTelegramStartHome({
    chatId: fromId,
    miniAppBaseUrl: getMiniAppBaseUrl(),
  });

  const locale = home.kind === "unlinked" ? "ru" : home.actor.locale;
  const messages = await loadMessages(locale);
  await setChatCommands(ctx, fromId, messages, home.kind);

  if (home.kind === "unlinked") {
    const tStart = createTranslator({
      locale,
      messages,
      namespace: "telegram.bot.start",
    });
    await ctx.reply(buildTelegramUnlinkedStartReply(locale, messages).text, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: {
        keyboard: [[{ text: tStart("sharePhoneButton"), request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true,
      },
    });
    return;
  }

  // Раньше здесь стоял «шлагбаум смены»: линейному сотруднику вместо
  // задач выдавалась одна кнопка «Начать смену». Отметки начала смены
  // в приложении больше нет — смены ставит руководитель в графике
  // кабинета, — поэтому бот сразу отдаёт задачи всем одинаково.
  // White-label: клиенты партнёра видят в приветствии «Ваш консультант».
  // Организация — из того же поиска, что и экран (действующий, не в архиве).
  const consultantFooter = await telegramConsultantFooter(home.actor.organizationId);

  if (home.kind === "manager") {
    await replyWithLinkedStart(
      ctx,
      {
        name: home.actor.name,
        role: home.actor.role,
        isRoot: home.actor.isRoot,
        kind: "manager",
        pendingCount: home.summary.pending,
        employeesWithPending: home.summary.employeesWithPending,
      },
      home.buttonUrl,
      consultantFooter,
      locale,
      messages
    );
    return;
  }

  if (home.kind === "readonly") {
    await replyWithLinkedStart(
      ctx,
      {
        name: home.actor.name,
        role: home.actor.role,
        isRoot: home.actor.isRoot,
        kind: "readonly",
      },
      home.buttonUrl,
      consultantFooter,
      locale,
      messages
    );
    return;
  }

  await replyWithLinkedStart(
    ctx,
    {
      name: home.actor.name,
      role: home.actor.role,
      isRoot: home.actor.isRoot,
      kind: "staff",
      nextActionLabel: home.nextAction?.label ?? null,
    },
    home.buttonUrl,
    consultantFooter,
    locale,
    messages
  );
}

/**
 * Handle `/start <payload>` messages.
 *
 * The only payload shape Stage 1 recognises is `inv_<raw>`: a TG-first
 * invite. When a match is found we bind the caller's TG user id to the
 * pending `User`, flip `isActive`, mark the token consumed, then reply
 * with a Mini App Web App button.
 *
 * Every branch that results in a DM reply MUST use plain text (no HTML /
 * Markdown) to avoid accidental entity escaping issues. The bot never
 * echoes the raw token back.
 */

/**
 * Привязка собственного аккаунта по ссылке из настроек.
 *
 * Возвращает true, если payload оказался токеном привязки и ответ уже
 * отправлен. false — payload чужой, пусть решает вызывающий.
 */
async function handleSelfLinkToken(
  ctx: Context,
  payload: string,
  chatId: string
): Promise<boolean> {
  const parsed = parseLinkToken(payload);
  if (!parsed) return false;

  const user = await db.user.findUnique({
    where: { id: parsed.userId },
    select: { id: true, name: true },
  });
  if (!user) {
    await replyStartError(ctx, "accountNotFound", await localeForChat(chatId));
    return true;
  }

  // Один Telegram — один сотрудник: иначе поиск по telegramChatId начнёт
  // отдавать чужую учётную запись, и Mini App откроется не тому.
  const collision = await db.user.findFirst({
    where: { telegramChatId: chatId, id: { not: user.id } },
    select: { id: true },
  });
  if (collision) {
    await replyStartError(ctx, "alreadyLinkedSelf", await localeForUserId(collision.id));
    return true;
  }

  // Ссылка одноразовая: случайный повторный переход с другого Telegram не
  // должен перепривязать аккаунт.
  const claim = await claimLinkToken(payload, chatId);
  if (claim.status !== "ok") {
    await replyStartError(ctx, "linkUsed", await localeForChat(chatId));
    return true;
  }

  await db.user.update({
    where: { id: user.id },
    data: { telegramChatId: chatId },
  });

  await replyWithLoadedStartHome(ctx, chatId);
  return true;
}

/**
 * Ссылка «Открыть в Telegram» своего журнала (`oj_<id>`, 2026-12-08): кнопка с
 * окном записи тому, кто ведёт журнал; остальным — «журнал не найден».
 * Непривязанный Telegram получает обычную подсказку, как привязаться.
 */
async function replyOwnJournalStart(ctx: Context, journalId: string, chatId: string): Promise<void> {
  const start = await resolveOwnJournalStart(chatId, journalId, getMiniAppBaseUrl());
  if (start.kind === "unlinked") {
    await replyWithLoadedStartHome(ctx, chatId);
    return;
  }
  const messages = await loadMessages(start.locale);
  const t = createTranslator({ locale: start.locale, messages, namespace: "telegram.bot.ownJournal" });
  if (start.kind === "missing") {
    await ctx.reply(t("notFound"));
    return;
  }
  if (!start.url) {
    await ctx.reply(t("noApp", { title: start.title }));
    return;
  }
  await ctx.reply(t("open", { title: start.title }), {
    reply_markup: buildTelegramWebAppKeyboard({ label: t("button"), url: start.url }),
  });
}

export function registerStartHandler(composer: Composer<Context>): void {
  composer.command("start", async (ctx) => {
    const payload = ctx.match?.trim();
    if (!payload) {
      const fromId = ctx.from?.id;
      if (!fromId) {
        await replyStartError(ctx, "cannotIdentify");
        return;
      }

      await replyWithLoadedStartHome(ctx, String(fromId));
      return;
    }

    const fromId = ctx.from?.id;
    if (!fromId) {
      await replyStartError(ctx, "cannotIdentify");
      return;
    }

    if (!stripBotInvitePrefix(payload)) {
      // Третий тип payload — свой журнал организации: «Открыть в Telegram» в окне QR-кода журнала.
      const journalId = parseOwnJournalStartPayload(payload);
      if (journalId) {
        await replyOwnJournalStart(ctx, journalId, String(fromId));
        return;
      }
      // Второй тип payload — HMAC-токен привязки СВОЕГО аккаунта из
      // «Настройки → Уведомления». Раньше обработчик знал только про
      // приглашения `inv_`, и человек, привязывающий собственный
      // Telegram, получал «Ссылка-приглашение некорректна. Попросите
      // руководителя создать новую» — совет, который ему не помогал:
      // ссылку он сгенерировал сам и она была верной.
      const handled = await handleSelfLinkToken(ctx, payload, String(fromId));
      if (handled) return;

      await replyStartError(ctx, "unrecognizedLink", await localeForChat(String(fromId)));
      return;
    }

    const tokenHash = hashBotInviteToken(payload);

    const token = await db.botInviteToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!token) {
      await replyStartError(ctx, "inviteNotFound", await localeForChat(String(fromId)));
      return;
    }
    const inviteeLocale = await localeForUserId(token.userId);
    if (token.consumedAt) {
      await replyStartError(ctx, "inviteUsed", inviteeLocale);
      return;
    }
    if (token.expiresAt.getTime() < Date.now()) {
      await replyStartError(ctx, "inviteExpired", inviteeLocale);
      return;
    }
    // Приглашение не возвращает уволенного (ревью ролей 2026-12-17): раньше
    // старая ссылка ставила архивному isActive=true и пускала в кабинет.
    if (token.user.archivedAt) {
      await replyStartError(ctx, "inviteArchived", inviteeLocale);
      return;
    }

    const chatIdStr = String(fromId);

    // Forbid reusing a TG account that's already tied to a different user:
    // otherwise two physical employees could share one Telegram, and our
    // `User.telegramChatId` lookup would silently route Mini App sessions
    // to whichever row is found first.
    const collision = await db.user.findFirst({
      where: {
        telegramChatId: chatIdStr,
        id: { not: token.userId },
      },
      select: { id: true },
    });
    if (collision) {
      await replyStartError(ctx, "alreadyLinkedInvite", await localeForUserId(collision.id));
      return;
    }

    // Привязка по приглашению включает сотрудника — место в тарифе. На
    // бесплатном после конца бесплатного периода — только после оплаты.
    const { checkUserActivation } = await import("@/lib/billing.server");
    const seats = await checkUserActivation(token.userId, {
      source: "bot.invite",
      audience: "invitee",
    });
    if (!seats.ok) {
      if (seats.code === BILLING_LIMIT_CODE) {
        const messages = await loadMessages(inviteeLocale);
        const t = createTranslator({ locale: inviteeLocale, messages, namespace: "telegram.bot.errors" });
        // Лимит текущего тарифа и следующий: бесплатный → «Стандарт»,
        // «Стандарт» → «Премиум», «Премиум» → поддержка (по согласованию).
        const key =
          seats.nextTier === "standard" ? "inviteSeatLimit" : seats.nextTier === "premium" ? "inviteSeatLimitPremium" : "inviteSeatLimitContact";
        await ctx.reply(t(key, { limit: seats.limit }));
      } else {
        await ctx.reply(seats.error);
      }
      return;
    }

    await db.$transaction([
      db.user.update({
        where: { id: token.userId },
        data: {
          telegramChatId: chatIdStr,
          isActive: true,
        },
      }),
      db.botInviteToken.update({
        where: { id: token.id },
        data: { consumedAt: new Date() },
      }),
    ]);

    await replyWithLoadedStartHome(ctx, chatIdStr);
  });
}
