import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { channelWorkspaceRefusal } from "@/lib/effective-actor";
import { loadEffectiveActor } from "@/lib/effective-actor.server";
import { listAccessibleOrganizations } from "@/lib/organization-access";
import { createRateLimiter } from "@/lib/rate-limit";
import { canConfirmMaxRequest, maxMenuPolicy } from "./policy";
import { hashMaxToken, maxToken, MAX_LINK_TTL_MS } from "./security";
import { generateMaxLinkCode, hashMaxLinkCode } from "./link-code";

export class MaxError extends Error {
  constructor(message:string,public status=400) {super(message);}
}
export async function maxAccount(userId:string) {
  const user=await db.user.findUnique({where:{id:userId}});
  if (!user || !user.isActive || user.archivedAt) throw new MaxError("Аккаунт недоступен. Обратитесь к руководителю.",403);
  return user;
}
/**
 * Настройки MAX организации — только «Администратор» (ROOT или «Роль»
 * «Администратор» без режима «только смотрит»). Членство — по одному
 * правилу (`decideOrgMembership`), мастер-кабинет MAX не обслуживает.
 * Галка «Разрешение менять настройки» и «Права доступа» больше не решают.
 */
export async function canManageMaxOrganization(userId:string,organizationId:string) {
  const user=await maxAccount(userId);
  if(user.isRoot) return true;
  const loaded=await loadEffectiveActor({userId,organizationId,onRefused:"refuse",refuseDirectory:true});
  return loaded.ok && maxMenuPolicy(loaded.actor).settings;
}
export async function requireMaxOrganizationManager(userId:string,organizationId:string) {
  if(!await canManageMaxOrganization(userId,organizationId)) throw new MaxError("Настройки MAX доступны руководителю организации.",403);
}

export async function createMaxLink(userId:string,organizationId:string|null=null) {
  await maxAccount(userId);
  if(organizationId) {
    await requireMaxOrganizationManager(userId,organizationId);
    if(!await db.maxIdentity.findUnique({where:{userId}})) throw new MaxError("Сначала привяжите личный аккаунт MAX.");
  }
  const token=maxToken(); const now=new Date();
  // Личная привязка — ещё и шестизначный код для бота (`link-code.ts`).
  const code=organizationId?null:await freshMaxLinkCode(now);
  const request=await db.$transaction(async tx=>{
    await tx.maxLinkRequest.updateMany({where:{userId,organizationId,usedAt:null},data:{usedAt:now}});
    return tx.maxLinkRequest.create({data:{userId,organizationId,tokenHash:hashMaxToken(token),codeHash:code?hashMaxLinkCode(code):null,expiresAt:new Date(now.getTime()+MAX_LINK_TTL_MS)}});
  });
  return {requestId:request.id,token,code,expiresAt:request.expiresAt};
}

/** Код, которого нет у других действующих заявок: при совпадении — новый. */
async function freshMaxLinkCode(now:Date) {
  for(let attempt=0;attempt<8;attempt++) {
    const code=generateMaxLinkCode();
    const taken=await db.maxLinkRequest.findFirst({where:{codeHash:hashMaxLinkCode(code),usedAt:null,expiresAt:{gt:now}},select:{id:true}});
    if(!taken) return code;
  }
  return null;
}

/** Попытки ввести код боту: не больше 5 за 15 минут на человека в MAX. */
const codeAttempts=createRateLimiter({tokensPerInterval:5,intervalMs:15*60_000});

/**
 * Код из сообщения боту — как переход по ссылке: только называет аккаунт MAX
 * для заявки; привязку подтверждает владелец кабинета на сайте.
 */
export async function claimMaxLinkByCode(code:string,claim:{maxUserId:string;chatId:string;displayName:string}) {
  if(!codeAttempts.consume(claim.maxUserId)) throw new MaxError("Слишком много попыток ввести код. Подождите 15 минут или откройте ссылку с сайта.",429);
  const request=await db.maxLinkRequest.findFirst({where:{codeHash:hashMaxLinkCode(code),organizationId:null,usedAt:null,expiresAt:{gt:new Date()}}});
  if(!request) throw new MaxError("Код не подошёл или устарел. Получите новый на сайте: значок MAX → «Связать мой MAX».");
  await maxAccount(request.userId);
  return nominateMaxLink(request,claim);
}

