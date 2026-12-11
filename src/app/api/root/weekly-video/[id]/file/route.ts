import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

import { NextResponse } from "next/server";

import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { privateMediaPath } from "@/lib/smm/media-storage.server";
import { parseRange } from "@/lib/weekly-video/range";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KINDS = {
  video: { ext: "mp4", type: "video/mp4" },
  cover: { ext: "jpg", type: "image/jpeg" },
} as const;

/** GET /api/root/weekly-video/<id>/file?kind=video|cover — MP4/JPG с поддержкой Range (перемотка в плеере). Только root. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  await requireRoot();
  const { id } = await ctx.params;
  const kind = new URL(request.url).searchParams.get("kind") ?? "video";
  if (kind !== "video" && kind !== "cover") return NextResponse.json({ error: "Неизвестный файл" }, { status: 400 });
  const spec = KINDS[kind];

  const row = await db.weeklyVideo.findUnique({ where: { id }, select: { videoPath: true, coverPath: true } });
  if (!row || !(kind === "video" ? row.videoPath : row.coverPath)) return NextResponse.json({ error: "Файла нет" }, { status: 404 });

  let path: string;
  try {
    path = privateMediaPath(`weekly-video/${id}.${spec.ext}`);
  } catch {
    return NextResponse.json({ error: "Файла нет" }, { status: 404 });
  }
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) return NextResponse.json({ error: "Файла нет" }, { status: 404 });

  const headers: Record<string, string> = {
    "Content-Type": spec.type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
  };
  if (info.size === 0) return new NextResponse(null, { status: 200, headers: { ...headers, "Content-Length": "0" } });
  const range = parseRange(request.headers.get("range"), info.size);
  if (range === "invalid") return new NextResponse(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${info.size}` } });

  const { start, end } = range ?? { start: 0, end: info.size - 1 };
  const body = Readable.toWeb(createReadStream(path, { start, end })) as unknown as ReadableStream<Uint8Array>;
  return new NextResponse(body, {
    status: range ? 206 : 200,
    headers: {
      ...headers,
      "Content-Length": String(end - start + 1),
      ...(range ? { "Content-Range": `bytes ${start}-${end}/${info.size}` } : {}),
    },
  });
}
