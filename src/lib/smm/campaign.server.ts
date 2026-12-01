import { privateMediaPath, privateMediaDir } from "@/lib/smm/media-storage.server";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { readTextJob, startTextJob, startImageJob, readImageJob, downloadImage } from "@/lib/codex-gateway";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BRAND, newShortCode, saveTemplateImage } from "./service.server";
import { advanceCampaignSlot, campaignSlots, moscowBoundary, type CampaignInput, type CampaignSlot } from "./campaign";

export async function createCampaign(input: CampaignInput, createdById: string) {
  const slots = campaignSlots(input);
  const channels = await db.maxChannel.count({ where: { id: { in: input.channelIds }, removed: false } });
  if (channels !== input.channelIds.length) throw new Error("Канал не найден — подключите его заново");
  return db.smmCampaign.create({ data: {
    name: input.name, brief: input.brief, audience: input.audience, objective: input.objective, action: input.action,
    startAt: moscowBoundary(input.start), endAt: moscowBoundary(input.end), channelIds: input.channelIds,
    imagePreference: input.imagePreference, slots: slots as unknown as Prisma.InputJsonValue, createdById,
  } });
}

/** One durable step. A transaction lock serializes tabs/workers; generation never sends. */
export async function advanceCampaign(id: string, retry = false) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`smm-campaign:${id}`}))`;
    const campaign = await tx.smmCampaign.findUnique({ where: { id } });
    if (!campaign) throw new Error("Кампания не найдена");
    const slots = campaign.slots as unknown as CampaignSlot[];
    if (retry) for (const slot of slots) if (slot.status === "failed") { slot.status = "pending"; delete slot.jobId; delete slot.imageJobId; delete slot.imagePath; delete slot.error; }
    const slot = slots.find(s => s.status !== "done" && s.status !== "failed");
    if (slot) {
      await advanceCampaignSlot(slot, {
        start: async () => {
          const previous = await tx.maxChannelPost.findMany({ where: { campaignId: campaign.id }, select: { text: true }, take: 40 });
          return startTextJob(JSON.stringify({ campaign: campaign.name, brief: campaign.brief,
            audience: campaign.audience, objective: campaign.objective, action: campaign.action, date: slot.at,
            previous: [...new Set(previous.map(p => p.text))].map(text => text.slice(0, 350)).slice(-20),
          }), `Ты редактор WeSetup. Бренд: ${JSON.stringify(BRAND).slice(0, 9000)}. Создай согласованные черновики поста и письма на русском. Не выдумывай факты, цены и сроки. Верни только JSON: {text (10..4000),rubric,title,buttonText,buttonUrl,email:{subject,body}}. buttonUrl — только достоверная https ссылка WeSetup либо пустая строка. Используй разные ракурсы кампании для каждой даты. Без отправки.`);
        },
        read: async jobId => {
          const result=await readTextJob(jobId);
          if(result.status !== "succeeded" || campaign.imagePreference !== "ai")return result;
          if(!slot.imageJobId){slot.imageJobId=await startImageJob(`Фотография для поста WeSetup. Без текста и логотипов. ${campaign.brief.slice(0,2000)}. ${result.text?.slice(0,2000)}`,{width:1280,height:960});return {status:"running",text:null,error:null};}
          const image=await readImageJob(slot.imageJobId);
          if(image.status === "queued" || image.status === "running")return {status:"running",text:null,error:null};
          if(image.status !== "succeeded")throw new Error(image.error ?? "Ошибка генерации изображения");
          if(!slot.imagePath){const path=`max-channel/campaign-${campaign.id}-${slots.indexOf(slot)}.png`;await mkdir(join(privateMediaDir(),"max-channel"),{recursive:true});await writeFile(privateMediaPath(path),await downloadImage(slot.imageJobId));slot.imagePath=await saveTemplateImage({template:"photo-band",photoPath:path,data:{title:campaign.name.slice(0,100)}});}
          return result;
        },
        save: async draft => {
            const images = slot.imagePath ? [slot.imagePath] : campaign.imagePreference === "template" ? [await saveTemplateImage({ template: "card", data: { title: draft.title, rubric: draft.rubric } })] : [];
            const posts = [];
            for (const channelId of campaign.channelIds) posts.push(await tx.maxChannelPost.create({ data: {
              channelId, text: draft.text, images, rubric: draft.rubric, campaign: campaign.name,
              groupingId: `${campaign.id}:${slot.at}`, campaignId:campaign.id, buttonText: draft.buttonText || null, buttonUrl: draft.buttonUrl || null,
              shortCode: draft.buttonUrl ? newShortCode() : null, status: "draft", source: "campaign",
              scheduledAt: new Date(slot.at), createdById: campaign.createdById,
            } }));
            return posts.map(p => p.id);
        },
      });
    }
    const status = slots.every(s => s.status === "done") ? "ready" : slots.every(s => ["done", "failed"].includes(s.status)) ? "failed" : "generating";
    return tx.smmCampaign.update({ where: { id }, data: { slots: slots as unknown as Prisma.InputJsonValue, status, error: slots.find(s => s.error)?.error ?? null } });
  }, { timeout: 90_000, maxWait: 5_000 });
}
