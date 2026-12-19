import { NextResponse } from "next/server";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { resolveMiniRole } from "@/lib/mini-role";
import { getServerSession } from "@/lib/server-session";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  }

  const profile = await db.user.findUnique({
    where: { id: session.user.id },
    select: { phone: true, telegramChatId: true },
  });
  // Режим — только по «Роли» сессии (2026-12-18), не по «Правам доступа».
  const resolved = resolveMiniRole(session.user);

  return NextResponse.json({
    user: {
      id: session.user.id,
      name: session.user.name,
      isRoot: session.user.isRoot,
    },
    mode: resolved.mode,
    roleKind: resolved.kind,
    roleGroup: resolved.group,
    homeHref: resolved.homeHref,
    phone: profile?.phone ?? null,
    telegramLinked: Boolean(profile?.telegramChatId),
  });
}
