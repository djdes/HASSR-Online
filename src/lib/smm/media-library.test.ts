import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, unlink } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { privateMediaPath } from "./media-storage.server";
const require=createRequire(import.meta.url);
test("actual ROOT media API uploads protected bytes, edits tags and removes metadata without breaking files",async()=>{
 const authId=require.resolve("../auth-helpers"),dbId=require.resolve("../db"),routeId=require.resolve("../../app/api/root/max-channel/media/route");
 const prior=[require.cache[authId],require.cache[dbId],require.cache[routeId]],oldDir=process.env.SMM_MEDIA_DIR;
 const root=resolve(".agent/tasks/smm-parity-20261130/raw/media-upload-fixture");process.env.SMM_MEDIA_DIR=root;
 let item:Record<string,unknown>|null=null,allowed=true,createdPath:string|null=null;
 require.cache[authId]={id:authId,filename:authId,loaded:true,exports:{requireRoot:async()=>{if(!allowed)throw Error("denied");return {user:{id:"fixture-root"}};}}} as NodeJS.Module;
 require.cache[dbId]={id:dbId,filename:dbId,loaded:true,exports:{db:{smmMedia:{create:async({data}:{data:Record<string,unknown>})=>(item={id:"media-fixture",...data}),findMany:async()=>item?[item]:[],update:async({data}:{data:Record<string,unknown>})=>(item={...item,...data}),deleteMany:async()=>{item=null;return {count:1};}}}}} as NodeJS.Module;
 delete require.cache[routeId];
 try{
  const route=require("../../app/api/root/max-channel/media/route");
  const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6ZQAAAABJRU5ErkJggg==","base64");
  const form=new FormData();form.set("file",new File([png],"fixture.png",{type:"image/png"}));
  const response=await route.POST(new Request("http://localhost/api/root/max-channel/media",{method:"POST",body:form}));assert.equal(response.status,200);
  const saved=(await response.json()).item;createdPath=privateMediaPath(saved.path);assert.ok(createdPath.startsWith(root+sep));assert.deepEqual(await readFile(createdPath),png);assert.equal(saved.kind,"image");
  const patched=await route.PATCH(new Request("http://localhost/api/root/max-channel/media",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:saved.id,name:"Reusable fixture",tags:["campaign"]})}));assert.equal((await patched.json()).item.tags[0],"campaign");
  assert.equal((await (await route.GET(new Request("http://localhost/api/root/max-channel/media?q=campaign"))).json()).items.length,1);
  await route.DELETE(new Request(`http://localhost/api/root/max-channel/media?id=${saved.id}`,{method:"DELETE"}));assert.deepEqual(await readFile(createdPath),png);
  allowed=false;await assert.rejects(()=>route.GET(new Request("http://localhost/api/root/max-channel/media")),/denied/);
 }finally{
  if(createdPath?.startsWith(root+sep))await unlink(createdPath);
  for(const [index,id] of [authId,dbId,routeId].entries()){if(prior[index])require.cache[id]=prior[index];else delete require.cache[id];}
  if(oldDir===undefined)delete process.env.SMM_MEDIA_DIR;else process.env.SMM_MEDIA_DIR=oldDir;
 }
});
