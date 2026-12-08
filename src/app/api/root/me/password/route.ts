import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { recordAuditLog } from "@/lib/audit-log";
import { expireSignOutCookies } from "@/lib/auth-cookies";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { PASSWORD_MAX, newPasswordProblem } from "@/lib/platform-profile";
import { createRateLimiter } from "@/lib/rate-limit";
import { bumpSessionVersion } from "@/lib/session-version";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Перебор текущего пароля из угнанной сессии: 5 попыток за 15 минут. */
const limiter = createRateLimiter({ tokensPerInterval: 5, intervalMs: 15 * 60_000 });

const Body = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX),
  newPassword: z.string().max(PASSWORD_MAX + 1),
  repeatPassword: z.string().max(PASSWORD_MAX + 1),
});

/**
 * POST — смена своего пароля из «Мой профиль». Нужен текущий пароль:
 * открытая чужая вкладка не должна позволять увести аккаунт. После смены
 * все сессии (и эта) завершаются — вход заново с новым паролем.
 */
export async function POST(request: Request) {
  const session = await requireRoot();
  const userId = session.user.id;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const { currentPassword, newPassword, repeatPassword } = parsed.data;

  const problem = newPasswordProblem(currentPassword, newPassword, repeatPassword);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  if (!limiter.consume(userId)) return NextResponse.json({ error: "tooMany" }, { status: 429 });

  const user = await db.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  const ok = Boolean(user?.passwordHash) && (await bcrypt.compare(currentPassword, user!.passwordHash));
  if (!ok) return NextResponse.json({ error: "wrongCurrent" }, { status: 400 });
  limiter.refund(userId);

  await db.user.update({ where: { id: userId }, data: { passwordHash: await bcrypt.hash(newPassword, 12) } });
  await bumpSessionVersion(userId);
  await recordAuditLog({
    organizationId: session.user.organizationId,
    session,
    request,
    action: "security.password-change",
    entity: "User",
    entityId: userId,
  });
  const response = NextResponse.json({ ok: true, redirect: "/login" });
  expireSignOutCookies(response.cookies);
  return response;
}
