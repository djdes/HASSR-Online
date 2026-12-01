import assert from "node:assert/strict";
import { test } from "node:test";
import { encryptPlatformConfig, decryptPlatformConfig, platformConnectionSummary, type PlatformDraft, type PlatformFetch, type VkConfig, type InstagramConfig } from "./platform-config.server";
import { publishVkPost, validateVkDraft, verifyVkConnection, editVkPost, deleteVkPost, uploadVkVideo, assertVkVideosReady } from "./platform-vk.server";
import { createInstagramContainer, publishInstagramContainer, verifyInstagramConnection, validateInstagramDraft, editInstagramPost, deleteInstagramPost } from "./platform-instagram.server";

const vk: VkConfig = { platform:"vk",groupId:"123",accessToken:"test-secret-vk",apiVersion:"5.199" };
const ig: InstagramConfig = { platform:"instagram",userId:"123",accessToken:"test-secret-ig",login:"instagram",apiVersion:"v27.0" };
const image = () => ({ bytes:new Uint8Array([255,216,255,1]),mimeType:"image/jpeg",width:1080,height:1080,publicUrl:"https://cdn.example.com/photo.jpg" });
const video=()=>({bytes:new Uint8Array([0,0,0,20,102,116,121,112,105,115,111,109]),mimeType:"video/mp4",publicUrl:"https://cdn.example.com/video.mp4"});
const draft = (): PlatformDraft => ({ text:"Publication",images:[image()] });
type Call = { url: string; init: RequestInit };
function mock(responses: unknown[]) {
  const calls: Call[] = [];
  const fetcher: PlatformFetch = async (input,init) => { calls.push({ url:String(input),init:init! }); assert.ok(responses.length,"unexpected API call"); return new Response(JSON.stringify(responses.shift()),{ status:200 }); };
  return { calls,fetcher };
}
test("VK uploads MP4 without wallpost then waits for readiness before attaching",async()=>{
  const m=mock([{response:{upload_url:"https://upload.vk.com/video",owner_id:-123,video_id:456}},{owner_id:-123,video_id:456},{response:{items:[{processing:1}]}},{response:{items:[{files:{mp4_720:"https://cdn.example.com/ready.mp4"}}]}},{response:{post_id:9}}]);
  const attachment=await uploadVkVideo(vk,video(),m.fetcher);assert.equal(attachment,"video-123_456");
  assert.equal((m.calls[0].init.body as URLSearchParams).get("wallpost"),"0");
  await assert.rejects(()=>assertVkVideosReady(vk,[attachment],m.fetcher),/media_processing/);
  await assertVkVideosReady(vk,[attachment],m.fetcher);
  await publishVkPost(vk,{text:"Video",images:[],videos:[video()]},"stable-video-key",m.fetcher,[attachment]);
  assert.equal((m.calls.at(-1)!.init.body as URLSearchParams).get("attachments"),attachment);
});
test("Instagram creates Reels and resumes mixed carousel children without recreation",async()=>{
  const single=mock([{id:"200"}]);
  assert.equal(await createInstagramContainer(ig,{text:"Reel",images:[],videos:[video()]},{fetcher:single.fetcher,checkLink:async url=>({url,ok:true,reviewRequired:false})}),"200");
  assert.equal((single.calls[0].init.body as URLSearchParams).get("media_type"),"REELS");
  let persisted:string[]=[];
  const first=mock([{id:"201"},{id:"202"},{status_code:"IN_PROGRESS"}]);
  const content={text:"Mixed",images:[image()],videos:[video()]};
  await assert.rejects(()=>createInstagramContainer(ig,content,{fetcher:first.fetcher,checkLink:async url=>({url,ok:true,reviewRequired:false}),onChildren:async ids=>{persisted=ids;}}),/container_in_progress/);
  assert.deepEqual(persisted,["201","202"]);
  const resume=mock([{status_code:"FINISHED"},{status_code:"FINISHED"},{id:"203"}]);
  assert.equal(await createInstagramContainer(ig,content,{fetcher:resume.fetcher,existingChildren:persisted,checkLink:async url=>({url,ok:true,reviewRequired:false})}),"203");
  assert.equal(resume.calls.filter(c=>c.init.method==="POST").length,1);
  assert.equal((resume.calls.at(-1)!.init.body as URLSearchParams).get("media_type"),"CAROUSEL");
});
test("encrypted config never exposes token in summaries, tamper reports disconnected", () => {
  const previous = process.env.INTEGRATION_KEY_SECRET;
  process.env.INTEGRATION_KEY_SECRET = "mock-only-encryption-secret-123456";
  try {
    const encrypted = encryptPlatformConfig(vk);
    assert.ok(!encrypted.includes(vk.accessToken)); assert.deepEqual(decryptPlatformConfig(encrypted),vk);
    assert.deepEqual(platformConnectionSummary(encrypted),{ configured:true,platform:"vk",accountId:"123" });
    assert.equal(platformConnectionSummary("invalid").configured,false); assert.equal(platformConnectionSummary().configured,false);
    assert.throws(() => encryptPlatformConfig({ ...vk,groupId:"-123" }));
  } finally { if (previous === undefined) delete process.env.INTEGRATION_KEY_SECRET; else process.env.INTEGRATION_KEY_SECRET = previous; }
});
test("platform-specific formats, media count, dimensions and controls reject before sending", () => {
  validateVkDraft(draft()); validateInstagramDraft(draft());
  for (const key of ["silent","pin","protect","disablePreview","poll","audio","video"] as const) {
    assert.throws(() => validateVkDraft({ ...draft(),[key]:true })); assert.throws(() => validateInstagramDraft({ ...draft(),[key]:true }));
  }
  assert.throws(() => validateInstagramDraft({ ...draft(),images:[] }));
  assert.throws(() => validateInstagramDraft({ ...draft(),text:"x".repeat(2201) }));
  assert.throws(() => validateInstagramDraft({ ...draft(),images:[{ ...image(),mimeType:"image/png" }] }));
  assert.throws(() => validateInstagramDraft({ ...draft(),images:[{ ...image(),width:3000 }] }));
  assert.throws(() => validateInstagramDraft({ ...draft(),images:[{ ...image(),publicUrl:"http://localhost/a.jpg" }] }));
  assert.throws(() => validateVkDraft({ ...draft(),images:Array.from({length:11},image) }));
  assert.throws(() => validateVkDraft({ ...draft(),images:[{ ...image(),bytes:new Uint8Array([1,2,3]) }] }));
  assert.throws(() => validateVkDraft({ ...draft(),buttonUrl:"https://example.com" }));
});
test("VK upload -> save -> publish uses negative community owner and stable dedupe key", async () => {
  const api = mock([{response:{upload_url:"https://pu.vk.com/upload"}},{server:1,photo:"[]photo",hash:"hash"},{response:[{owner_id:-123,id:45}]},{response:{post_id:67}}]);
  assert.deepEqual(await publishVkPost(vk,draft(),"delivery-1",api.fetcher),{ messageId:"67",url:"https://vk.com/wall-123_67" });
  assert.ok(api.calls[1].init.body instanceof FormData);
  const params = api.calls[3].init.body as URLSearchParams;
  assert.equal(params.get("owner_id"),"-123"); assert.equal(params.get("attachments"),"photo-123_45"); assert.equal(params.get("access_token"),vk.accessToken);
  const second = mock([{response:{post_id:67}}]);
  await publishVkPost(vk,{text:"Text",images:[]},"delivery-1",second.fetcher);
  assert.equal((second.calls[0].init.body as URLSearchParams).get("guid"),params.get("guid"));
});
test("VK malicious upload destination/API error cannot leak tokens or silently succeed", async () => {
  const malicious = mock([{response:{upload_url:"https://127.0.0.1/upload"}}]);
  await assert.rejects(publishVkPost(vk,draft(),"key",malicious.fetcher)); assert.equal(malicious.calls.length,1);
  const denied = mock([{error:{error_code:15,error_msg:`secret=${vk.accessToken}`}}]);
  await assert.rejects(publishVkPost(vk,{text:"Text",images:[]},"key",denied.fetcher), error => error instanceof Error && error.message === "vk:15");
});
test("VK connection and caption edit/delete are real requests with permissions checked", async () => {
  const api = mock([{response:8196},{response:{groups:[{id:123,name:"Group",can_post:1}]}},{response:{items:[{attachments:[{type:"photo",photo:{owner_id:-123,id:45}}]}]}},{response:1},{response:1}]);
  assert.deepEqual(await verifyVkConnection(vk,api.fetcher),{id:"123",name:"Group"});
  await editVkPost(vk,"67","Edited",api.fetcher); await deleteVkPost(vk,"67",api.fetcher);
  assert.ok(api.calls[2].url.endsWith("wall.getById")); assert.ok(api.calls[3].url.endsWith("wall.edit")); assert.ok(api.calls[4].url.endsWith("wall.delete"));
  assert.equal((api.calls[3].init.body as URLSearchParams).get("attachments"),"photo-123_45");
  await assert.rejects(verifyVkConnection(vk,mock([{response:8196},{response:{groups:[{id:123,name:"Group",can_post:0}]}}]).fetcher));
  await assert.rejects(verifyVkConnection(vk,mock([{response:4}]).fetcher));
});
test("Instagram creates public JPEG carousel, then separately checks status and publishes stored ID", async () => {
  const api = mock([{id:"101"},{id:"102"},{status_code:"FINISHED"},{status_code:"FINISHED"},{id:"103"},{status_code:"FINISHED"},{id:"104"}]);
  const checks: string[] = [];
  const container = await createInstagramContainer(ig,{...draft(),images:[image(),image()]},{fetcher:api.fetcher,checkLink:async url => { checks.push(url); return {url,ok:true,reviewRequired:false}; }});
  assert.equal(container,"103"); assert.equal(api.calls.length,5); assert.equal(checks.length,2);
  assert.equal((api.calls[4].init.body as URLSearchParams).get("children"),"101,102");
  assert.deepEqual(await publishInstagramContainer(ig,container,api.fetcher),{messageId:"104"});
  assert.equal((api.calls[6].init.body as URLSearchParams).get("creation_id"),"103");
  for (const call of api.calls) { assert.ok(call.url.startsWith("https://graph.instagram.com/v27.0/")); assert.ok(!call.url.includes(ig.accessToken)); assert.equal(call.init.redirect,"error"); }
});
test("Instagram pending/published/error containers never call media_publish or recreate container", async () => {
  for (const status of ["IN_PROGRESS","PUBLISHED","ERROR","EXPIRED"]) {
    const api = mock([{status_code:status}]);
    await assert.rejects(publishInstagramContainer(ig,"103",api.fetcher)); assert.equal(api.calls.length,1);
  }
  assert.throws(editInstagramPost); assert.throws(deleteInstagramPost);
});
test("uncertain Instagram publication failures retain explicit review state and redact remote messages", async () => {
  let calls = 0;
  const network: PlatformFetch = async () => { if (++calls === 1) return new Response(JSON.stringify({status_code:"FINISHED"})); throw new Error(`URL includes ${ig.accessToken}`); };
  await assert.rejects(publishInstagramContainer(ig,"103",network), error => error instanceof Error && "uncertain" in error && error.uncertain === true && !error.message.includes(ig.accessToken));
  assert.equal(calls,2);
  const remote: PlatformFetch = async () => ++calls === 3 ? new Response(JSON.stringify({status_code:"FINISHED"})) : new Response(JSON.stringify({error:{code:2,message:ig.accessToken}}),{status:500});
  await assert.rejects(publishInstagramContainer(ig,"103",remote), error => error instanceof Error && "uncertain" in error && error.uncertain === true && error.message === "instagram:2");
});
test("Instagram inaccessible media blocks before any API call; connection probe checks publishing scope", async () => {
  const api = mock([]);
  await assert.rejects(createInstagramContainer(ig,draft(),{fetcher:api.fetcher,checkLink:async url=>({url,ok:false,error:"timeout",reviewRequired:true})})); assert.equal(api.calls.length,0);
  const probe = mock([{id:"123",username:"professional"},{data:[{quota_usage:0}]}]);
  assert.deepEqual(await verifyInstagramConnection({...ig,login:"facebook"},probe.fetcher),{id:"123",name:"professional"});
  assert.ok(probe.calls[1].url.includes("graph.facebook.com")); assert.ok(probe.calls[1].url.includes("content_publishing_limit"));
});
