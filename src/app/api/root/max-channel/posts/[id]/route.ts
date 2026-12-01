import { contentFingerprint } from "@/lib/smm/publish-policy";
import { validateChannelTargets } from "@/lib/smm/external-publish.server";
import { NextResponse } from "next/server";

import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { maxPostDraftSchema } from "@/lib/max/channel-post";
import { MaxChannelError, deletePublishedPost, editPublishedPost } from "@/lib/max/channel.server";
import { maxChannelFailure } from "@/lib/max/channel-api.server";
import { postFields } from "@/lib/smm/post-fields.server";
import { assertQualityGate, qualityFor } from "@/lib/smm/service.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PATCH — правка поста. Черновик/запланированный/с ошибкой меняется в
 * базе (с `scheduledAt` — переносится, без него — становится черновиком);
 * опубликованный правится прямо в канале.
 */
export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await requireRoot();
  const { id } = await ctx.params;
  try {
    const post = await db.maxChannelPost.findUnique({ where: { id } });
    if (!post) throw new MaxChannelError("Пост не найден.", 404);
    if (post.status === "sending") throw new MaxChannelError("Пост сейчас отправляется — подождите минуту.", 409);
    if (post.status === "deleted") throw new MaxChannelError("Пост удалён из канала — создайте новый.", 409);
    const raw = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!raw) throw new MaxChannelError("Не удалось прочитать запрос.");
    const draft = maxPostDraftSchema.parse({ ...raw, channelId: post.channelId });
    const scheduledFor = draft.scheduledAt ? new Date(draft.scheduledAt) : null;
    const report = await qualityFor({
      ...draft,
      channelIds: [post.channelId],
      excludeIds: [id],
      groupingId:post.groupingId,
      scheduledAt: post.status === "sent" ? null : scheduledFor,
    });
    // Вышедший и запланированный пост правим только через шлюз качества (B02).
    if (post.status === "sent" && (draft.needsApproval || post.approval === "pending")) throw new MaxChannelError("Сначала согласуйте новую версию как отдельный черновик.");
    if ((post.status === "sent" || scheduledFor) && !draft.needsApproval) assertQualityGate(report, draft.force);
    const fields = postFields(draft, report, post.shortCode);
    if(post.deliveryUncertain)throw new MaxChannelError("Сначала проверьте неопределённый результат в площадке; для нового материала создайте отдельный черновик.");
    const changed=contentFingerprint(fields)!==contentFingerprint(post);
    if(post.status==="sent" && (JSON.stringify(post.media??[])!==JSON.stringify(draft.media??[]) || JSON.stringify(post.poll??null)!==JSON.stringify(draft.poll??null)))throw new MaxChannelError("Замена медиа или опроса — отдельным постом.");
    if(scheduledFor||post.status==="sent")await validateChannelTargets(draft,[post.channelId]);
    if (post.status === "sent" && post.approval === "approved" && contentFingerprint(fields) !== post.approvalHash) throw new MaxChannelError("Новая версия согласованного поста требует отдельного черновика и согласования.");
    const historyChanged = post.text !== fields.text || post.buttonText !== fields.buttonText || post.buttonUrl !== fields.buttonUrl;
    const history = { postId: id, text: post.text, buttonText: post.buttonText, buttonUrl: post.buttonUrl, editedById: session.user.id };
    const updatedAt = new Date(Math.max(Date.now(), post.updatedAt.getTime() + 1));
    if (post.status === "sent") {
      // Save only the revision checked above; rollback must not overwrite a later edit.
      const previous = await db.$transaction(async (tx) => {
        const saved = await tx.maxChannelPost.updateMany({
          where: { id, status: post.status, updatedAt: post.updatedAt },
          data: { ...fields, updatedAt, forcedById: draft.force ? session.user.id : null, overrideHash: draft.force ? contentFingerprint(fields) : null },
        });
        if (saved.count !== 1) throw new MaxChannelError("Пост уже изменился — обновите страницу и повторите правку.", 409);
        if (historyChanged) await tx.maxChannelPostVersion.create({ data: history });
        return tx.maxChannelPost.findUniqueOrThrow({ where: { id } });
      });
      try {
        await editPublishedPost(id, { text: post.text, images: post.images });
      } catch (error) {
        await db.maxChannelPost.updateMany({
          where: { id, status: "sent", updatedAt: previous.updatedAt },
          data: { text: post.text, images: post.images, buttonText: post.buttonText, buttonUrl: post.buttonUrl, campaign: post.campaign, media:post.media ?? undefined, poll:post.poll ?? undefined, rubric:post.rubric,silent:post.silent,pin:post.pin,protect:post.protect,disablePreview:post.disablePreview,qualityScore:post.qualityScore,qualityVerdict:post.qualityVerdict,forcedById:post.forcedById,overrideHash:post.overrideHash },
        });
        throw error;
      }
      return NextResponse.json({ id: previous.id, edited: true, quality: report });
    }
    const scheduledAt = scheduledFor;
    if (scheduledAt && scheduledAt.getTime() < Date.now() - 60_000) throw new MaxChannelError("Время публикации уже прошло.");
    const review = draft.needsApproval;
    await db.$transaction(async (tx) => {
      const saved = await tx.maxChannelPost.updateMany({
        where: { id, status: post.status, updatedAt: post.updatedAt },
        data: {
          ...fields,
          updatedAt,
          ...(changed ? {deliveryContainerId:null,deliveryChildren:[],deliveryPolls:0} : {}),
          status: review || post.approval !== "none" ? "review" : scheduledAt ? "scheduled" : "draft",
          approval: review || post.approval !== "none" ? "pending" : "none",
          approvalHash: null, approvedById: null,
          overrideHash: draft.force ? contentFingerprint(fields) : null,
          scheduledAt,
          error: null,
          forcedById: draft.force ? session.user.id : null,
        },
      });
      if (saved.count !== 1) throw new MaxChannelError("Пост уже изменился или отправляется — обновите страницу.", 409);
      if (historyChanged) await tx.maxChannelPostVersion.create({ data: history });
    });
    return NextResponse.json({ id, quality: report });
  } catch (error) {
    return maxChannelFailure(error);
  }
}

/** DELETE — опубликованный удаляется из канала, остальные — из списка. */
export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  await requireRoot();
  const { id } = await ctx.params;
  try {
    const post = await db.maxChannelPost.findUnique({ where: { id } });
    if (!post) throw new MaxChannelError("Пост не найден.", 404);
    if (post.status === "sending") throw new MaxChannelError("Пост сейчас отправляется — подождите минуту.", 409);
    if (post.status === "sent") {
      await deletePublishedPost(id);
      return NextResponse.json({ removedFromChannel: true });
    }
    const removed = await db.maxChannelPost.deleteMany({ where: { id, status: post.status, updatedAt: post.updatedAt } });
    if (removed.count !== 1) throw new MaxChannelError("Пост уже изменился или отправляется — обновите страницу.", 409);
    return NextResponse.json({ removedFromChannel: false });
  } catch (error) {
    return maxChannelFailure(error);
  }
}
