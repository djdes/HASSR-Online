import type { Composer, Context } from "grammy";
import type { Session } from "next-auth";
import { audit } from "@/lib/audit-helper";
import { db } from "@/lib/db";
import { linkedTelegramUserWhere } from "@/lib/bot/linked-user";
import { isPlatformAdministrator, PLATFORM_SECTION_KEYS } from "@/lib/platform-access";
import { getPlatformAdminRecipientChatIds } from "@/lib/platform-admin";
import { botCallbackRateLimiter } from "@/lib/rate-limit";
import type { PlatformActor } from "@/lib/seo/gogetlinks-orders.server";

/**
 * Кнопки под уведомлениями GoGetLinks (см. `gogetlinks-cron.server.ts`):
 *   - `ggl:approve:<slotId>` — подтвердить закупку слота (отправить заявку в GoGetLinks);
 *   - `ggl:accept:<orderId>` — принять размещение после повторной проверки;
 *   - `ggl:reply:<messageId>` — отправить вебмастеру показанный ИИ-черновик;
 *   - `ggl:autopilot-cancel:<slotId>` — отменить автопокупку слота.
 * Нажать может администратор платформы (получатель служебных уведомлений) или
 * активный сотрудник с разделом «SEO»; закупка и приёмка — только администратор,
 * как в веб-маршрутах. Каждое действие пишется в AuditLog.
 */

export type GglCallbackAction = "approve" | "accept" | "reply" | "autopilot-cancel";

export const GGL_CALLBACK_PATTERN = /^ggl:(approve|accept|reply|autopilot-cancel):([A-Za-z0-9_-]{10,40})$/;

export interface GglTelegramUser {
  id: string;
  name: string | null;
  email: string | null;
  isRoot: boolean;
  platformSections: string[];
}

export interface GglCallbackDeps {
  getAdminChatIds: () => Promise<string[]>;
  findUserByChatId: (chatId: string) => Promise<GglTelegramUser | null>;
  /** Builds the actor exactly like `resolveGglActorFromSession` does for the web. */
  resolveActor: (user: GglTelegramUser) => Promise<PlatformActor>;
  approveSlot: (slotId: string, actor: PlatformActor, idempotencyKey: string) => Promise<{ slotStatus: string }>;
  acceptPlacement: (orderId: string, actor: PlatformActor, idempotencyKey: string) => Promise<{ status: string }>;
  sendReply: (input: {
    threadId: string;
    body: string;
    idempotencyKey: string;
    user: { id: string; name: string };
  }) => Promise<{ deliveryStatus: string }>;
  readSetting: (key: string) => Promise<string | null>;
  writeSetting: (key: string, value: string) => Promise<void>;
  writeAudit: (entry: {
    action: string;
    entity: string;
    entityId: string;
    actor: { id: string; name: string };
    details: Record<string, unknown>;
  }) => Promise<void>;
}

export interface GglCallbackResult {
  /** The action was authorized and attempted (the message gets edited). */
  attempted: boolean;
  ok: boolean;
  /** Status line for the message / callback answer. */
  text: string;
}

const AUDIT_ACTIONS: Record<GglCallbackAction, { action: string; entity: string }> = {
  approve: { action: "ggl.telegram.slot_approve", entity: "GglPlannedSlot" },
  accept: { action: "ggl.telegram.placement_accept", entity: "GglOrder" },
  reply: { action: "ggl.telegram.reply_send", entity: "GglMessage" },
  "autopilot-cancel": { action: "ggl.telegram.autopilot_cancel", entity: "GglPlannedSlot" },
};

/** GoGetLinks errors (`GglOrderError`, `GglChatError`, ...) carry user-facing Russian messages. */
function errorText(error: unknown): string {
  if (error instanceof Error && error.name.startsWith("Ggl") && error.message.trim()) return error.message;
  return "Не удалось выполнить действие — откройте закупку ссылок на сайте";
}

function parseDraft(value: string | null): { threadId: string; body: string } | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as { threadId?: unknown; body?: unknown };
    return typeof parsed.threadId === "string" && typeof parsed.body === "string" && parsed.body.trim()
      ? { threadId: parsed.threadId, body: parsed.body }
      : null;
  } catch {
    return null;
  }
}

export type GglCallbackAuth =
  | { ok: true; actor: PlatformActor }
  | { ok: false; text: string };

