import test from "node:test";
import assert from "node:assert/strict";
import { assertPublishPolicy, contentFingerprint } from "./publish-policy";
import { recurrenceDates } from "./recurrence";
import { detectMedia, pollSchema } from "./media";
import { bestHours } from "./reports";
const post={text:"Current content",images:[],approval:"none",forcedById:null,overrideHash:null,approvalHash:null};
test("quality unavailable/blocked and pending approvals cannot send",()=>{
  assert.throws(()=>assertPublishPolicy(post,null));assert.throws(()=>assertPublishPolicy(post,"block"));
  assert.throws(()=>assertPublishPolicy({...post,approval:"pending"},"ready"));
  assert.doesNotThrow(()=>assertPublishPolicy(post,"ready"));
});
test("override and approval bind content, buttons, polls, media and controls",()=>{
  const hash=contentFingerprint(post);
  const authorized={...post,forcedById:"root",overrideHash:hash,approval:"approved",approvalHash:hash};
  assert.doesNotThrow(()=>assertPublishPolicy(authorized,"block"));
  for(const delta of [{text:"Edited"},{buttonUrl:"https://example.com"},{media:[{path:"smm-media/abc.mp4",kind:"video"}]},{poll:{question:"New"}},{silent:true}])assert.throws(()=>assertPublishPolicy({...authorized,...delta},"block"));
});
test("JSONB key ordering cannot invalidate unchanged media/poll approval",()=>{
  assert.equal(contentFingerprint({...post,media:[{path:"smm-media/abcdefghijklmnop.mp4",kind:"video"}],poll:{question:"Q",options:["A","B"],quiz:false}}),contentFingerprint({...post,media:[{kind:"video",path:"smm-media/abcdefghijklmnop.mp4"}],poll:{quiz:false,options:["A","B"],question:"Q"}}));
});
test("finite recurrence keeps Moscow time, respects end and caps size",()=>{
  const dates=recurrenceDates(new Date("2026-12-01T10:00:00+03:00"),3,40,new Date("2026-12-10T23:59:59+03:00"));
  assert.deepEqual(dates.map(d=>d.toISOString()),["2026-12-04T07:00:00.000Z","2026-12-07T07:00:00.000Z","2026-12-10T07:00:00.000Z"]);
  assert.throws(()=>recurrenceDates(new Date(),0,1));assert.throws(()=>recurrenceDates(new Date(),1,41));
});
test("media signatures and quiz correctness are validated",()=>{
  assert.equal(detectMedia(new TextEncoder().encode("<script>bad</script>")),null);
  assert.equal(detectMedia(new Uint8Array([255,216,255]))?.kind,"image");
  assert.equal(pollSchema.safeParse({question:"Q",options:["A","B"],quiz:true,correctOption:2}).success,false);
  assert.equal(pollSchema.safeParse({question:"Q",options:["A","B"],quiz:true,correctOption:0}).success,true);
});
test("best-hour hint requires five real posts and twenty clicks",()=>{
  const p={sentAt:new Date("2026-12-01T07:00Z"),clicks:4};
  assert.deepEqual(bestHours(Array(4).fill(p)),[]);assert.equal(bestHours(Array(5).fill(p))[0].hour,10);
});
