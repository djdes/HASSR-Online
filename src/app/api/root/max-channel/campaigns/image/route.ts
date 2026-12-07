import { privateMediaPath, privateMediaDir } from "@/lib/smm/media-storage.server";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRoot } from "@/lib/auth-helpers";
import { startImageJob, readImageJob, downloadImage } from "@/lib/codex-gateway";
import { saveTemplateImage } from "@/lib/smm/service.server";
import { createHash } from "node:crypto";
export async function POST(request:Request){
  await requireRoot();
  const parsed=z.object({prompt:z.string().trim().min(10).max(4000),comment:z.string().trim().max(1000).optional()}).safeParse(await request.json());
  if(!parsed.success)return NextResponse.json({error:"Опишите изображение (10–4000 символов)"},{status:400});
  try{return NextResponse.json({job:await startImageJob(`Фотография для WeSetup, без надписей, без выдуманных сертификатов. ${parsed.data.prompt}${parsed.data.comment?`
Обязательно учти пожелание редактора: ${parsed.data.comment}`:""}`,{width:1280,height:960})});}
  catch{return NextResponse.json({error:"Не удалось запустить генерацию изображения через диспетчер"},{status:502});}
}
export async function GET(request:Request){
  await requireRoot();const query=new URL(request.url).searchParams;const job=query.get("job")??"";
  const template=z.enum(["photo-band","photo-frame","card","promo"]).catch("photo-band").parse(query.get("template")??"photo-band");
  const title=(query.get("title")??"").trim().slice(0,100)||"WeSetup";
  if(!/^[\w-]{4,80}$/.test(job))return NextResponse.json({error:"Нет задачи"},{status:400});
  try{const result=await readImageJob(job);if(result.status!=="succeeded")return NextResponse.json(result);
    const path=`max-channel/editor-${createHash("sha256").update(job).digest("hex").slice(0,40)}.png`;await mkdir(join(privateMediaDir(),"max-channel"),{recursive:true});await writeFile(privateMediaPath(path),await downloadImage(job));
    const branded=await saveTemplateImage({template,photoPath:path,data:{title}});
    return NextResponse.json({status:"succeeded",path:branded});
  }catch{return NextResponse.json({error:"Не удалось получить изображение из диспетчера"},{status:502});}
}
