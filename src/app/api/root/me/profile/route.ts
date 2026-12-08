import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { cleanProfileName } from "@/lib/platform-profile";
import { TeamError, setPlatformNotify } from "@/lib/platform-team.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  name: z.string().max(400).optional(),
  /** Свои служебные уведомления (почта и Telegram). */
  notify: z.boolean().optional(),
});

/** PATCH { name?, notify? } — своё имя и свои служебные уведомления. */
export async function PATCH(request: Request) {
  const session = await requireRoot();
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const { name, notify } = parsed.data;

  if (name !== undefined) {
    const clean = cleanProfileName(name);
    if (!clean) return NextResponse.json({ error: "name" }, { status: 400 });
    await db.user.update({ where: { id: session.user.id }, data: { name: clean } });
  }
  if (notify !== undefined) {
    try {
      await setPlatformNotify(session, session.user.id, notify);
    } catch (error) {
      if (error instanceof TeamError) return NextResponse.json({ error: "notify", message: error.message }, { status: error.status });
      throw error;
    }
  }
  return NextResponse.json({ ok: true });
}
