import { NextResponse } from "next/server";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { encryptPlatformConfig, platformConfigSchema } from "@/lib/smm/platform-config.server";
import { verifyVkConnection } from "@/lib/smm/platform-vk.server";
import { verifyInstagramConnection } from "@/lib/smm/platform-instagram.server";
export async function POST(request: Request) {
  await requireRoot();
  const config = platformConfigSchema.safeParse(await request.json());
  if (!config.success) return NextResponse.json({error:"Проверьте ID аккаунта, тип подключения и токен"},{status:400});
  try {
    const info = config.data.platform === "vk" ? await verifyVkConnection(config.data) : await verifyInstagramConnection(config.data);
    const chatId = `${config.data.platform}:${info.id}`;
    const data = {platform:config.data.platform,title:info.name,botIsAdmin:true,removed:false,announceBlog:false,configEncrypted:encryptPlatformConfig(config.data)};
    const channel = await db.maxChannel.upsert({where:{chatId},create:{chatId,...data},update:data});
    return NextResponse.json({id:channel.id,title:channel.title});
  } catch { return NextResponse.json({error:"Не удалось подтвердить права публикации. Проверьте токен и разрешения приложения."},{status:422}); }
}
