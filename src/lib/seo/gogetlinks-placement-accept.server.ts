import { db } from "@/lib/db";
import { isPlatformAdministrator } from "@/lib/platform-access";
import { GglChatError, type GglOrderDto, type reviewGglPlacement } from "@/lib/seo/gogetlinks-chat.server";
import type { PlatformActor } from "@/lib/seo/gogetlinks-orders.server";
import { runGglPlacementReview } from "@/lib/seo/gogetlinks-placement-review.server";
import { platformSettingStore } from "@/lib/seo/gogetlinks-watch-settings.server";

/**
 * Приёмка размещения кнопкой «✅ Принять» в Telegram. Логика общая с веб-маршрутом и
 * автоприёмкой (runGglPlacementReview); здесь — права администратора, понятные тексты
 * ошибок для ответа в боте и мгновенное уведомление о принятой ссылке.
 */
export class GglPlacementReviewError extends Error {
  constructor(
    public readonly status: number,
    /** Машинный код для API (`review_forbidden`, `not_found`, ...). */
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "GglPlacementReviewError";
  }
}

const MESSAGES: Record<string, string> = {
  review_forbidden: "Принять размещение может только администратор платформы",
  not_found: "Заявка не найдена",
  invalid_state: "Размещение уже не ждёт проверки",
  placement_checks_failed: "Проверки размещения не пройдены — откройте проверку на сайте",
};

export interface GglPlacementAcceptDeps {
  prismaClient?: Pick<typeof db, "gglOrder" | "platformSetting">;
  inspect?: (orderId: string) => Promise<{ canAccept: boolean }>;
  review?: typeof reviewGglPlacement;
  afterPaid?: () => Promise<unknown>;
}

export async function acceptGglPlacement(
  orderId: string,
  actor: PlatformActor,
  opts: { idempotencyKey?: string } & GglPlacementAcceptDeps = {},
): Promise<GglOrderDto> {
  const { idempotencyKey, prismaClient, ...deps } = opts;
  const client = prismaClient ?? db;
  let order: GglOrderDto;
  try {
    order = await runGglPlacementReview(
      {
        orderId,
        action: "accept",
        idempotencyKey: idempotencyKey ?? `accept:${orderId}`,
        user: { id: actor.id, name: actor.name },
        mayAccept: isPlatformAdministrator(actor),
      },
      {
        store: platformSettingStore(client as never),
        findOrderStatus: async (id) =>
          (await client.gglOrder.findFirst({ where: { id, campaign: { isWesetup: true } }, select: { status: true } }))?.status ?? null,
        ...(deps.inspect ? { inspect: deps.inspect } : {}),
        ...(deps.review ? { review: deps.review } : {}),
      },
    );
  } catch (err) {
    if (err instanceof GglChatError && MESSAGES[err.message]) {
      throw new GglPlacementReviewError(err.status, err.message, MESSAGES[err.message]!);
    }
    throw err;
  }
  if (order.status === "paid") {
    try {
      await (deps.afterPaid ?? (async () => (await import("@/lib/seo/gogetlinks-cron.server")).notifyGglPlacementEvents()))();
    } catch (error) {
      console.error("[ggl-review-alert] delivery will retry in cron:", error);
    }
  }
  return order;
}
