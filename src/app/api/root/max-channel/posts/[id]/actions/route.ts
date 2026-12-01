import { recurrenceDates } from "@/lib/smm/recurrence";
import { validateChannelTargets } from "@/lib/smm/external-publish.server";
import { Prisma } from "@prisma/client";
import { contentFingerprint } from "@/lib/smm/publish-policy";
import { NextResponse } from "next/server";
import { z } from "zod";

import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { maxChannelFailure } from "@/lib/max/channel-api.server";
import { MaxChannelError } from "@/lib/max/channel.server";
import { assertQualityGate, newShortCode, qualityFor } from "@/lib/smm/service.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.discriminatedUnion("action", [
  /** A24: утвердить или вернуть на доработку. */
  z.object({ action: z.literal("approve"), force: z.boolean().optional() }),
  z.object({ action: z.literal("reject"), comment: z.string().trim().max(500).optional() }),
  /** A15/A19: копия поста; repeatWeeks > 0 — повтор каждую неделю N раз. */
  z.object({ action: z.literal("duplicate"), repeatWeeks: z.number().int().min(0).max(12).default(0), everyDays: z.number().int().min(1).max(366).optional(), count: z.number().int().min(1).max(40).default(1), until: z.iso.datetime({offset:true}).optional(), requestKey: z.string().uuid() }),
  /** A25: вернуть версию текста из истории (для неопубликованных). */
  z.object({ action: z.literal("restore"), versionId: z.string().min(1) }),
]);

/** POST /api/root/max-channel/posts/<id>/actions — согласование, копии, откат версии. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await requireRoot();
  const { id } = await ctx.params;
  try {
    const body = bodySchema.parse(await request.json().catch(() => ({})));
    const post = await db.maxChannelPost.findUnique({ where: { id } });
    if (!post) throw new MaxChannelError("Пост не найден.", 404);

    if (body.action === "approve" || body.action === "reject") {
      if (post.status !== "review") throw new MaxChannelError("Пост не ждёт согласования.", 409);
      if (body.action === "reject") {
        const rejected = await db.maxChannelPost.updateMany({
          where: { id, status: post.status, updatedAt: post.updatedAt },
          data: { status: "draft", approval: "none", approvalHash:null,overrideHash:null,forcedById:null, error: body.comment ? `Вернули на доработку: ${body.comment}` : "Вернули на доработку" },
        });
        if (rejected.count !== 1) throw new MaxChannelError("Пост уже изменился — обновите страницу.", 409);
        return NextResponse.json({ ok: true });
      }
      const report = await qualityFor({ ...post, channelIds: [post.channelId], excludeIds: [id] });
      await validateChannelTargets(post,[post.channelId]);
      assertQualityGate(report, Boolean(body.force));
      const future = post.scheduledAt && post.scheduledAt.getTime() > Date.now();
      const approved = await db.maxChannelPost.updateMany({
        where: { id, status: post.status, updatedAt: post.updatedAt },
        data: {
          status: future ? "scheduled" : "draft",
          approval: "approved",
          approvedById: session.user.id,
          approvalHash: contentFingerprint(post),
          ...(body.force ? { forcedById: session.user.id, overrideHash: contentFingerprint(post) } : {}),
          qualityScore: report.score,
          qualityVerdict: report.verdict,
        },
      });
      if (approved.count !== 1) throw new MaxChannelError("Пост уже изменился — согласуйте текущую версию.", 409);
      return NextResponse.json({ ok: true, scheduled: Boolean(future) });
    }

    if (body.action === "duplicate") {
      if(body.repeatWeeks||body.everyDays)await validateChannelTargets(post,[post.channelId]);
      const base = post.scheduledAt ?? post.sentAt ?? new Date();
      const dates = body.everyDays ? recurrenceDates(base, body.everyDays, body.count, body.until ? new Date(body.until) : undefined) : body.repeatWeeks ? recurrenceDates(base, 7, body.repeatWeeks) : [null];
      const copies = dates.length;
      const ids: string[] = [];
      for (let i = 1; i <= copies; i += 1) {
        const scheduledAt = dates[i-1];
        const recurrenceKey = `${id}:${body.requestKey}:${i}`;
        const prior = await db.maxChannelPost.findUnique({ where: { recurrenceKey } });
        if (prior) { ids.push(prior.id); continue; }
        const future=scheduledAt&&scheduledAt.getTime()>Date.now();
        const report=await qualityFor({...post,scheduledAt:future?scheduledAt:null,channelIds:[post.channelId],excludeIds:[]}).catch(()=>null);
        const needsReview=post.approval!=="none" || (future&&(!report||report.verdict==="block"));
        const copy = await db.maxChannelPost.create({
          data: {
            channelId: post.channelId,
            recurrenceKey,
            media: post.media ?? Prisma.JsonNull, poll: post.poll ?? Prisma.JsonNull,
            approval: needsReview ? "pending" : "none",
            qualityScore:report?.score??null,qualityVerdict:report?.verdict??null,
            campaignId:post.campaignId,
            text: post.text,
            images: post.images,
            buttonText: post.buttonText,
            buttonUrl: post.buttonUrl,
            campaign: post.campaign,
            rubric: post.rubric,
            silent: post.silent,
            pin: post.pin,
            disablePreview: post.disablePreview,
            protect: post.protect,
            shortCode: post.buttonUrl ? newShortCode() : null,
            status: needsReview ? "review" : future ? "scheduled" : "draft",
            scheduledAt: scheduledAt && scheduledAt.getTime() > Date.now() ? scheduledAt : null,
            createdById: session.user.id,
          },
        }).catch(async (error: unknown) => {
          // A concurrent retry can win after the initial lookup. The unique
          // recurrence key is the authority for one logical copy operation.
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            const existing = await db.maxChannelPost.findUnique({ where: { recurrenceKey } });
            if (existing) return existing;
          }
          throw error;
        });
        ids.push(copy.id);
      }
      return NextResponse.json({ ids });
    }

    const version = await db.maxChannelPostVersion.findFirst({ where: { id: body.versionId, postId: id } });
    if (!version) throw new MaxChannelError("Версия не найдена.", 404);
    if (post.status === "sent" || post.status === "sending") {
      throw new MaxChannelError("У вышедшего поста откройте правку и вставьте текст версии — так он сразу поменяется в канале.", 409);
    }
    await db.$transaction(async (tx) => {
      const restored = await tx.maxChannelPost.updateMany({
        where: { id, status: post.status, updatedAt: post.updatedAt },
        data: { text: version.text, buttonText: version.buttonText, buttonUrl: version.buttonUrl, status: "draft", updatedAt: new Date(Math.max(Date.now(), post.updatedAt.getTime() + 1)), scheduledAt: null, approval: post.approval === "none" ? "none" : "pending", approvalHash: null, overrideHash: null, forcedById: null, qualityVerdict: null, qualityScore: null },
      });
      if (restored.count !== 1) throw new MaxChannelError("Пост уже изменился или отправляется — обновите страницу.", 409);
      await tx.maxChannelPostVersion.create({
        data: { postId: id, text: post.text, buttonText: post.buttonText, buttonUrl: post.buttonUrl, editedById: session.user.id },
      });
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return maxChannelFailure(error);
  }
}

/** GET — история версий текста (A25). */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  await requireRoot();
  const { id } = await ctx.params;
  const versions = await db.maxChannelPostVersion.findMany({
    where: { postId: id },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: { id: true, text: true, buttonText: true, buttonUrl: true, createdAt: true },
  });
  return NextResponse.json({ versions });
}
