import { NextResponse } from "next/server";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { bestHours, reportGroups } from "@/lib/smm/reports";
export async function GET(request: Request) {
  await requireRoot();
  const q = new URL(request.url).searchParams;
  const from = new Date(q.get("from") ?? Date.now()-30*86400000), to = new Date(q.get("to") ?? Date.now());
  if (!Number.isFinite(+from) || !Number.isFinite(+to) || to<=from || +to-+from>366*86400000) return NextResponse.json({error:"Период — до 366 дней"},{status:400});
  const events=await db.smmClick.groupBy({by:["postId"],where:{createdAt:{gte:from,lt:to}},_count:{id:true}});
  const registrations=await db.organization.findMany({where:{createdAt:{gte:from,lt:to}},select:{signupSourceJson:true}});
  const attributedIds=registrations.map(o=>(o.signupSourceJson as {utmContent?:string}|null)?.utmContent).filter((id):id is string=>!!id);
  const posts=await db.maxChannelPost.findMany({where:{OR:[{sentAt:{gte:from,lt:to}},{id:{in:[...events.map(e=>e.postId),...attributedIds]}}],...(q.get("campaign")?{campaign:q.get("campaign")}:{})},include:{channel:{select:{title:true,platform:true}}}});
  const rows=posts.map(p=>({id:p.id,text:p.text.slice(0,120),campaign:p.campaign,rubric:p.rubric,channel:p.channel.title,platform:p.channel.platform,sentAt:p.sentAt,clicks:events.find(e=>e.postId===p.id)?._count.id ?? 0,registrations:registrations.filter(o=>(o.signupSourceJson as {utmContent?:string}|null)?.utmContent===p.id).length}));
  return NextResponse.json({from,to,rows,byCampaign:reportGroups(rows,"campaign"),byRubric:reportGroups(rows,"rubric"),byChannel:reportGroups(rows,"channel"),bestHours:bestHours(rows),clickDefinition:"Всего переходов, не уникальные люди. Переходы до обновления доступны только в накопительном счётчике поста.",attribution:"Первое касание из существующей формы регистрации; UTM не доказывает причинность. Оплаты не выводятся из кликов."});
}
