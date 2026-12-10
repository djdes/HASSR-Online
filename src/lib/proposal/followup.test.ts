import assert from "node:assert/strict";
import test from "node:test";

import { PROPOSAL_FOLLOWUP_KEY, needsProposalFollowup, proposalFollowupWindow } from "./followup";

/** «Перезвонить по КП» (2026-12-10): открыл 3–14 дней назад, не принял, не ответил, не оплатил. */

const NOW = new Date("2026-12-10T09:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
const base = { acceptedAt: null, revokedAt: null, newerProposal: false, repliedAfterOpen: false, paidAfterSend: false };

test("открыл 3 дня назад и молчит — задача; раньше 3 дней и старше 14 — нет", () => {
  assert.equal(needsProposalFollowup({ ...base, firstOpenedAt: daysAgo(3) }, NOW), true);
  assert.equal(needsProposalFollowup({ ...base, firstOpenedAt: daysAgo(10) }, NOW), true);
  assert.equal(needsProposalFollowup({ ...base, firstOpenedAt: daysAgo(2.9) }, NOW), false);
  assert.equal(needsProposalFollowup({ ...base, firstOpenedAt: daysAgo(15) }, NOW), false);
});

test("принял, ссылку отключили, ушло новое КП, ответил или оплатил — не звоним", () => {
  const opened = { ...base, firstOpenedAt: daysAgo(4) };
  assert.equal(needsProposalFollowup({ ...opened, acceptedAt: daysAgo(1) }, NOW), false);
  assert.equal(needsProposalFollowup({ ...opened, revokedAt: daysAgo(1) }, NOW), false);
  assert.equal(needsProposalFollowup({ ...opened, newerProposal: true }, NOW), false);
  assert.equal(needsProposalFollowup({ ...opened, repliedAfterOpen: true }, NOW), false);
  assert.equal(needsProposalFollowup({ ...opened, paidAfterSend: true }, NOW), false);
});

test("окно и ключ задачи — одна задача на ссылку", () => {
  const window = proposalFollowupWindow(NOW);
  assert.equal(window.to.toISOString(), daysAgo(3).toISOString());
  assert.equal(window.from.toISOString(), daysAgo(14).toISOString());
  assert.equal(PROPOSAL_FOLLOWUP_KEY("abc"), "kp:followup:abc");
});
