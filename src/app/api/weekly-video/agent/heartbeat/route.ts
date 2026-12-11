import { NextResponse } from "next/server";

import { heartbeat, withAgent } from "@/lib/weekly-video/agent.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withAgent(async (request) => {
  const body = (await request.json().catch(() => ({}))) as { id?: string; lease?: string; progress?: number; message?: string };
  await heartbeat(String(body.id ?? ""), String(body.lease ?? ""), Number(body.progress), String(body.message ?? ""));
  return NextResponse.json({ ok: true });
});
