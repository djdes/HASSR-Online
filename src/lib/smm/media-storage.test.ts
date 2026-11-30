import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve, join } from "node:path";
import { privateMediaDir, privateMediaPath, mediaFilePath } from "./media-storage.server";
import { mediaPublicUrl, validMediaAccess } from "./media-access.server";
const require=createRequire(import.meta.url);
test("new media stays outside public, paths cannot escape, signed access is bounded",()=>{
 const oldDir=process.env.SMM_MEDIA_DIR,oldKey=process.env.INTEGRATION_KEY_SECRET;
 process.env.SMM_MEDIA_DIR=resolve(".agent/tasks/smm-parity-20261130/raw/private-fixture");process.env.INTEGRATION_KEY_SECRET="test-only-media-signing-key-123456";
 try{
  const path="smm-media/abcdefghijklmnop.mp4";
  assert.equal(privateMediaPath(path),join(privateMediaDir(),"smm-media","abcdefghijklmnop.mp4"));assert.equal(mediaFilePath(path),privateMediaPath(path));
  assert.throws(()=>privateMediaPath("smm-media/../../.env"));assert.ok(!privateMediaPath(path).includes(`${join(process.cwd(),"public")}`));
  const url=new URL(mediaPublicUrl(path)),q=url.searchParams,expires=Number(q.get("expires"));
  assert.equal(validMediaAccess(path,expires,q.get("signature")!),true);
  assert.equal(validMediaAccess(path,expires-7200,q.get("signature")!),false);
  assert.equal(validMediaAccess(path+"x",expires,q.get("signature")!),false);
 }finally{if(oldDir===undefined)delete process.env.SMM_MEDIA_DIR;else process.env.SMM_MEDIA_DIR=oldDir;if(oldKey===undefined)delete process.env.INTEGRATION_KEY_SECRET;else process.env.INTEGRATION_KEY_SECRET=oldKey;}
});
test("Telegram and MAX reject unsupported combinations before scheduling",async()=>{
 const dbId=require.resolve("../db"),externalId=require.resolve("./external-publish.server");const oldDb=require.cache[dbId],oldExternal=require.cache[externalId];let platform="telegram";
 require.cache[dbId]={id:dbId,filename:dbId,loaded:true,exports:{db:{maxChannel:{findMany:async()=>[{id:"fixture",platform}]}}}} as NodeJS.Module;delete require.cache[externalId];
 try{
  const {validateChannelTargets}=require("./external-publish.server");const base={text:"Text",images:[],media:[{path:"smm-media/abcdefghijklmnop.mp4",kind:"video"}]};
  await validateChannelTargets(base,["fixture"]);
  await assert.rejects(()=>validateChannelTargets({...base,images:["max-channel/abcdefgh.jpg"]},["fixture"]),/Telegram/);
  await assert.rejects(()=>validateChannelTargets({...base,poll:{question:"Q"}},["fixture"]),/Telegram/);
  await assert.rejects(()=>validateChannelTargets({...base,text:"x".repeat(1025)},["fixture"]),/1024/);
  platform="max";
  await assert.rejects(()=>validateChannelTargets({...base,poll:{question:"Q"}},["fixture"]),/MAX/);
  await assert.rejects(()=>validateChannelTargets({...base,protect:true},["fixture"]),/MAX/);
 }finally{if(oldDb)require.cache[dbId]=oldDb;else delete require.cache[dbId];if(oldExternal)require.cache[externalId]=oldExternal;else delete require.cache[externalId];}
});
