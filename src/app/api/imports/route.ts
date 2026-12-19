import { after, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { guardSupply } from "@/lib/supply/guard.server";
import { canManageWorkspace } from "@/lib/role-access";
import { isPointScoped } from "@/lib/point-scope";
import { configuration, currentJob, launch, scheduleKey } from "@/lib/imports/jobs.server";
import { feeds, importHistory, undoImport } from "@/lib/imports/history.server";
import { filters, schedule, supplyChannels } from "@/lib/imports/options";

export const maxDuration = 300;
const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("schedule"), minutes: schedule }),
  z.object({ action: z.literal("preview"), filter: filters }),
  z.object({ action: z.literal("save"), id: z.string().uuid(), feed: z.enum(supplyChannels) }),
  z.object({ action: z.literal("undo"), id: z.string().max(100), feed: z.enum(feeds) }),
]);
const error = (status: number) => NextResponse.json({ ok: false }, { status });
async function context(request: Request) {
  const provider = new URL(request.url).searchParams.get("provider") === "poster" ? "poster" : "iiko";
  const { session, organizationId, denied } = await guardSupply();
  if (denied || isPointScoped(session.user) || !canManageWorkspace(session.user)) return null;
  const connection = await db.supplyConnection.findUnique({
    where: { organizationId_provider: { organizationId, provider } },
  });
  return { connection, organizationId, userId: session.user.id };
}
export async function GET(request: Request) {
  const ctx = await context(request);
  if (!ctx) return error(403);
  const { connection: c, organizationId } = ctx;
  const [history, config, job] = await Promise.all([
    importHistory(db, organizationId),
    c ? configuration(c) : null,
    c ? currentJob(c) : null,
  ]);
  return NextResponse.json(
    { ...history, minutes: config?.minutes, job: job?.userId === ctx.userId ? job : null },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
export async function POST(request: Request) {
  const ctx = await context(request);
  if (!ctx) return error(403);
  const { connection: c, organizationId, userId } = ctx;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error(400);
  const data = parsed.data;
  if (data.action === "undo") {
    const ok = await db
      .$transaction((tx) => undoImport(tx, organizationId, userId, data.feed, data.id), {
        isolationLevel: "Serializable",
        timeout: 30000,
      })
      .catch(() => false);
    return ok ? NextResponse.json({ ok }) : error(409);
  }
  if (!c) return error(404);
  if (data.action === "schedule") {
    if (c.provider !== "iiko") return error(400);
    const key = scheduleKey(c);
    const config = await configuration(c);
    const value = JSON.stringify({ ...config, minutes: data.minutes });
    await db.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    return NextResponse.json({ ok: true });
  }
  const run =
    data.action === "save"
      ? await launch(c, userId, data.feed, undefined, data.id)
      : await launch(c, userId, data.filter.feed, data.filter);
  if (!run) return error(409);
  after(async () => {
    await run();
  });
  return NextResponse.json({ ok: true }, { status: 202 });
}