/** Who pressed the button, and may they do this action. */
export async function authorizeGglCallback(
  chatId: string,
  action: GglCallbackAction,
  deps: Pick<GglCallbackDeps, "getAdminChatIds" | "findUserByChatId" | "resolveActor">,
): Promise<GglCallbackAuth> {
  const [adminChatIds, user] = await Promise.all([
    deps.getAdminChatIds().catch(() => [] as string[]),
    deps.findUserByChatId(chatId).catch(() => null),
  ]);
  const isAdminChat = adminChatIds.map(value => value.trim()).includes(chatId);
  const seoUser = Boolean(user && (isPlatformAdministrator(user) || user.platformSections.includes("seo")));
  if (!isAdminChat && !seoUser) {
    return { ok: false, text: "Нет доступа к закупке ссылок" };
  }

  const actor: PlatformActor = user
    ? await deps.resolveActor(user)
    : { id: `telegram:${chatId}`, name: "Администратор (Telegram)", isRoot: true, platformSections: [...PLATFORM_SECTION_KEYS] };
  const isAdmin = isAdminChat || isPlatformAdministrator(actor);
  if ((action === "approve" || action === "accept") && !isAdmin) {
    return { ok: false, text: "Это может сделать только администратор платформы" };
  }
  return { ok: true, actor };
}

/** Runs an authorized action; `nonce` makes each approve press a fresh order idempotency key. */
export async function runGglCallbackAction(
  chatId: string,
  action: GglCallbackAction,
  id: string,
  actor: PlatformActor,
  deps: GglCallbackDeps,
  nonce: string = Date.now().toString(36),
): Promise<GglCallbackResult> {
  let result: GglCallbackResult;
  try {
    if (action === "approve") {
      const approved = await deps.approveSlot(id, actor, `tg-approve:${id}:${nonce}`);
      result = approved.slotStatus === "ordered"
        ? { attempted: true, ok: true, text: "✅ Отправлено в GoGetLinks" }
        : { attempted: true, ok: false, text: "❗ GoGetLinks не подтвердил отправку заявки" };
    } else if (action === "accept") {
      const order = await deps.acceptPlacement(id, actor, `tg-accept:${id}`);
      result = order.status === "paid"
        ? { attempted: true, ok: true, text: "✅ Размещение принято" }
        : { attempted: true, ok: false, text: "❗ GoGetLinks не подтвердил приёмку — проверьте на сайте" };
    } else if (action === "reply") {
      const draft = parseDraft(await deps.readSetting(`ggl:reply-draft:${id}`));
      if (!draft) {
        result = { attempted: true, ok: false, text: "❗ Черновик не найден — ответьте в чате на сайте" };
      } else {
        const sent = await deps.sendReply({
          threadId: draft.threadId,
          body: draft.body,
          idempotencyKey: `tg-reply:${id}`,
          user: { id: actor.id, name: actor.name },
        });
        result = sent.deliveryStatus === "synced"
          ? { attempted: true, ok: true, text: "✉️ Ответ отправлен вебмастеру" }
          : sent.deliveryStatus === "failed"
            ? { attempted: true, ok: false, text: "❗ Ответ не отправлен — попробуйте в чате на сайте" }
            : { attempted: true, ok: true, text: "⏳ Ответ отправляется — проверьте чат на сайте" };
      }
    } else {
      await deps.writeSetting(`ggl:autopilot:cancel:${id}`, "cancelled");
      result = { attempted: true, ok: true, text: "Автопокупка отменена" };
    }
  } catch (error) {
    if (!(error instanceof Error && error.name.startsWith("Ggl"))) console.error(`[ggl-telegram] ${action} failed:`, error);
    result = { attempted: true, ok: false, text: `❗ ${errorText(error)}` };
  }

  const auditMeta = AUDIT_ACTIONS[action];
  await deps.writeAudit({
    action: auditMeta.action,
    entity: auditMeta.entity,
    entityId: id,
    actor: { id: actor.id, name: actor.name },
    details: { via: "telegram", chatId, ok: result.ok, result: result.text },
  }).catch((error: unknown) => console.error("[ggl-telegram] audit failed:", error));
  return result;
}

export async function handleGglCallback(
  chatId: string,
  action: GglCallbackAction,
  id: string,
  deps: GglCallbackDeps,
  nonce?: string,
): Promise<GglCallbackResult> {
  const auth = await authorizeGglCallback(chatId, action, deps);
  if (!auth.ok) return { attempted: false, ok: false, text: auth.text };
  return runGglCallbackAction(chatId, action, id, auth.actor, deps, nonce);
}

