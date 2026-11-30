import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { platformCaption } from "./platform-content";
import { readSignupSnapshot } from "../signup-channel";
import { readSignupSource } from "../signup-source";
const require=createRequire(import.meta.url);
test("external CTA keeps short-link attribution and explains Instagram caption limitation",()=>{
  const post={text:"Content",buttonText:"Попробовать",buttonUrl:"https://wesetup.ru/register",shortCode:"Abc123"};
  assert.match(platformCaption(post,"vk"),/Попробовать: https:\/\/wesetup.ru\/api\/go\/Abc123/);
  assert.match(platformCaption(post,"instagram"),/неактивна/);
  assert.equal(readSignupSnapshot({utmContent:"post-1"}).utmContent,"post-1");
  const prior=Object.getOwnPropertyDescriptor(globalThis,"document");
  Object.defineProperty(globalThis,"document",{configurable:true,value:{cookie:`wesetup_src=${encodeURIComponent(JSON.stringify({landing:"/register",utmSource:"vk",utmContent:"post-1"}))}`}});
  try{assert.equal(readSignupSource("fixture").utmContent,"post-1");}finally{if(prior)Object.defineProperty(globalThis,"document",prior);else Reflect.deleteProperty(globalThis,"document");}
});
test("report includes old posts with registration in range even without in-range clicks",async()=>{
 const saved=new Map<string,NodeJS.Module|undefined>();
 function stub(path:string,exports:unknown){const id=require.resolve(path);saved.set(id,require.cache[id]);require.cache[id]={id,filename:id,loaded:true,exports} as NodeJS.Module;}
 stub("../auth-helpers",{requireRoot:async()=>({user:{id:"fixture"}})});
 stub("../db",{db:{smmClick:{groupBy:async()=>[]},organization:{findMany:async()=>[{signupSourceJson:{utmContent:"old-post"}}]},maxChannelPost:{findMany:async({where}:{where:{OR:unknown[]}})=>{
   assert.match(JSON.stringify(where.OR),/old-post/);
   return [{id:"old-post",text:"Old publication",campaign:"Campaign",rubric:"practice",sentAt:new Date("2025-01-01"),channel:{title:"Channel",platform:"telegram"}}];
 }}}});
 const route=require.resolve("../../app/api/root/max-channel/reports/route");saved.set(route,require.cache[route]);delete require.cache[route];
 try{const {GET}=require("../../app/api/root/max-channel/reports/route");const response=await GET(new Request("http://localhost/api/root/max-channel/reports?from=2026-11-01&to=2026-12-01"));const data=await response.json();assert.equal(data.rows[0].registrations,1);assert.equal(data.rows[0].clicks,0);assert.equal(data.byCampaign[0].registrations,1);}
 finally{for(const [id,value]of saved){if(value)require.cache[id]=value;else delete require.cache[id];}}
});
test("actual short-link route records a click and carries post ID into existing signup UTM",async()=>{
 const dbId=require.resolve("../db"),route=require.resolve("../../app/api/go/[code]/route");const oldDb=require.cache[dbId],oldRoute=require.cache[route];let events=0;
 require.cache[dbId]={id:dbId,filename:dbId,loaded:true,exports:{db:{maxChannelPost:{findUnique:async()=>({id:"post-42",buttonUrl:"https://wesetup.ru/register",campaign:"fixture",channel:{platform:"vk"}}),update:async()=>({})},smmClick:{create:async()=>{events++;return {};}},$transaction:async(tasks:Promise<unknown>[])=>Promise.all(tasks)}}} as NodeJS.Module;delete require.cache[route];
 try{const response=await require("../../app/api/go/[code]/route").GET(new Request("http://localhost/api/go/Abc123",{headers:{"user-agent":"Mozilla/5.0"}}),{params:Promise.resolve({code:"Abc123"})});const url=new URL(response.headers.get("location")!);assert.equal(url.searchParams.get("utm_content"),"post-42");assert.equal(url.searchParams.get("utm_source"),"vk");assert.equal(events,1);}
 finally{if(oldDb)require.cache[dbId]=oldDb;else delete require.cache[dbId];if(oldRoute)require.cache[route]=oldRoute;else delete require.cache[route];}
});
