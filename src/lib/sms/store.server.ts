import { db } from '@/lib/db';
import { withAdvisoryTryLock } from '@/lib/advisory-lock';
import { encryptSecret, decryptSecret } from '@/lib/integration-crypto';
import { createSmsService, type SmsStore } from './service';
const prefix='platform.sms.';
export const smsStore:SmsStore={
  async get<T>(key:string){const row=await db.platformSetting.findUnique({where:{key:prefix+key}});return row?JSON.parse(row.value) as T:null;},
  async put(key,value){await db.platformSetting.upsert({where:{key:prefix+key},create:{key:prefix+key,value:JSON.stringify(value)},update:{value:JSON.stringify(value)}});},
  async keys(keyPrefix){const rows=await db.platformSetting.findMany({where:{key:{startsWith:prefix+keyPrefix}},select:{key:true},orderBy:{updatedAt:'desc'}});return rows.map(r=>r.key.slice(prefix.length));},
  async lock(fn){const result=await withAdvisoryTryLock('platform:sms',fn,{attempts:1,timeoutMs:60000});if(!result.acquired)throw new Error('Очередь занята. Повторите действие.');return result.value;},
  async users(){return db.user.findMany({where:{isActive:true,archivedAt:null,isRoot:false,marketingOptOut:false,organization:{isDemo:false,maintenanceMode:false,id:{not:process.env.PLATFORM_ORG_ID||'platform'}},phone:{not:null}},select:{phone:true,name:true}});},
  async blockedPhones(){const rows=await db.user.findMany({where:{phone:{not:null},OR:[{marketingOptOut:true},{isActive:false},{archivedAt:{not:null}}]},select:{phone:true}});return rows.map(r=>r.phone!).filter(Boolean);},
  encrypt:encryptSecret,decrypt:decryptSecret,
  log(message,details){console.info('[sms]',message,details);},
};
export const smsService=createSmsService(smsStore);
