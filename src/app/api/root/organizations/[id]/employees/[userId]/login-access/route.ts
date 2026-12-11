import { NextResponse } from "next/server";
import { z } from "zod";

import { requireSuperRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { LOGIN_ACCESS_CHANNELS, LoginAccessError, sendLoginAccess } from "@/lib/login-access.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; userId: string }> };
const Body = z.strictObject({
  channels: z.array(z.enum(LOGIN_ACCESS_CHANNELS)).min(1).max(LOGIN_ACCESS_CHANNELS.length),
});

/**
 * POST — «Отправить вход» (владелец, 2026-12-11): одноразовая ссылка входа
 * на почту, уведомление без секрета — в Telegram и SMS. Только суперадмин.
 * Ответ — итог по каждому каналу; в журнал — каналы и итог, не ссылка.
 */
export async function POST(request: Request, { params }: Context) {
  const session = await requireSuperRoot();
  const { id, userId } = await params;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  let result;
  try {
    result = await sendLoginAccess({ organizationId: id, userId, channels: parsed.data.channels });
  } catch (error) {
    if (error instanceof LoginAccessError) {
      return NextResponse.json({ error: error.code }, { status: error.code === "notFound" ? 404 : 409 });
    }
    console.error("[login-access] failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }

  await db.auditLog
    .create({
      data: {
        organizationId: id,
        userId: session.user.id,
        userName: session.user.name,
        action: "root.employee.login-access",
        entity: "user",
        entityId: userId,
        details: { channels: parsed.data.channels, result },
      },
    })
    .catch((error: unknown) => console.error("[login-access] audit failed", error instanceof Error ? error.message : error));

  return NextResponse.json({ ok: true, result });
}
