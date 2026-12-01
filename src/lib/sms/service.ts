import { createHash } from 'node:crypto';
import { mobilePhone, parseSmsDraft, smsMetrics, uniquePhones, type SmsContact, type SmsDraft, type SmsRun } from './domain';

export interface SmsStore {
  get<T>(key:string):Promise<T|null>;
  put(key:string,value:unknown):Promise<void>;
  keys(prefix:string):Promise<string[]>;
  lock<T>(fn:()=>Promise<T>):Promise<T>;
  users():Promise<{phone:unknown;name?:unknown}[]>;
  blockedPhones?():Promise<string[]>;
  encrypt(value:string):string;
  decrypt(value:string):string;
  log(message:string,details:Record<string,unknown>):void;
}
type Credentials={clientId:string;apiKey:string};
type Settings={clientId:string;encryptedKey:string};
type Account={ready:boolean;error?:string;balance:number|null;prices:Record<SmsDraft['channel'],number>;senders:string[]};
const DEFAULT_PRICES={sms_neutral:12.62,sms_brand:49.76,whatsapp:8.99};
const API='https://api.zmtech.ru/v1';
const errorText=(e:unknown)=>e instanceof Error?e.message:'Операция не выполнена';
export function createSmsService(store:SmsStore,fetcher:typeof fetch=fetch){
  let cache:{until:number;value:Account}|null=null;
  const credentials=async():Promise<Credentials>=>{const s=await store.get<Settings>('settings');return {clientId:s?.clientId||process.env.RAMM_CLIENT_ID||'',apiKey:s?.encryptedKey?store.decrypt(s.encryptedKey):process.env.RAMM_API_KEY||''};};
  async function account(force=false):Promise<Account>{
    if(!force&&cache&&cache.until>Date.now())return cache.value;
    const creds=await credentials(); const empty:Account={ready:false,balance:null,prices:{...DEFAULT_PRICES},senders:[]};
    if(!creds.clientId||!creds.apiKey)return {...empty,error:'Укажите ID и ключ RAMM в настройках.'};
    try{
      const response=await fetcher(API+'/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:creds.clientId,password:creds.apiKey}),signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw new Error(`RAMM: проверка аккаунта отклонена (${response.status}).`);
      const data=await response.json() as Record<string,unknown>;
      if(!data||typeof data!=='object'||data.has_access===false)throw new Error('RAMM не подтвердил доступ к аккаунту.');
      const price=(v:unknown,f:number)=>Number(v)>0?Number(v):f;
      const result:Account={ready:true,balance:Number.isFinite(Number(data.balance))&&data.balance!=null?Number(data.balance):null,prices:{sms_neutral:price(data.neutral_price,DEFAULT_PRICES.sms_neutral),sms_brand:price(data.brand_price,DEFAULT_PRICES.sms_brand),whatsapp:price(data.whatsapp_price,DEFAULT_PRICES.whatsapp)},senders:Array.isArray(data.sms_senders)?data.sms_senders.filter((v:unknown)=>typeof v==='string'):[]};
      cache={until:Date.now()+60000,value:result};return result;
    }catch(e){return {...empty,error:errorText(e)};}
  }
  const blockedPhones=async()=>new Set([...(await store.get<string[]>('suppressed')||[]),...(await store.blockedPhones?.()||[])].map(mobilePhone).filter((p):p is string=>p!==null));
  async function audience(draft:SmsDraft):Promise<SmsContact[]>{
    const blocked=await blockedPhones();
    return uniquePhones(draft.source==='users'?await store.users():draft.phones.split(/[\n,;]+/).map(phone=>({phone})),blocked);
  }
  async function preview(raw:unknown){
    const draft=parseSmsDraft(raw);const [people,a]=await Promise.all([audience(draft),account()]);
    const metrics=smsMetrics(draft.message,draft.channel);
    return {count:people.length,...metrics,estimatedBudget:Math.round(people.length*metrics.segments*a.prices[draft.channel]*100)/100,account:a};
  }
  async function launch(raw:unknown){
    const input=raw as Record<string,unknown>;const draft=parseSmsDraft(input?.draft);
    if(typeof input.requestId!=='string'||!/^[-a-zA-Z0-9]{16,80}$/.test(input.requestId))throw new Error('Неверный идентификатор запуска.');
    const requestId=input.requestId,kind=input.kind==='test'?'test':'campaign';
    return store.lock(async()=>{
      const id=createHash('sha256').update(requestId).digest('hex');
      const old=await store.get<SmsRun>('run:'+id);
      if(old){if(JSON.stringify(old.draft)!==JSON.stringify(draft)||old.kind!==kind||(kind==='test'&&old.recipients[0]?.phone!==mobilePhone(input.testPhone)))throw new Error('Идентификатор уже использован для другого сообщения.');return {id};}
      let people:SmsContact[];
      if(kind==='test'){const phone=mobilePhone(input.testPhone);if(!phone)throw new Error('Укажите один мобильный номер для теста.');people=[{phone,name:'Тест'}];}
      else {people=await audience(draft);if(input.expectedCount!==people.length)throw new Error('База изменилась: обновите прогноз и подтвердите количество получателей.');}
      if(!people.length||people.length>50000)throw new Error('Допустимо от 1 до 50000 получателей.');
      const a=await account(true);if(!a.ready)throw new Error(a.error||'RAMM не подключён.');
      if(draft.channel==='sms_brand'&&!a.senders.includes(draft.sender))throw new Error('Брендовое имя не подтверждено RAMM.');
      const cost=people.length*smsMetrics(draft.message,draft.channel).segments*a.prices[draft.channel];
      if(a.balance!==null&&cost>a.balance)throw new Error('Недостаточно средств RAMM для этого запуска.');
      const run:SmsRun={id,requestId,createdAt:Date.now(),scheduledAt:kind==='test'?Date.now():draft.scheduledAt?Date.parse(draft.scheduledAt):Date.now(),draft,kind,recipients:people.map(p=>({...p,status:'pending'}))};
      await store.put('run:'+id,run);store.log('run queued',{id,kind,recipients:people.length});return {id};
    });
  }
  async function tick(){return store.lock(async()=>{
    const keys=await store.keys('run:');let sent=0;
    if(Date.now()-(await store.get<number>('lastBatchAt')||0)<60000)return {sent};
    const creds=await credentials();if(!creds.clientId||!creds.apiKey)return {sent};
    for(const key of keys.reverse()){
      const run=await store.get<SmsRun>(key);if(!run||run.scheduledAt>Date.now())continue;
      let changed=false;
      for(const r of run.recipients)if(r.status==='sending'&&Date.now()-(r.attemptedAt||0)>300000){r.status='uncertain';r.error='Процесс прервался после начала отправки; автоматический повтор запрещён.';changed=true;}
      if(changed)await store.put(key,run);
      const suppressed=await blockedPhones();
      const currentUsers=run.kind==='campaign'&&run.draft.source==='users'?new Set(uniquePhones(await store.users()).map(r=>r.phone)):null;
      for(const r of run.recipients)if(r.status==='pending'&&(suppressed.has(r.phone)||currentUsers&&!currentUsers.has(r.phone))){r.status='cancelled';changed=true;}
      const batch=run.recipients.filter(r=>r.status==='pending').slice(0,50);
      if(!batch.length){if(changed)await store.put(key,run);continue;}
      for(const r of batch){r.status='sending';r.attemptedAt=Date.now();}
      await store.put('lastBatchAt',Date.now());
      await store.put(key,run); // Commit BEFORE the provider request: a crash never silently requeues.
      try{
        const endpoint={sms_neutral:'neutral',sms_brand:'brand',whatsapp:'whatsapp'}[run.draft.channel];
        const response=await fetcher(`${API}/${endpoint}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:creds.clientId,password:creds.apiKey,pack:batch.map(r=>({phone:r.phone,message:run.draft.message,...(run.draft.channel==='sms_brand'?{sender:run.draft.sender}:{})}))}),signal:AbortSignal.timeout(20000)});
        const data=await response.json().catch(()=>null);
        for(const r of batch){const match=Array.isArray(data)?data.find(v=>mobilePhone(v?.phone)===r.phone&&typeof v.id==='string'):null;
          if(response.ok&&match){r.status='accepted';r.providerId=match.id;}
          else {r.status=response.ok||response.status>=500?'uncertain':'failed';r.error=`RAMM: ${response.status}${response.ok?' — ID сообщения не получен':''}`;}}
      }catch{for(const r of batch){r.status='uncertain';r.error='Ответ RAMM не получен. Проверьте историю провайдера перед повторной отправкой.';}}
      await store.put(key,run);sent+=batch.length;store.log('batch processed',{id:run.id,count:batch.length});break;
    }
    return {sent};
  });}
  async function state(){const [a,keys,rows,creds,suppressed]=await Promise.all([account(),store.keys('run:'),store.users(),credentials(),blockedPhones()]);const history=[];
    for(const key of keys.slice(0,30)){const r=await store.get<SmsRun>(key);if(!r)continue;const counts:Record<string,number>={};for(const p of r.recipients)counts[p.status]=(counts[p.status]||0)+1;history.push({id:r.id,createdAt:r.createdAt,scheduledAt:r.scheduledAt,kind:r.kind,channel:r.draft.channel,message:r.draft.message,total:r.recipients.length,error:r.recipients.find(p=>p.error)?.error,counts});}
    return {account:a,clientId:creds.clientId,keySaved:!!creds.apiKey,userPhones:uniquePhones(rows,suppressed).length,suppressed:[...suppressed],history};
  }
  async function settings(raw:unknown){const v=raw as Record<string,unknown>;if(typeof v.clientId!=='string'||!/^\d{1,20}$/.test(v.clientId))throw new Error('Проверьте ID RAMM.');return store.lock(async()=>{const old=await store.get<Settings>('settings');const apiKey=typeof v.apiKey==='string'?v.apiKey.trim():'';if(apiKey.length>512)throw new Error('Проверьте ключ RAMM.');const encryptedKey=apiKey?store.encrypt(apiKey):old?.encryptedKey;if(!encryptedKey)throw new Error('Укажите API ключ.');await store.put('settings',{clientId:v.clientId,encryptedKey});cache=null;store.log('settings saved',{});return {ok:true};});}
  async function suppress(raw:unknown){const phone=mobilePhone((raw as Record<string,unknown>)?.phone);if(!phone)throw new Error('Проверьте номер.');return store.lock(async()=>{const all=await store.get<string[]>('suppressed')||[];await store.put('suppressed',[...new Set([...all,phone])]);return {ok:true};});}
  async function cancel(id:string){return store.lock(async()=>{if(!/^[a-f0-9]{64}$/.test(id))throw new Error('Неверный запуск.');const r=await store.get<SmsRun>('run:'+id);if(!r)throw new Error('Запуск не найден.');for(const p of r.recipients)if(p.status==='pending')p.status='cancelled';await store.put('run:'+id,r);store.log('run cancelled',{id});return {ok:true};});}
  return {account,preview,launch,tick,state,settings,suppress,cancel};
}
