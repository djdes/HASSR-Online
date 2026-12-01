import test from 'node:test';
import assert from 'node:assert/strict';
import { createSmsService, type SmsStore } from './service';
import { mobilePhone, smsMetrics, uniquePhones, type SmsDraft, type SmsRun } from './domain';

const draft:SmsDraft={channel:'sms_neutral',message:'Проверка',sender:'',source:'users',phones:''};
function fixture(mode:'ok'|'timeout'|'reject'|'bad-account'='ok'){
  const data=new Map<string,unknown>();let users=[{phone:'89112223344',name:'A'},{phone:'+7 (911) 222-33-44',name:'A2'},{phone:'79261234567',name:'B'}];let writes=0,sends=0;
  data.set('settings',{clientId:'1234',encryptedKey:'enc:test'});
  let pending:Promise<unknown>=Promise.resolve();
  const store:SmsStore={get:async<T>(k:string)=>data.has(k)?structuredClone(data.get(k)) as T:null,put:async(k,v)=>{writes++;data.set(k,structuredClone(v));},keys:async p=>[...data.keys()].filter(k=>k.startsWith(p)).reverse(),lock:async<T>(fn:()=>Promise<T>)=>{const run=pending.then(fn);pending=run.catch(()=>{});return run;},users:async()=>users,encrypt:s=>'enc:'+s,decrypt:s=>s.slice(4),log:()=>{}};
  const fetcher:typeof fetch=async(url,input)=>{
    if(String(url).endsWith('/'))return new Response(JSON.stringify(mode==='bad-account'?{}:{balance:100000,neutral_price:1,has_access:true,sms_senders:['TEST']}),{status:mode==='bad-account'?401:200});
    sends++;if(mode==='timeout')throw new Error('timeout');if(mode==='reject')return new Response('{}',{status:401});
    const body=JSON.parse(String(input?.body));return new Response(JSON.stringify(body.pack.map((p:{phone:string})=>({phone:p.phone,id:'id-'+p.phone}))),{status:201});
  };
  return {service:createSmsService(store,fetcher),store,data,setUsers:(v:typeof users)=>{users=v;},counts:()=>({writes,sends})};
}
test('mobile normalization, deduplication, suppressions, SMS segments',()=>{
  assert.equal(mobilePhone('8 (911) 222-33-44'),'79112223344');assert.equal(mobilePhone('74951234567'),null);
  assert.deepEqual(uniquePhones([{phone:'89112223344'},{phone:'+79112223344'},{phone:'79261234567'}],new Set(['79261234567'])),[{phone:'79112223344',name:''}]);
  assert.equal(smsMetrics('Я'.repeat(71),'sms_neutral').segments,2);assert.equal(smsMetrics('a'.repeat(160),'sms_neutral').segments,1);assert.equal(smsMetrics('^'.repeat(81),'sms_neutral').segments,2);
});
test('preview reads current users and does not import, save or send',async()=>{const f=fixture();const p=await f.service.preview(draft);assert.equal(p.count,2);assert.equal(p.estimatedBudget,2);assert.deepEqual(f.counts(),{writes:0,sends:0});});
test('test targets exactly one explicit phone and replay does not duplicate',async()=>{
  const f=fixture();const input={draft,kind:'test',testPhone:'79991234567',requestId:'test-request-1234567'};
  const a=await f.service.launch(input),b=await f.service.launch(input);assert.equal(a.id,b.id);
  const run=await f.store.get<SmsRun>('run:'+a.id);assert.deepEqual(run?.recipients.map(r=>r.phone),['79991234567']);
  await assert.rejects(f.service.launch({...input,testPhone:'79991234568'}));await f.service.tick();await f.service.tick();assert.equal(f.counts().sends,1);
});
test('campaign launch requires exact current audience count',async()=>{const f=fixture();await assert.rejects(f.service.launch({draft,expectedCount:3,requestId:'campaign-request-123456'}));assert.equal(f.counts().writes,0);});
test('ambiguous timeout is recorded and never automatically retried',async()=>{
  const f=fixture('timeout');const {id}=await f.service.launch({draft,expectedCount:2,requestId:'campaign-request-123456'});
  await f.service.tick();await f.service.tick();assert.equal(f.counts().sends,1);const run=await f.store.get<SmsRun>('run:'+id);assert.ok(run?.recipients.every(r=>r.status==='uncertain'));
});
test('provider rejection is a failure, not accepted delivery',async()=>{const f=fixture('reject');const {id}=await f.service.launch({draft,expectedCount:2,requestId:'campaign-request-123456'});await f.service.tick();const run=await f.store.get<SmsRun>('run:'+id);assert.ok(run?.recipients.every(r=>r.status==='failed'));});
test('opt-out after snapshot cancels queued user before provider request',async()=>{const f=fixture();const {id}=await f.service.launch({draft,expectedCount:2,requestId:'campaign-request-123456'});f.setUsers([]);await f.service.tick();const run=await f.store.get<SmsRun>('run:'+id);assert.ok(run?.recipients.every(r=>r.status==='cancelled'));assert.equal(f.counts().sends,0);});
test('crashed in-flight recipients become uncertain without re-send',async()=>{const f=fixture();const {id}=await f.service.launch({draft,expectedCount:2,requestId:'campaign-request-123456'});const run=(await f.store.get<SmsRun>('run:'+id))!;for(const r of run.recipients){r.status='sending';r.attemptedAt=Date.now()-400000;}await f.store.put('run:'+id,run);await f.service.tick();assert.equal(f.counts().sends,0);assert.ok((await f.store.get<SmsRun>('run:'+id))?.recipients.every(r=>r.status==='uncertain'));});
test('parallel queue passes only submit one batch',async()=>{const f=fixture();await f.service.launch({draft,expectedCount:2,requestId:'campaign-request-123456'});await Promise.all([f.service.tick(),f.service.tick()]);assert.equal(f.counts().sends,1);});
test('bad account blocks launch',async()=>{const f=fixture('bad-account');assert.equal((await f.service.account()).ready,false);await assert.rejects(f.service.launch({draft,expectedCount:2,requestId:'campaign-request-123456'}));});
test('cancellation stops pending recipients and never sends',async()=>{const f=fixture();const {id}=await f.service.launch({draft,expectedCount:2,requestId:'campaign-request-123456'});await f.service.cancel(id);await f.service.tick();assert.equal(f.counts().sends,0);});
test('manual phone entry cannot bypass an account opt-out',async()=>{const f=fixture();f.store.blockedPhones=async()=>['+7 (911) 222-33-44'];const result=await f.service.preview({...draft,source:'manual',phones:'89112223344\n79261234567'});assert.equal(result.count,1);});
