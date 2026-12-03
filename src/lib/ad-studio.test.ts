import assert from "node:assert/strict";
import test from "node:test";
import { adDraftSchema, newAdDraft, analyzeAd, generatedAd, fixAd, transferAd, launchAd, directId, type AdStudioRecord, type DirectCall } from "./ad-studio";
const valid = () => ({ ...newAdDraft(), title:"Журналы ХАССП для кухни", text:"Попробуйте электронные журналы WeSetup", keywords:["журналы хассп"], audience:"Рестораны" });
const record = (): AdStudioRecord => ({id:"d48ff089-5dd6-4f34-9519-635625d53143",version:1,draft:valid(),status:"draft",updatedAt:new Date().toISOString()});

test("analysis blocks invalid destinations, missing fields, text limits and unsafe budgets",()=>{
  assert.equal(analyzeAd(valid()).ready,true);
  for(const patch of [{url:"http://wesetup.ru"},{url:"https://wesetup.ru.evil.test"},{url:"https://x:pass@wesetup.ru"},{text:"x".repeat(82)},{title:""},{keywords:[]},{maxCpc:8000},{title2:"a".repeat(31)},{title:"a".repeat(23)}])assert.equal(analyzeAd({...valid(),...patch}).ready,false,JSON.stringify(patch));
  assert.equal(adDraftSchema.safeParse({...valid(),weeklyBudget:0}).success,false);
});
test("AI cannot override the approved destination, budget or targeting",()=>{
  const d=valid();const next=generatedAd(JSON.stringify({...d,title:"Новый заголовок",weeklyBudget:99999,region:1,url:"https://evil.test"}),d);
  assert.equal(next.weeklyBudget,d.weeklyBudget);assert.equal(next.region,d.region);assert.equal(next.url,d.url);
  assert.equal(next.title,"Новый заголовок");
  assert.throws(()=>generatedAd('{"title":null}',d));
  assert.deepEqual(fixAd({...d,keywords:["кухня","кухня"],text:" Начните!!!   сейчас "}).keywords,["кухня"]);
  assert.equal(fixAd({...d,text:" Начните!!!   сейчас "}).text,"Начните! сейчас");
});
test("transfer checkpoints IDs, suspends before ads, uses weekly budget and never launches",async()=>{
  const calls:string[]=[];const snapshots:AdStudioRecord[]=[];let id=10;
  const call:DirectCall=async(service,method,params)=>{
    calls.push(`${service}.${method}`);
    if(service==="campaigns" && method==="add"){
      const campaign=(params as {Campaigns:Array<Record<string,unknown>>}).Campaigns[0];
      assert.equal(campaign.DailyBudget,undefined);
      assert.match(JSON.stringify(campaign),/WeeklySpendLimit/);
      assert.match(JSON.stringify(campaign),/7000000000/);
    }
    return {[method==="suspend"?"SuspendResults":"AddResults"]:[{Id:id++}]};
  };
  const result=await transferAd(record(),call,async r=>{snapshots.push(structuredClone(r));});
  assert.equal(snapshots[0].attempted,true);assert.equal(result.status,"paused");
  assert.equal(calls.indexOf("campaigns.suspend")<calls.indexOf("ads.add"),true);
  assert.equal(calls.some(c=>/resume|moderate/.test(c)),false);
  assert.ok(result.campaignId && result.groupId && result.adId);
  await assert.rejects(transferAd(result,call,async()=>{}),/transfer_blocked/);
});
test("ambiguous write failures preserve campaign ID and block duplicate transfers",async()=>{
  let count=0;let saved=record();
  const call:DirectCall=async()=>{if(++count===1)return {AddResults:[{Id:123}]};throw new Error("network timeout");};
  const result=await transferAd(record(),call,async r=>{saved=structuredClone(r);});
  assert.equal(result.status,"failed");assert.equal(saved.campaignId,123);assert.equal(saved.attempted,true);
  await assert.rejects(transferAd(saved,call,async()=>{}));assert.equal(count,2);
  assert.throws(()=>directId({AddResults:[{Id:1},{Errors:[{Code:1}]}]}),/direct_rejected/);
});

test("launch requires reviewed ready campaign and stops on moderation errors",async()=>{
  const r={...record(),status:"paused" as const,campaignId:1,adId:2};let calls=0;
  const call:DirectCall=async(_s,m)=>{calls++;return {[m==="update"?"UpdateResults":m==="moderate"?"ModerateResults":"ResumeResults"]:[{Id:1}]};};
  await assert.rejects(launchAd(r,call,false));assert.equal(calls,0);
  await assert.rejects(launchAd({...r,draft:{...r.draft,text:""}},call,true));assert.equal(calls,0);
  assert.equal((await launchAd(r,call,true)).status,"submitted");assert.equal(calls,3);
  calls=0;
  await assert.rejects(launchAd(r,async(_s,m)=>{calls++;return {[m==="update"?"UpdateResults":"ModerateResults"]:m==="moderate"?[{Errors:[{Code:1}]}]:[{Id:1}]};},true));
  assert.equal(calls,2);
});
