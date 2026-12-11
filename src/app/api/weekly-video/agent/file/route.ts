import { NextResponse } from "next/server";

import { AgentHttpError, receiveChunk, withAgent } from "@/lib/weekly-video/agent.server";
import { MAX_CHUNK_BYTES } from "@/lib/weekly-video/chunks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** PUT /api/weekly-video/agent/file?id&lease&kind=video|cover&offset&total — часть файла ≤ 4 МБ. */
export const PUT = withAgent(async (request) => {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_CHUNK_BYTES) throw new AgentHttpError(413, "Часть больше 4 МБ");
  const q = new URL(request.url).searchParams;
  const body = Buffer.from(await request.arrayBuffer());
  if (body.length > MAX_CHUNK_BYTES) throw new AgentHttpError(413, "Часть больше 4 МБ");
  const result = await receiveChunk({
    id: q.get("id") ?? "",
    lease: q.get("lease") ?? "",
    kind: q.get("kind") ?? "",
    offset: Number(q.get("offset")),
    total: Number(q.get("total")),
    body,
  });
  return NextResponse.json(result);
});