function defaultDeps(): GglCallbackDeps {
  return {
    getAdminChatIds: () => getPlatformAdminRecipientChatIds(),
    findUserByChatId: chatId => db.user.findFirst({
      where: linkedTelegramUserWhere(chatId),
      select: { id: true, name: true, email: true, isRoot: true, platformSections: true },
      orderBy: [{ isRoot: "desc" }, { createdAt: "asc" }],
    }),
    resolveActor: async user => {
      const { resolveGglActorFromSession } = await import("@/lib/seo/gogetlinks-orders.server");
      const session = { user: { id: user.id, name: user.name, email: user.email, isRoot: user.isRoot } } as unknown as Session;
      return resolveGglActorFromSession(session);
    },
    approveSlot: async (slotId, actor, idempotencyKey) => {
      const { approvePlannedSlot } = await import("@/lib/seo/gogetlinks-orders.server");
      return approvePlannedSlot({ slotId, actor, idempotencyKey });
    },
    acceptPlacement: async (orderId, actor, idempotencyKey) => {
      const { acceptGglPlacement } = await import("@/lib/seo/gogetlinks-placement-accept.server");
      return acceptGglPlacement(orderId, actor, { idempotencyKey });
    },
    sendReply: async input => {
      const { replyToGglThread } = await import("@/lib/seo/gogetlinks-chat.server");
      return replyToGglThread(input);
    },
    readSetting: async key => (await db.platformSetting.findUnique({ where: { key } }))?.value ?? null,
    writeSetting: async (key, value) => {
      await db.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    },
    writeAudit: entry => audit({
      orgId: process.env.PLATFORM_ORG_ID?.trim() || "platform",
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId,
      actor: entry.actor,
      details: entry.details,
    }),
  };
}

let depsOverride: GglCallbackDeps | null = null;
export function setGglCallbackDepsForTests(deps: GglCallbackDeps | null): void {
  depsOverride = deps;
}

const SLOW_ACTIONS: ReadonlySet<GglCallbackAction> = new Set(["approve", "accept", "reply"]);

export function registerGglHandlers(composer: Composer<Context>) {
  composer.callbackQuery(GGL_CALLBACK_PATTERN, async (ctx) => {
    const fromId = ctx.from?.id;
    if (!fromId) return;
    const action = ctx.match[1] as GglCallbackAction;
    const id = ctx.match[2];

    if (!botCallbackRateLimiter.consume(`${fromId}:ggl`)) {
      await ctx.answerCallbackQuery({ text: "Слишком часто, подождите немного", show_alert: false });
      return;
    }

    const deps = depsOverride ?? defaultDeps();
    const chatId = String(fromId);
    const auth = await authorizeGglCallback(chatId, action, deps);
    if (!auth.ok) {
      await ctx.answerCallbackQuery({ text: auth.text, show_alert: true }).catch(() => undefined);
      return;
    }

    // GoGetLinks may take longer than the callback answer window: answer first, then edit the message.
    const answered = SLOW_ACTIONS.has(action);
    if (answered) await ctx.answerCallbackQuery({ text: "⏳ Выполняю…" }).catch(() => undefined);

    const result = await runGglCallbackAction(chatId, action, id, auth.actor, deps, ctx.callbackQuery.id);
    if (!answered) await ctx.answerCallbackQuery({ text: result.text }).catch(() => undefined);

    // Показываем итог в самом сообщении и убираем нажатую кнопку.
    const message = ctx.callbackQuery.message;
    const rows = message && "reply_markup" in message ? message.reply_markup?.inline_keyboard ?? [] : [];
    const left = rows
      .map(row => row.filter(button => !("callback_data" in button && button.callback_data === ctx.callbackQuery.data)))
      .filter(row => row.length > 0);
    try {
      if (message && "text" in message && message.text) {
        await ctx.editMessageText(`${message.text}\n\n${result.text}`, {
          entities: message.entities,
          reply_markup: { inline_keyboard: left },
          link_preview_options: { is_disabled: true },
        });
      } else {
        await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: left } });
        await ctx.reply(result.text);
      }
    } catch {
      await ctx.reply(result.text).catch(() => undefined);
    }
  });
}