// A forwarded deep link can only nominate an identity; the signed-in site
// account must explicitly confirm it. CAS keeps the first nomination stable.
export async function claimMaxLink(token:string,claim:{maxUserId:string;chatId:string;displayName:string},organization=false) {
  if(!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new MaxError("Ссылка привязки недействительна. Получите новую на сайте.");
  const request=await db.maxLinkRequest.findUnique({where:{tokenHash:hashMaxToken(token)}});
  if(!request || request.usedAt || request.expiresAt<=new Date() || !!request.organizationId!==organization) throw new MaxError("Ссылка привязки истекла. Получите новую на сайте.");
  await maxAccount(request.userId);
  if(request.organizationId) {
    await requireMaxOrganizationManager(request.userId,request.organizationId);
    const identity=await db.maxIdentity.findUnique({where:{userId:request.userId}});
    if(identity?.maxUserId!==claim.maxUserId) throw new MaxError("Команду должен отправить руководитель, создавший код.",403);
  }
  return nominateMaxLink(request,claim);
}

/** Первая названная учётка MAX остаётся за заявкой (CAS): чужая позже — отказ. */
async function nominateMaxLink(request:{id:string;claimedMaxUserId:string|null;claimedChatId:string|null},claim:{maxUserId:string;chatId:string;displayName:string}) {
  const result=await db.maxLinkRequest.updateMany({where:{id:request.id,usedAt:null,expiresAt:{gt:new Date()},claimedMaxUserId:null},data:{claimedMaxUserId:claim.maxUserId,claimedChatId:claim.chatId,claimedDisplayName:claim.displayName.slice(0,180)}});
  if(!result.count && (request.claimedMaxUserId!==claim.maxUserId || request.claimedChatId!==claim.chatId)) throw new MaxError("Ссылка уже открыта другим аккаунтом. Создайте новую на сайте.",409);
  return request.id;
}

export async function confirmMaxLink(userId:string,requestId:string,activeOrgId:string) {
  await maxAccount(userId);
  const request=await db.maxLinkRequest.findUnique({where:{id:requestId}});
  if(!request || !canConfirmMaxRequest(request,userId) || !request.claimedChatId) throw new MaxError("Привязка не готова или ссылка истекла. Создайте новую ссылку.",409);
  if(request.organizationId) {
    if(request.organizationId!==activeOrgId) throw new MaxError("Вернитесь в организацию, для которой создавали код.",403);
    await requireMaxOrganizationManager(userId,activeOrgId);
  }
  try {
    return await db.$transaction(async tx=>{
      const consumed=await tx.maxLinkRequest.updateMany({where:{id:requestId,userId,usedAt:null,expiresAt:{gt:new Date()}},data:{usedAt:new Date()}});
      if(consumed.count!==1) throw new MaxError("Эта ссылка уже использована.",409);
      if(request.organizationId) {
        const identity=await tx.maxIdentity.findUnique({where:{userId}});
        if(identity?.maxUserId!==request.claimedMaxUserId) throw new MaxError("Личная привязка изменилась. Создайте новый код.",409);
        await tx.maxOrganizationIntegration.upsert({where:{organizationId:activeOrgId},create:{organizationId:activeOrgId,chatId:request.claimedChatId,chatTitle:request.claimedDisplayName,linkedByUserId:userId,linkedAt:new Date()},update:{chatId:request.claimedChatId,chatTitle:request.claimedDisplayName,linkedByUserId:userId,linkedAt:new Date()}});
      } else {
        const identity=await tx.maxIdentity.findUnique({where:{userId}});
        if(identity && identity.maxUserId!==request.claimedMaxUserId) throw new MaxError("Сначала отключите текущий аккаунт MAX.",409);
        await tx.maxIdentity.upsert({where:{userId},create:{userId,maxUserId:request.claimedMaxUserId!,privateChatId:request.claimedChatId!,displayName:request.claimedDisplayName ?? "MAX"},update:{privateChatId:request.claimedChatId!,displayName:request.claimedDisplayName ?? "MAX"}});
      }
      return {ok:true};
    });
  } catch(error) {
    if(error instanceof Prisma.PrismaClientKnownRequestError && error.code==="P2002") throw new MaxError("Этот аккаунт MAX или чат уже связан с другим кабинетом. Сначала отключите прежнюю привязку.",409);
    throw error;
  }
}

export async function maxOrganizations(userId:string) {
  const user=await maxAccount(userId);
  if(user.isRoot) return db.organization.findMany({select:{id:true,name:true},orderBy:{name:"asc"},take:200});
  // Членство — по одному правилу (`listAccessibleOrganizations`); мастер-кабинет
  // справочников MAX не предлагает (`channelWorkspaceRefusal`), домашнюю — всегда.
  return (await listAccessibleOrganizations(userId)).filter(org=>org.isHome || channelWorkspaceRefusal(org.kind)===null);
}
export async function maxContext(identityId:string,organizationOverride?:string) {
  const identity=await db.maxIdentity.findUnique({where:{id:identityId}});
  if(!identity) throw new MaxError("Привязка MAX отключена. Подключите аккаунт на сайте.",401);
  // Кто действует — как в каждом канале (`loadEffectiveActor`): членство не в
  // силе или мастер-кабинет — работаем дома; в рабочей организации сети —
  // домашняя «Роль», «Наблюдатель» и контроль-группа остаются собой.
  const loaded=await loadEffectiveActor({userId:identity.userId,organizationId:organizationOverride ?? identity.activeOrganizationId ?? null,onRefused:"home",refuseDirectory:true});
  if(!loaded.ok) throw new MaxError(loaded.reason==="no_user"?"Аккаунт недоступен. Обратитесь к руководителю.":"Организация недоступна.",403);
  const {actor,user}=loaded;
  const organizationId=actor.organizationId;
  const organization=await db.organization.findUnique({where:{id:organizationId},select:{id:true,name:true,disabledJournalCodes:true}});
  if(!organization) throw new MaxError("Организация недоступна.",403);
  const settings=await db.maxOrganizationIntegration.findUnique({where:{organizationId}});
  if(settings?.enabled===false) throw new MaxError("Организация отключила доступ через MAX. Используйте сайт или обратитесь к руководителю.",403);
  return {identity,user,actor,organization,organizationId,policy:maxMenuPolicy(actor)};
}
