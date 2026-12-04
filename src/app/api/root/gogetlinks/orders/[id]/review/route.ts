import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { isPlatformAdministrator } from "@/lib/platform-access";
import { resolveGglActorFromSession } from "@/lib/seo/gogetlinks-orders.server";
import { inspectGglPlacement } from "@/lib/seo/gogetlinks-placement.server";
import {
  GglAuthError,
  GglCallError,
  GglIsolationError,
} from "@/lib/seo/gogetlinks-client.server";
import { GglChatError, reviewGglPlacement } from "@/lib/seo/gogetlinks-chat.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const reviewBodySchema = z
  .object({
    action: z.enum(["accept", "request_revision"]),
    comment: z
      .string()
      .trim()
      .max(4000, "Комментарий слишком длинный (максимум 4000 символов)")
      .optional(),
    idempotencyKey: z
      .string()
      .trim()
      .min(1, "Укажите ключ идемпотентности (idempotencyKey)")
      .max(160),
  })
  .refine(
    (val) =>
      val.action !== "request_revision" || Boolean(val.comment && val.comment.trim().length >= 5),
    {
      path: ["comment"],
      message: "Укажите причину возврата на доработку (минимум 5 символов)",
    },
  );

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await requireRoot();
  const { id } = await context.params;
  if (!id?.trim()) {
    return NextResponse.json({ error: "Не указан идентификатор заявки" }, { status: 400 });
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = reviewBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Некорректные параметры проверки размещения" },
      { status: 400 },
    );
  }

  const claimKey = `ggl:placement-action:${id}:${parsed.data.action}`;
  let claimedHere = false;
  try {
    const actor = await resolveGglActorFromSession(session);
    if (parsed.data.action === "accept" && !isPlatformAdministrator(actor)) return NextResponse.json({ error: "review_forbidden" },{ status: 403 });
    const current = await db.gglOrder.findFirst({ where: { id, campaign: { isWesetup: true } }, select: { status: true } });
    if (!current) return NextResponse.json({ error: "not_found" },{ status: 404 });
    if (current.status !== "on_check" && !(parsed.data.action === "accept" && current.status === "paid")) return NextResponse.json({ error: "invalid_state" },{ status: 409 });
    if (parsed.data.action === "accept" && current.status !== "paid") {
      const report = await inspectGglPlacement(id,true);
      if (!report.canAccept) return NextResponse.json({ error: "placement_checks_failed" },{ status: 409 });
    }
    const claim = await db.platformSetting.createMany({ data: [{ key: claimKey, value: "pending" }], skipDuplicates: true });
    claimedHere = claim.count === 1;
    // A confirmed previous revision may be followed by a new on_check round.
    if (!claimedHere && parsed.data.action === "request_revision") {
      const nextRound = await db.platformSetting.updateMany({ where: { key: claimKey, value: "applied" }, data: { value: "pending" } });
      claimedHere = nextRound.count === 1;
    }
    const order = await reviewGglPlacement({
      orderId: id,
      action: parsed.data.action,
      comment: parsed.data.comment,
      idempotencyKey: parsed.data.idempotencyKey,
      reconcileOnly: !claimedHere,
      user: {
        id: session.user.id,
        name: session.user.name ?? session.user.email ?? "root",
      },
    });
    await db.platformSetting.update({ where: { key: claimKey }, data: { value: "applied" } });
    if (order.status === "paid") {
      try { await (await import("@/lib/seo/gogetlinks-cron.server")).notifyGglPlacementEvents(); }
      catch(error) { console.error("[ggl-review-alert] delivery will retry in cron:",error); }
    }
    return NextResponse.json({ order });
  } catch (err) {
    if (claimedHere && (err instanceof GglAuthError || err instanceof GglIsolationError || err instanceof GglCallError && err.gglClass === "not_applied")) {
      await db.platformSetting.deleteMany({ where: { key: claimKey, value: "pending" } });
    }
    if (err instanceof GglChatError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof GglIsolationError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof GglAuthError) {
      return NextResponse.json({ error: err.message }, { status: 422 });
    }
    if (err instanceof GglCallError) {
      return NextResponse.json({ error: err.message }, { status: 502 });
    }
    console.error("[ggl-order-review] unexpected error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Не удалось выполнить действие проверки размещения в GoGetLinks",
      },
      { status: 500 },
    );
  }
}
