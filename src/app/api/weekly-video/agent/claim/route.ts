import { NextResponse } from "next/server";

import { claimRender, withAgent } from "@/lib/weekly-video/agent.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/weekly-video/agent/claim — агент берёт выпуск в статусе render (bearer-токен агента). */
export const POST = withAgent(async () => NextResponse.json({ job: await claimRender() }));
