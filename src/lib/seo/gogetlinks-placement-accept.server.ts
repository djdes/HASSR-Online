import { db } from "@/lib/db";
import { isPlatformAdministrator } from "@/lib/platform-access";
import { GglAuthError, GglCallError, GglIsolationError } from "@/lib/seo/gogetlinks-client.server";
import { type GglOrderDto, reviewGglPlacement } from "@/lib/seo/gogetlinks-chat.server";
import type { PlatformActor } from "@/lib/seo/gogetlinks-orders.server";
import { inspectGglPlacement } from "@/lib/seo/gogetlinks-placement.server";

/**
 * Приёмка/возврат размещения GoGetLinks — общая логика для веб-маршрута
 * `POST /api/root/gogetlinks/orders/[id]/review` и кнопки «✅ Принять» в Telegram.
 * Перед приёмкой размещение проверяется заново (`inspectGglPlacement`); если хоть
 * одна проверка не прошла, принимать нельзя.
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

export interface GglPlacementReviewInput {
  orderId: string;
  action: "accept" | "request_revision";
  comment?: string;
  idempotencyKey: string;
  actor: PlatformActor;
}

export interface GglPlacementReviewDeps {
  prismaClient?: Pick<typeof db, "gglOrder" | "platformSetting">;
  inspect?: (orderId: string) => Promise<{ canAccept: boolean }>;
  review?: typeof reviewGglPlacement;
  afterPaid?: () => Promise<unknown>;
}

export async function runGglPlacementReview(
  input: GglPlacementReviewInput,
  deps: GglPlacementReviewDeps = {},
): Promise<GglOrderDto> {
  const client = deps.prismaClient ?? db;
  const { orderId: id, action, actor } = input;
  const claimKey = `ggl:placement-action:${id}:${action}`;
  let claimedHere = false;
  try {
    if (action === "accept" && !isPlatformAdministrator(actor)) {
      throw new GglPlacementReviewError(403, "review_forbidden", "Принять размещение может только администратор платформы");
    }
    const current = await client.gglOrder.findFirst({ where: { id, campaign: { isWesetup: true } }, select: { status: true } });
    if (!current) throw new GglPlacementReviewError(404, "not_found", "Заявка не найдена");
    if (current.status !== "on_check" && !(action === "accept" && current.status === "paid")) {
      throw new GglPlacementReviewError(409, "invalid_state", "Размещение уже не ждёт проверки");
    }
    if (action === "accept" && current.status !== "paid") {
      const report = await (deps.inspect ?? (orderId => inspectGglPlacement(orderId, true)))(id);
      if (!report.canAccept) {
        throw new GglPlacementReviewError(409, "placement_checks_failed", "Проверки размещения не пройдены — откройте проверку на сайте");
      }
    }
    const claim = await client.platformSetting.createMany({ data: [{ key: claimKey, value: "pending" }], skipDuplicates: true });
    claimedHere = claim.count === 1;
    // A confirmed previous revision may be followed by a new on_check round.
    if (!claimedHere && action === "request_revision") {
      const nextRound = await client.platformSetting.updateMany({ where: { key: claimKey, value: "applied" }, data: { value: "pending" } });
      claimedHere = nextRound.count === 1;
    }
    const order = await (deps.review ?? reviewGglPlacement)({
      orderId: id,
      action,
      comment: input.comment,
      idempotencyKey: input.idempotencyKey,
      reconcileOnly: !claimedHere,
      user: { id: actor.id, name: actor.name },
    });
    await client.platformSetting.update({ where: { key: claimKey }, data: { value: "applied" } });
    if (order.status === "paid") {
      try {
        await (deps.afterPaid ?? (async () => (await import("@/lib/seo/gogetlinks-cron.server")).notifyGglPlacementEvents()))();
      } catch (error) {
        console.error("[ggl-review-alert] delivery will retry in cron:", error);
      }
    }
    return order;
  } catch (err) {
    if (claimedHere && (err instanceof GglAuthError || err instanceof GglIsolationError || err instanceof GglCallError && err.gglClass === "not_applied")) {
      await client.platformSetting.deleteMany({ where: { key: claimKey, value: "pending" } });
    }
    throw err;
  }
}

/** Приёмка размещения (кнопка в Telegram и веб): та же проверка прав и состояния, что в веб-маршруте. */
export function acceptGglPlacement(
  orderId: string,
  actor: PlatformActor,
  opts: { idempotencyKey?: string } & GglPlacementReviewDeps = {},
): Promise<GglOrderDto> {
  const { idempotencyKey, ...deps } = opts;
  return runGglPlacementReview(
    { orderId, action: "accept", idempotencyKey: idempotencyKey ?? `accept:${orderId}`, actor },
    deps,
  );
}
