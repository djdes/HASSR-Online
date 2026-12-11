import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

import { NextResponse } from "next/server";

import { AgentHttpError, assertRutubeLease, withAgent } from "@/lib/weekly-video/agent.server";
import { parseRange } from "@/lib/weekly-video/range";
import { privateMediaPath } from "@/lib/smm/media-storage.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/weekly-video/agent/video?id&lease — MP4 для загрузки на Rutube (Range поддерживается). */
export const GET = withAgent(async (request) => {
  const q = new URL(request.url).searchParams;
  const id = q.get("id") ?? "";
  await assertRutubeLease(id, q.get("lease") ?? "");

  let path: string;
  try {
    path = privateMediaPath(`weekly-video/${id}.mp4`);
  } catch {
    throw new AgentHttpError(404, "Файла нет");
  }
  const info = await stat(path).catch(() => null);
  if (!info?.isFile() || info.size === 0) throw new AgentHttpError(404, "Файла нет");

  const headers: Record<string, string> = { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Cache-Control": "no-store" };
  const range = parseRange(request.headers.get("range"), info.size);
  if (range === "invalid") return new NextResponse(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${info.size}` } });
  const { start, end } = range ?? { start: 0, end: info.size - 1 };
  const body = Readable.toWeb(createReadStream(path, { start, end })) as unknown as ReadableStream<Uint8Array>;
  return new NextResponse(body, {
    status: range ? 206 : 200,
    headers: { ...headers, "Content-Length": String(end - start + 1), ...(range ? { "Content-Range": `bytes ${start}-${end}/${info.size}` } : {}) },
  });
});
