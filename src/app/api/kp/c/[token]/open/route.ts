import { NextResponse } from "next/server";

import { authOptions } from "@/lib/auth";
import { hasPlatformPanel } from "@/lib/platform-access";
import { platformViewerForSession } from "@/lib/platform-access.server";
import { registerProposalOpen } from "@/lib/proposal/link.server";
import { getServerSession } from "@/lib/server-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * POST — маячок веб-версии КП: страница `/kp/c/<токен>` открылась в
 * браузере. Ссылка испорчена или удалена — 404; сотрудник панели (владелец
 * или человек с разделами платформы) — не считается; иначе — открытие
 * клиента (`openCount + 1`, первое и последнее открытие).
 */
export async function POST(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const session = await getServerSession(authOptions).catch(() => null);
  let staff = false;
  if (session?.user?.id) {
    staff = session.user.isRoot === true || hasPlatformPanel(await platformViewerForSession(session));
  }
  const outcome = await registerProposalOpen(token, { staff });
  if (outcome === "invalid") return NextResponse.json({ error: "Ссылка недействительна" }, { status: 404, headers: NO_STORE });
  return NextResponse.json({ counted: outcome === "counted" || outcome === "first" }, { headers: NO_STORE });
}
