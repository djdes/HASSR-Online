import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";

import { recordAuditLog } from "@/lib/audit-log";
import { expireSignOutCookies } from "@/lib/auth-cookies";
import { isImpersonating, requireAuth } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { PASSWORD_MAX, newPasswordProblem } from "@/lib/platform-profile";
import { createRateLimiter } from "@/lib/rate-limit";
import { bumpSessionVersion } from "@/lib/session-version";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Перебор текущего пароля из угнанной сессии: 5 попыток за 15 минут. */
const limiter = createRateLimiter({ tokensPerInterval: 5, intervalMs: 15 * 60_000 });

const Body = z.object({
  currentPassword: z.string().max(PASSWORD_MAX),
  newPassword: z.string().max(PASSWORD_MAX + 1),
  repeatPassword: z.string().max(PASSWORD_MAX + 1),
});

/** GET — есть ли у человека пароль (нет — вошёл по Telegram, ссылке или QR): тогда текущий не спрашиваем. */
export async function GET() {
  const session = await requireAuth();
  const user = await db.user.findUnique({ where: { id: session.user.id }, select: { passwordHash: true } });
  return NextResponse.json({ hasPassword: Boolean(user?.passwordHash) });
}

/**
 * POST — новый пароль из «Безопасность» (/settings/security), любому
 * пользователю: руководителю и сотруднику. Текущий пароль показать нельзя —
 * хранится только его bcrypt-хеш; для смены его нужно ввести (открытая чужая
 * вкладка не должна уводить аккаунт), а у кого пароля ещё нет — задаёт новый.
 * После смены все сессии (и эта) завершаются — вход заново с новым паролем.
 *
 * ROOT, вошедший в чужую организацию, здесь пароль не меняет: в сессии он
 * сам, а не клиент, — свой пароль он меняет в /root/me.
 */
export async function POST(request: Request) {
  const session = await requireAuth();
  if (isImpersonating(session)) return NextResponse.json({ error: "impersonating" }, { status: 403 });
  const userId = session.user.id;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const { currentPassword, newPassword, repeatPassword } = parsed.data;

  const user = await db.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  if (!user) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const hasPassword = Boolean(user.passwordHash);

  const problem = newPasswordProblem(currentPassword, newPassword, repeatPassword);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  if (hasPassword) {
    if (!currentPassword) return NextResponse.json({ error: "wrongCurrent" }, { status: 400 });
    if (!limiter.consume(userId)) return NextResponse.json({ error: "tooMany" }, { status: 429 });
    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      return NextResponse.json({ error: "wrongCurrent" }, { status: 400 });
    }
    limiter.refund(userId);
  }

  await db.user.update({ where: { id: userId }, data: { passwordHash: await bcrypt.hash(newPassword, 12) } });
  await bumpSessionVersion(userId);
  await recordAuditLog({
    organizationId: session.user.organizationId,
    session,
    request,
    action: hasPassword ? "security.password-change" : "security.password-set",
    entity: "User",
    entityId: userId,
  });
  const response = NextResponse.json({ ok: true, redirect: "/login" });
  expireSignOutCookies(response.cookies);
  return response;
}
