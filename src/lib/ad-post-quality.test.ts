import assert from "node:assert/strict";
import test from "node:test";
import { newAdDraft, adDraftSchema } from "./ad-studio";
import { analyzeAdPost, fixAdPost, readAdPostReview } from "./ad-post-quality";
import { AD_CAMPAIGN_POST_MARKDOWN } from "./ad-campaign";

test("full engine returns spam, sales, brand, checklist, readability and actual findings",()=>{
  const draft={...newAdDraft(),postText:"СРОЧНО!!! ХАЛЯВА!!! гарантия 100% результата!!! We Setup — лучший в мире!!!"};
  const report=analyzeAdPost(draft);
  assert.ok(report.spamIndex>0);assert.ok(report.items.length>15);
  assert.ok(report.items.some(i=>i.group==="brand" && i.status!=="ok"));
  assert.ok(report.items.some(i=>i.group==="checklist"));
  assert.ok(report.items.some(i=>i.group==="readability"));
  assert.ok(report.items.some(i=>i.marks?.length));
  assert.ok(report.fixes.length>0);
});
test("per-rule and bulk fixes only change full post, never Direct text or money",()=>{
  const draft={...newAdDraft(),postText:"We Setup!!! Попробуйте!!!",text:"Короткое объявление",title:"WeSetup"};
  const fixed=fixAdPost(draft,undefined,"replace-spelling");
  assert.ok(fixed.postText.includes("WeSetup"));assert.equal(fixed.text,draft.text);
  const all=fixAdPost(draft);
  assert.equal(all.text,draft.text);assert.equal(all.title,draft.title);assert.equal(all.weeklyBudget,draft.weeklyBudget);assert.equal(all.url,draft.url);
});
test("existing banner and actual button are included; unscheduled posts do not fabricate timing checks",()=>{
  const draft={...newAdDraft(),postText:AD_CAMPAIGN_POST_MARKDOWN,postImage:"existing" as const,postButtonText:"Перейти"};
  const r=analyzeAdPost(draft);
  assert.equal(r.items.find(i=>i.id==="image")?.status,"ok");
  assert.equal(r.items.find(i=>i.id==="button")?.status,"ok");
  assert.equal(r.items.some(i=>i.group==="schedule"),false);
  const duplicate=analyzeAdPost(draft,undefined,[{text:draft.postText,at:new Date()}]);
  assert.ok(duplicate.items.some(i=>i.id==="duplicate" && i.status!=="ok"));
});
test("old drafts get safe defaults and AI reviews require real numeric scores",()=>{
  const raw={...newAdDraft()} as Record<string,unknown>;delete raw.postText;delete raw.postButtonText;delete raw.postImage;
  const restored=adDraftSchema.parse(raw);assert.equal(restored.postText,"");assert.equal(restored.postImage,"none");
  assert.equal(readAdPostReview('{"text":"Вариант"}',"старый"),null);
  const review=readAdPostReview('{"tone":84,"offer":90,"notes":["Конкретнее"],"text":"Вариант"}',"исходный");
  assert.equal(review?.tone,84);assert.equal(review?.source,"исходный");
});
