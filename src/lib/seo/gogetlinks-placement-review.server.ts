import { db } from "@/lib/db";
import { GglChatError, type GglOrderDto, reviewGglPlacement } from "@/lib/seo/gogetlinks-chat.server";
import { GglAuthError, GglCallError, GglIsolationError } from "@/lib/seo/gogetlinks-client.server";
import { inspectGglPlacement, type PlacementInspection } from "@/lib/seo/gogetlinks-placement.server";
import { type GglSettingStore, platformSettingStore } from "@/lib/seo/gogetlinks-watch-settings.server";

export interface GglPlacementReviewInput {
  orderId: string;
  action: "accept" | "request_revision";
  comment?: string;
  idempotencyKey: string;
  user: { id: string; name: string };
  /** Only platform administrators (or the opt-in auto-accept) may accept a placement. */
  mayAccept: boolean;
}

export interface GglPlacementReviewDeps {
  store?: GglSettingStore;
  findOrderStatus?: (orderId: string) => Promise<string | null>;
  inspect?: (orderId: string) => Promise<Pick<PlacementInspection, "canAccept">>;
  review?: typeof reviewGglPlacement;
}

/**
 * Shared accept / request-revision path for the root review route and the cron auto-accept.
 * Re-inspects the page before accepting, claims `ggl:placement-action:<id>:<action>` so a
 * repeated call only reconciles an ambiguous write, and releases the claim when GoGetLinks
 * explicitly did not apply it. Errors: GglChatError(403 review_forbidden | 404 not_found |
 * 409 invalid_state | 409 placement_checks_failed) plus the GoGetLinks client errors.
 */
export async function runGglPlacementReview(input: GglPlacementReviewInput, deps: GglPlacementReviewDeps = {}): Promise<GglOrderDto> {
  const store = deps.store ?? platformSettingStore();
  const findOrderStatus = deps.findOrderStatus ?? (async (id: string) =>
    (await db.gglOrder.findFirst({ where: { id, campaign: { isWesetup: true } }, select: { status: true } }))?.status ?? null);
  const inspect = deps.inspect ?? ((id: string) => inspectGglPlacement(id, true));
  const review = deps.review ?? reviewGglPlacement;

  if (input.action === "accept" && !input.mayAccept) throw new GglChatError(403, "review_forbidden");
  const status = await findOrderStatus(input.orderId);
  if (!status) throw new GglChatError(404, "not_found");
  if (status !== "on_check" && !(input.action === "accept" && status === "paid")) throw new GglChatError(409, "invalid_state");
  if (input.action === "accept" && status !== "paid") {
    const report = await inspect(input.orderId);
    if (!report.canAccept) throw new GglChatError(409, "placement_checks_failed");
  }

  const claimKey = `ggl:placement-action:${input.orderId}:${input.action}`;
  let claimedHere = await store.claim(claimKey, "pending");
  // A confirmed previous revision may be followed by a new on_check round.
  if (!claimedHere && input.action === "request_revision") {
    claimedHere = await store.compareAndSet(claimKey, "applied", "pending");
  }
  try {
    const order = await review({
      orderId: input.orderId,
      action: input.action,
      comment: input.comment,
      idempotencyKey: input.idempotencyKey,
      reconcileOnly: !claimedHere,
      user: input.user,
    });
    await store.set(claimKey, "applied");
    return order;
  } catch (err) {
    if (claimedHere && (err instanceof GglAuthError || err instanceof GglIsolationError || err instanceof GglCallError && err.gglClass === "not_applied")) {
      await store.remove(claimKey, "pending");
    }
    throw err;
  }
}
