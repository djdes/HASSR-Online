import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { calendarRange } from "@/lib/smm/campaign";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.object({ start: z.string(), end: z.string(), page: z.coerce.number().int().min(1).max(10000).default(1), search: z.string().max(200).default(""), status: z.string().max(30).default(""), channel: z.string().max(100).default(""), rubric: z.string().max(100).default(""), campaign: z.string().max(100).default("") });
export async function GET(request: Request) {
  await requireRoot();
  try {
    const input = schema.parse(Object.fromEntries(new URL(request.url).searchParams));
    const range = calendarRange(input.start, input.end);
    const where: Prisma.MaxChannelPostWhereInput = { AND: [
      { OR: [{ scheduledAt: range }, { scheduledAt: null, sentAt: range }, { scheduledAt: null, sentAt: null, createdAt: range }] },
      ...(input.search ? [{ text: { contains: input.search, mode: "insensitive" as const } }] : []),
      ...(input.status ? [{ status: input.status }] : []), ...(input.channel ? [{ channelId: input.channel }] : []),
      ...(input.rubric ? [{ rubric: input.rubric }] : []), ...(input.campaign ? [{ campaignId: input.campaign }] : []),
    ] };
    const [posts, total] = await Promise.all([db.maxChannelPost.findMany({ where, orderBy: [{ scheduledAt: "asc" }, { id: "asc" }], skip: (input.page - 1) * 50, take: 50, include: { channel: { select: { title: true, platform: true } } } }), db.maxChannelPost.count({ where })]);
    return NextResponse.json({ posts, total, page: input.page, pageSize: 50 });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Ошибка календаря" }, { status: 400 }); }
}
