import { NextResponse } from "next/server";

import { claimRutube, reportRutube, withAgent } from "@/lib/weekly-video/agent.server";
import type { PlatformState } from "@/lib/weekly-video/state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/weekly-video/agent/rutube — { op: "claim" } | { op: "report", id, lease, state, loggedIn }. */
export const POST = withAgent(async (request) => {
  const b = (await request.json().catch(() => ({}))) as { op?: string; id?: string; lease?: string; state?: PlatformState; loggedIn?: boolean };
  if (b.op === "claim") return NextResponse.json({ job: await claimRutube() });
  if (b.op === "report") {
    await reportRutube({ id: String(b.id ?? ""), lease: String(b.lease ?? ""), state: b.state as PlatformState, loggedIn: b.loggedIn === true });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "op" }, { status: 400 });
});
