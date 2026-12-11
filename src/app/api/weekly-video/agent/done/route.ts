import { NextResponse } from "next/server";

import { finishRender, withAgent } from "@/lib/weekly-video/agent.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/weekly-video/agent/done — сверка размера и sha256, статус review. */
export const POST = withAgent(async (request) => {
  const b = (await request.json().catch(() => ({}))) as { id?: string; lease?: string; sha256?: string; size?: number; durationSec?: number; voiced?: boolean };
  await finishRender({
    id: String(b.id ?? ""),
    lease: String(b.lease ?? ""),
    sha256: String(b.sha256 ?? ""),
    size: typeof b.size === "number" ? b.size : undefined,
    durationSec: Number(b.durationSec),
    voiced: b.voiced === true,
  });
  return NextResponse.json({ ok: true });
});
