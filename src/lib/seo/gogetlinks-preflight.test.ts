import assert from "node:assert/strict";
import test from "node:test";
import { computeSlotPreflight, type PreflightInput } from "@/lib/seo/gogetlinks-preflight";

const targetUrl = "/journals-info/hygiene";
const anchor = "журнал гигиены";
const fit = {
  version: 1, targetUrl, checkedAt: Date.now(), level: "topic", score: 0.8,
  publications: [{ title: "a", url: "https://d.ru/a" }, { title: "b", url: "https://d.ru/b" }],
};

function input(over: Partial<PreflightInput> = {}, slotOver: Partial<PreflightInput["slot"]> = {}): PreflightInput {
  return {
    slot: {
      status: "pending_approval", donorSiteId: 7, donorDomain: "donor.ru", targetUrl, anchor,
      placementFormat: "article", maxPriceRub: 1500, estimatedPriceRub: 1200, donorMetricsJson: { siteFit: fit },
      ...slotOver,
    },
    article: { bodyHtml: `<p>Текст <a href="https://wesetup.ru${targetUrl}">${anchor}</a></p>` },
    availableRub: 5000,
    campaignState: "active",
    publishedElsewhere: null,
    donorBusy: false,
    donorBlacklisted: false,
    ...over,
  };
}

test("a complete slot is ready to buy", () => {
  const result = computeSlotPreflight(input());
  assert.equal(result.ready, true, JSON.stringify(result.checks.filter((c) => !c.ok)));
  assert.equal(result.priceRub, 1200);
});

test("already published text asks for a new article", () => {
  const result = computeSlotPreflight(input({ publishedElsewhere: { donorDomain: "posudaguide.ru" } }));
  assert.equal(result.ready, false);
  const failed = result.checks.find((c) => !c.ok);
  assert.equal(failed?.fix, "regenerate_article");
  assert.match(failed!.label, /posudaguide\.ru/);
});

test("a stale link is fine (fixed on send), a missing link is not", () => {
  const stale = computeSlotPreflight(input({ article: { bodyHtml: '<p><a href="https://wesetup.ru/other">старый</a></p>' } }));
  assert.equal(stale.ready, true);
  const missing = computeSlotPreflight(input({ article: { bodyHtml: "<p>без ссылки</p>" } }));
  assert.equal(missing.ready, false);
  assert.equal(missing.checks.find((c) => c.key === "article_link")?.fix, "open_article");
});

test("low balance, busy or blacklisted donor and no donor block the purchase", () => {
  assert.equal(computeSlotPreflight(input({ availableRub: 100 })).checks.find((c) => !c.ok)?.fix, "top_up");
  assert.equal(computeSlotPreflight(input({ donorBusy: true })).checks.find((c) => !c.ok)?.fix, "swap_donor");
  assert.equal(computeSlotPreflight(input({ donorBlacklisted: true })).ready, false);
  const empty = computeSlotPreflight(input({}, { donorSiteId: null, donorDomain: null }));
  assert.equal(empty.checks[0]?.fix, "pick_donor");
});

test("a note needs no article", () => {
  assert.equal(computeSlotPreflight(input({ article: null }, { placementFormat: "note" })).ready, true);
  assert.equal(computeSlotPreflight(input({ article: null })).ready, false);
});
