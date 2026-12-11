import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";

import { requireSuperRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/platform-profile";
import { forgetSessionVersions } from "@/lib/session-version";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; userId: string }> };
const Body = z.strictObject({
  password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX),
  /** Попросить задать свой пароль при первом входе (`/set-password`). */
  mustChange: z.boolean().default(true),
});

/**
 * POST — ROOT задаёт сотруднику клиента новый пароль (владелец, 2026-12-10:
 * «любому пользователю … устанавливать новый пароль»). Текущий показать
 * нельзя никому: хранится только bcrypt-хеш. Сессии человека на всех
 * устройствах завершаются — входит он уже с новым паролем. С `mustChange`
 * при первом входе кабинет попросит задать свой. В журнал — факт смены,
 * не пароль.
 */
export async function POST(request: Request, { params }: Context) {
  const session = await requireSuperRoot();
  const { id, userId } = await params;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const user = await db.user.findFirst({
    where: { id: userId, organizationId: id, isRoot: false },
    select: { id: true, archivedAt: true, email: true },
  });
  if (!user) return NextResponse.json({ error: "notFound" }, { status: 404 });
  if (user.archivedAt) return NextResponse.json({ error: "archived" }, { status: 409 });

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId, organizationId: id, isRoot: false },
      data: { passwordHash, mustChangePassword: parsed.data.mustChange, sessionVersion: { increment: 1 } },
    });
    await tx.auditLog.create({
      data: {
        organizationId: id,
        userId: session.user.id,
        userName: session.user.name,
        action: "root.employee.password",
        entity: "user",
        entityId: userId,
        details: { email: user.email, mustChange: parsed.data.mustChange },
      },
    });
  });
  forgetSessionVersions([userId]);
  return NextResponse.json({ ok: true });
}
