import { privateMediaPath, privateMediaDir } from "@/lib/smm/media-storage.server";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { detectMedia } from "@/lib/smm/media";

export const runtime = "nodejs";
export async function GET(request: Request) {
  await requireRoot();
  const q = new URL(request.url).searchParams.get("q")?.slice(0,100) ?? "";
  const items = await db.smmMedia.findMany({ where: q ? {OR:[{name:{contains:q,mode:"insensitive"}},{tags:{has:q}}]} : {}, orderBy:{createdAt:"desc"}, take:100 });
  return NextResponse.json({items});
}
export async function POST(request: Request) {
  const session = await requireRoot();
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File) || file.size < 12 || file.size > 24 * 1024 * 1024) return NextResponse.json({error:"Файл должен быть от 12 байт до 24 МБ"},{status:400});
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = detectMedia(bytes);
  if (!type || (type.kind === "image" && file.size > 10 * 1024 * 1024)) return NextResponse.json({error:"Подойдут JPG/PNG/WebP/GIF до 10 МБ, MP4/MP3 до 24 МБ"},{status:415});
  const path = `smm-media/${randomBytes(18).toString("base64url")}.${type.ext}`;
  await mkdir(join(privateMediaDir(),"smm-media"),{recursive:true});
  await writeFile(privateMediaPath(path),bytes,{flag:"wx"});
  const item = await db.smmMedia.create({data:{path,name:file.name.slice(0,160),tags:[],kind:type.kind,mime:type.mime,bytes:file.size,createdById:session.user.id}});
  return NextResponse.json({item});
}
export async function PATCH(request: Request) {
  await requireRoot();
  const parsed = z.object({id:z.string(),name:z.string().trim().min(1).max(160),tags:z.array(z.string().trim().min(1).max(40)).max(20)}).safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({error:"Проверьте название и теги"},{status:400});
  const {id,...data}=parsed.data;
  return NextResponse.json({item:await db.smmMedia.update({where:{id},data})});
}
// Archive metadata only: uploaded files may remain referenced by posts/history.
export async function DELETE(request: Request) {
  await requireRoot();
  const id = new URL(request.url).searchParams.get("id") ?? "";
  await db.smmMedia.deleteMany({where:{id}});
  return NextResponse.json({ok:true});
}
