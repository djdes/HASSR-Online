import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { contentFingerprint } from "./publish-policy";
const require=createRequire(import.meta.url);

test("actual publication pipeline fails closed, authorizes exact revision and claims once",async()=>{
  let verdict="ready", unavailable=false, sends=0;
  const post={id:"fixture",text:"Fixture publication",images:[],media:null,poll:null,channelId:"channel",channel:{platform:"telegram",chatId:"-1001",link:null,removed:false},status:"draft",approval:"none",approvalHash:null as string|null,overrideHash:null as string|null,forcedById:null as string|null,groupingId:null,scheduledAt:null,attempts:0,buttonUrl:null};
  const saved=new Map<string,unknown>();
  function stub(path:string,exports:unknown){const id=require.resolve(path);saved.set(id,require.cache[id]);require.cache[id]={id,filename:id,loaded:true,exports} as NodeJS.Module;}
  stub("../db",{db:{maxChannelPost:{
    updateMany:async({where,data}:{where:{status:{in:string[]}};data:{status:string}})=>{if(!where.status.in.includes(post.status)||post.approval==="pending")return {count:0};post.status=data.status;return {count:1};},
    findUniqueOrThrow:async()=>post,
    update:async({data}:{data:Record<string,unknown>})=>Object.assign(post,data),
  }}});
  stub("./service.server",{qualityFor:async()=>{if(unavailable)throw Error("Quality offline");return {verdict,score:verdict==="block"?10:90};}});
  stub("./link-check.server",{checkPostLinks:async()=>[]});
  stub("../platform-admin",{notifyPlatformAdmin:async()=>{}});
  stub("../max/telegram-channel.server",{sendTelegramPost:async()=>{sends++;return {messageIds:[42],url:null};}});
  const pipelineId=require.resolve("../max/channel.server");saved.set(pipelineId,require.cache[pipelineId]);delete require.cache[pipelineId];
  try{
    const {publishPost}=require("../max/channel.server");
    verdict="block";assert.equal((await publishPost(post.id)).ok,false);assert.equal(sends,0);
    post.status="scheduled";unavailable=true;assert.equal((await publishPost(post.id)).ok,false);assert.equal(sends,0);
    unavailable=false;post.status="draft";post.approval="pending";assert.equal((await publishPost(post.id)).ok,false);assert.equal(sends,0);
    post.approval="approved";post.approvalHash=contentFingerprint(post);post.overrideHash=contentFingerprint(post);post.forcedById="root";
    assert.equal((await publishPost(post.id)).ok,true);assert.equal(sends,1);
    assert.equal((await publishPost(post.id)).ok,false);assert.equal(sends,1);
    post.status="draft";post.text="Meaningful changed content";
    assert.equal((await publishPost(post.id)).ok,false);assert.equal(sends,1);
  }finally{for(const [id,value] of saved){if(value)require.cache[id]=value as NodeJS.Module;else delete require.cache[id];}}
});
