import assert from "node:assert/strict";
import test from "node:test";
import { calendarPreview, groupCalendarPosts, monthCells } from "./calendar-layout";

test("month aligns Monday-first, including Sunday start and leap February", () => {
  const december = monthCells("2026-12-01", Array.from({length:31},(_,i)=>`2026-12-${String(i+1).padStart(2,"0")}`));
  assert.equal(december[0],null);assert.equal(december[1],"2026-12-01");assert.equal(december.length,35);assert.equal(december[31],"2026-12-31");
  const sunday = monthCells("2026-11-01",["2026-11-01"]);assert.equal(sunday[6],"2026-11-01");
  const leap = monthCells("2028-02-01",Array.from({length:29},(_,i)=>`2028-02-${String(i+1).padStart(2,"0")}`));assert.equal(leap.filter(Boolean).length,29);assert.equal(leap.length%7,0);
});

test("crossposts share a card without discarding channel actions or merging independent copies", () => {
  const posts=[{id:"tg",groupingId:"slot"},{id:"max",groupingId:"slot"},{id:"copy",groupingId:null},{id:"other",groupingId:"different"}];
  assert.deepEqual(groupCalendarPosts(posts),[[posts[0],posts[1]],[posts[2]],[posts[3]]]);
  assert.equal(calendarPreview("**Title**\n\nUseful *text*"),"Title Useful text");
});
