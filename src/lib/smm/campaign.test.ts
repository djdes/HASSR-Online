import { test } from "node:test";
import assert from "node:assert/strict";
import { advanceCampaignSlot, campaignSchema, campaignSlots, calendarRange, moscowBoundary, parseCampaignDraft, type CampaignSlot } from "./campaign";

const schedule = { start: "2027-01-01", end: "2027-01-31", weekdays: [1, 3, 5], times: ["00:00", "23:59"] };
test("slots use Moscow weekdays and stay ordered across UTC day boundaries", () => {
  const slots = campaignSlots(schedule, new Date("2026-01-01"));
  assert.equal(slots[0].at, "2026-12-31T21:00:00.000Z");
  assert.equal(slots[1].at, "2027-01-01T20:59:00.000Z");
  assert.ok(slots.every(s => s.status === "pending"));
  assert.deepEqual(slots.map(s => s.at), slots.map(s => s.at).sort());
});
test("duplicate times are collapsed, past slots excluded, cap refuses truncation", () => {
  const slots = campaignSlots({ ...schedule, end: "2027-01-01", times: ["00:00", "00:00", "23:59"] }, new Date("2027-01-01T00:00:00Z"));
  assert.equal(slots.length, 1);
  assert.equal(slots[0].at, "2027-01-01T20:59:00.000Z");
  assert.throws(() => campaignSlots({ ...schedule, weekdays: [0, 1, 2, 3, 4, 5, 6] }, new Date("2026-01-01")), /40/);
});
test("invalid dates, inverted ranges, excessive ranges and empty future plans fail", () => {
  assert.throws(() => moscowBoundary("2027-02-30"));
  assert.throws(() => campaignSlots({ ...schedule, end: "2026-12-01" }));
  assert.throws(() => campaignSlots({ ...schedule, end: "2029-01-01" }));
  assert.throws(() => campaignSlots(schedule, new Date("2030-01-01")));
});
test("calendar includes the whole last Moscow day, without leaking next day", () => {
  const range = calendarRange("2027-02-01", "2027-02-28");
  assert.equal(range.gte.toISOString(), "2027-01-31T21:00:00.000Z");
  assert.equal(range.lt.toISOString(), "2027-02-28T21:00:00.000Z");
  assert.throws(() => calendarRange("2027-02-28", "2027-02-01"));
});
test("campaign input validates Moscow times and deduplicates selected channels", () => {
  const input = { ...schedule, name: "Campaign", brief: "A sufficiently long brief", channelIds: ["a", "a"] };
  assert.deepEqual(campaignSchema.parse(input).channelIds, ["a"]);
  assert.equal(campaignSchema.safeParse({ ...input, times: ["24:00"] }).success, false);
  assert.equal(campaignSchema.safeParse({ ...input, weekdays: [7] }).success, false);
});
test("AI campaign results require coordinated email, rubric and safe CTA protocol", () => {
  const draft = { text: "A sufficiently long post", title: "Title", rubric: "practice", buttonText: "Open", buttonUrl: "https://wesetup.ru", email: { subject: "Subject", body: "A sufficiently long email draft" } };
  assert.equal(parseCampaignDraft(`\`\`\`json\n${JSON.stringify(draft)}\n\`\`\``).email.subject, "Subject");
  assert.throws(() => parseCampaignDraft(JSON.stringify({ ...draft, email: null })));
  assert.throws(() => parseCampaignDraft(JSON.stringify({ ...draft, buttonUrl: "javascript:alert(1)" })));
});
test("persisted dispatcher job resumes after reload and completed slot cannot create duplicates", async () => {
  let starts = 0, saves = 0;
  const operations = {
    start: async () => { starts++; return "job-fixture"; },
    read: async (id: string) => { assert.equal(id, "job-fixture"); return { status: "succeeded", error: null, text: JSON.stringify({ text: "A sufficiently long post", title: "Title", rubric: "practice", email: { subject: "Subject", body: "A coordinated email draft" } }) }; },
    save: async () => { saves++; return ["post-a", "post-b"]; },
  };
  let slot: CampaignSlot = { at: "2027-01-01T10:00:00Z", status: "pending" };
  await advanceCampaignSlot(slot, operations);
  assert.equal(starts, 1); assert.equal(saves, 0); assert.equal(slot.status, "queued");
  slot = JSON.parse(JSON.stringify(slot));
  await advanceCampaignSlot(slot, operations);
  assert.equal(starts, 1); assert.equal(saves, 1); assert.equal(slot.status, "done");
  assert.deepEqual(slot.postIds, ["post-a", "post-b"]); assert.equal(slot.email?.subject, "Subject");
  await advanceCampaignSlot(slot, operations);
  assert.equal(saves, 1);
});
test("dispatcher failure is durable and never creates posts or silently falls back", async () => {
  const slot: CampaignSlot = { at: "2027-01-01T10:00:00Z", status: "queued", jobId: "job-fixture" };
  await advanceCampaignSlot(slot, { start: async () => { throw new Error("must not restart"); }, read: async () => ({ status: "failed", text: null, error: "Usage limit" }), save: async () => { throw new Error("must not create"); } });
  assert.equal(slot.status, "failed"); assert.equal(slot.error, "Usage limit"); assert.equal(slot.postIds, undefined);
});
