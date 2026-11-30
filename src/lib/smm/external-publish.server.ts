import { mediaFilePath, privateMediaPath, privateMediaDir } from "@/lib/smm/media-storage.server";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { loadImage, createCanvas } from "@napi-rs/canvas";
import { db } from "@/lib/db";
import { uploadContentType } from "@/lib/uploads-path";
import { mediaPublicUrl } from "./media-access.server";
import { decryptPlatformConfig, type PlatformDraft } from "./platform-config.server";
import { publishVkPost, uploadVkVideo, assertVkVideosReady, validateVkDraft } from "./platform-vk.server";
import { createInstagramContainer, publishInstagramContainer, validateInstagramDraft } from "./platform-instagram.server";
import { platformCaption } from "./platform-content";
import { mediaItemSchema } from "./media";
import { z } from "zod";
import { planTelegramPost } from "@/lib/max/telegram-post";
import { TargetValidationError } from "./publish-policy";
type ExternalPost={text:string;images:string[];media?:unknown;poll?:unknown;buttonText?:string|null;buttonUrl?:string|null;campaign?:string|null;shortCode?:string|null;silent?:boolean;pin?:boolean;disablePreview?:boolean;protect?:boolean;channel:{configEncrypted:string|null}};
export async function buildExternalDraft(post:ExternalPost){
  if (!post.channel.configEncrypted) throw new TargetValidationError("Площадка не подключена");
  const config = decryptPlatformConfig(post.channel.configEncrypted);
  const media=z.array(mediaItemSchema).max(10).parse(post.media??[]);
  if(media.some(m=>m.kind==="audio"))throw new TargetValidationError("Аудио поддерживается в Telegram/MAX");
  const images = await Promise.all([...post.images,...media.filter(m=>m.kind==="image").map(m=>m.path)].map(async path => {
    let bytes = new Uint8Array(await readFile(mediaFilePath(path)));
    const image = await loadImage(bytes);
    let publicPath=path;
    if (config.platform === "instagram" && uploadContentType(path) !== "image/jpeg") {
      const canvas=createCanvas(image.width,image.height),ctx=canvas.getContext("2d");
      ctx.fillStyle="#ffffff";ctx.fillRect(0,0,image.width,image.height);ctx.drawImage(image,0,0);
      bytes=new Uint8Array(await canvas.encode("jpeg"));
      publicPath=`smm-media/${createHash("sha256").update(bytes).digest("hex")}.jpg`;
      await mkdir(join(privateMediaDir(),"smm-media"),{recursive:true});await writeFile(privateMediaPath(publicPath),bytes);
    }
    return {bytes,mimeType:uploadContentType(publicPath),width:image.width,height:image.height,publicUrl:mediaPublicUrl(publicPath)};
  }));
  const videos=await Promise.all(media.filter(m=>m.kind==="video").map(async m=>({bytes:new Uint8Array(await readFile(mediaFilePath(m.path))),mimeType:"video/mp4",publicUrl:mediaPublicUrl(m.path)})));
  const text=platformCaption(post,config.platform);
  const draft: PlatformDraft = {...post,text,images,videos,buttonUrl:null,buttonText:null};
  if(config.platform==="vk")validateVkDraft(draft);else validateInstagramDraft(draft);
  return {config,draft};
}
export async function publishExternal(post:ExternalPost & {id:string;deliveryContainerId:string|null;deliveryUncertain:boolean;deliveryChildren:string[]}) {
  if (post.deliveryUncertain) throw new Error("Проверьте результат предыдущей отправки в площадке перед повтором");
  const {config,draft}=await buildExternalDraft(post);
  if (config.platform === "vk") {
    const attachments:string[]=post.deliveryContainerId?JSON.parse(post.deliveryContainerId):[];
    for(let i=attachments.length;i<(draft.videos?.length??0);i++){attachments.push(await uploadVkVideo(config,draft.videos![i]));await db.maxChannelPost.update({where:{id:post.id},data:{deliveryContainerId:JSON.stringify(attachments)}});}
    await assertVkVideosReady(config,attachments);
    return publishVkPost(config,draft,post.id,undefined,attachments);
  }
  let containerId = post.deliveryContainerId;
  if (!containerId) {
    containerId = await createInstagramContainer(config,draft,{existingChildren:post.deliveryChildren,onChildren:async ids=>{await db.maxChannelPost.update({where:{id:post.id},data:{deliveryChildren:ids}});}});
    await db.maxChannelPost.update({where:{id:post.id},data:{deliveryContainerId:containerId}});
  }
  const result = await publishInstagramContainer(config,containerId);
  return {...result,url:null};
}

export async function validateChannelTargets(draft:Omit<ExternalPost,"channel">,channelIds:string[]){
  const channels=await db.maxChannel.findMany({where:{id:{in:channelIds}}});
  const media=z.array(mediaItemSchema).max(10).parse(draft.media??[]);
  for(const channel of channels){
    if(channel.platform==="vk"||channel.platform==="instagram")await buildExternalDraft({...draft,shortCode:draft.buttonUrl?(draft.shortCode??"1234567890123456"):null,channel});
    else {
      if(media.length>1)throw new TargetValidationError("Для Telegram/MAX выберите одно медиа на пост");
      if(channel.platform==="max"&&(draft.poll||draft.protect))throw new TargetValidationError("MAX не поддерживает нативный опрос и запрет пересылки");
      if(channel.platform==="telegram"){
        if((draft.poll&&(media.length||draft.images.length))||(media.length&&draft.images.length))throw new TargetValidationError("Для Telegram выберите опрос, фотоальбом или одно медиа");
        const plan=planTelegramPost({...draft,buttonUrl:draft.buttonUrl??null,buttonText:draft.buttonText??null,campaign:draft.campaign??null});
        if(media.length&&plan.html.length>1024)throw new TargetValidationError("Подпись Telegram к медиа — до 1024 символов HTML");
      }
    }
  }
}
