import { NextResponse } from "next/server";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { validateChannelTargets } from "@/lib/smm/external-publish.server";
import { qualityFor } from "@/lib/smm/service.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/root/max-channel/campaigns/<id>/schedule — «Запланировать все»:
 * черновики плана с будущим временем встают в расписание. Пост с
 * блокирующими замечаниями качества или с прошедшим временем остаётся
 * черновиком — его правят вручную.
 */
export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  await requireRoot();
  const { id } = await context.params;
  const drafts = await db.maxChannelPost.findMany({ where: { campaignId: id, status: "draft" }, orderBy: { scheduledAt: "asc" } });
  let scheduled = 0;
  const skipped: { id: string; reason: string }[] = [];
  for (const post of drafts) {
    if (!post.scheduledAt) { skipped.push({ id: post.id, reason: "Не задано время — поставьте его в редакторе" }); continue; }
    if (post.scheduledAt.getTime() <= Date.now() + 60_000) { skipped.push({ id: post.id, reason: "Время уже прошло" }); continue; }
    try {
      const report = await qualityFor({ ...post, channelIds: [post.channelId], excludeIds: [post.id] });
      if (report.verdict === "block") { skipped.push({ id: post.id, reason: "Блокирующие замечания качества" }); continue; }
      await validateChannelTargets(post, [post.channelId]);
      const saved = await db.maxChannelPost.updateMany({
        where: { id: post.id, status: "draft", updatedAt: post.updatedAt },
        data: { status: "scheduled", qualityScore: report.score, qualityVerdict: report.verdict, error: null },
      });
      if (saved.count === 1) scheduled++;
      else skipped.push({ id: post.id, reason: "Пост изменился" });
    } catch (error) {
      skipped.push({ id: post.id, reason: error instanceof Error ? error.message : "Ошибка" });
    }
  }
  return NextResponse.json({ scheduled, skipped });
}
