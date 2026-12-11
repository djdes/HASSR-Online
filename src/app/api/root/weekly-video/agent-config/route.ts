import { NextResponse } from "next/server";

import { requireRoot } from "@/lib/auth-helpers";
import { issueAgentToken } from "@/lib/weekly-video/agent.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST — выдаёт НОВЫЙ токен агента (прежний перестаёт работать) и отдаёт
 * agent.json для scripts/weekly-video/install-agent.ps1 (он раскрывает %LOCALAPPDATA% в workDir).
 */
export async function POST() {
  const session = await requireRoot();
  let token: string;
  try {
    token = await issueAgentToken(session.user.id);
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message || "Не получилось" }, { status: 503 });
  }
  const config = {
    siteUrl: "https://wesetup.ru",
    token,
    pollSeconds: 20,
    envFile: "D:/www/Wesetup.ru/.env",
    workDir: "%LOCALAPPDATA%/WeSetup/VideoAgent",
  };
  return new NextResponse(`${JSON.stringify(config, null, 2)}\n`, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="agent.json"',
      "Cache-Control": "no-store",
    },
  });
}
