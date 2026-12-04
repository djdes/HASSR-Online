import assert from "node:assert/strict";
import test from "node:test";

import {
  ABOUT_MAX,
  DEFAULT_INDIVIDUAL_TIERS,
  INCLUDED_ITEM_MAX,
  INCLUDED_MAX_ITEMS,
  MAX_INDIVIDUAL_TIERS,
  PREMIUM_INCLUDED_DEFAULT,
  includedDraftError,
  individualDraftError,
  normalizeIncluded,
  normalizeIndividual,
  proposalAboutDefault,
  tierDiscountPercent,
  tierRangeLabel,
  type ProposalTier,
} from "./individual";

const tiers = (...rows: Array<[number, number]>): ProposalTier[] => rows.map(([from, priceRub]) => ({ from, priceRub }));

test("owner's example is the default grid: 1/50/100/150 objects → 2 299/1 799/1 499/1 299 ₽", () => {
  assert.deepEqual(DEFAULT_INDIVIDUAL_TIERS, tiers([1, 2299], [50, 1799], [100, 1499], [150, 1299]));
  assert.equal(MAX_INDIVIDUAL_TIERS, 6);
  assert.equal(individualDraftError(DEFAULT_INDIVIDUAL_TIERS), null);
});

test("price limits: 1 and 1 000 000 ₽ per object are valid", () => {
  assert.equal(individualDraftError(tiers([1, 1])), null);
  assert.equal(individualDraftError(tiers([1, 1_000_000])), null);
});

test("draft errors: empty, too many rows, first row not from 1, starts not increasing, bad price", () => {
  assert.equal(individualDraftError([]), "empty");
  const seven = Array.from({ length: 7 }, (_, i) => ({ from: i * 10 + 1, priceRub: 1000 }));
  assert.equal(individualDraftError(seven), "count");
  assert.equal(individualDraftError(tiers([2, 2299])), "first");
  assert.equal(individualDraftError(tiers([1, 2299], [50, 1799], [50, 1499])), "order");
  assert.equal(individualDraftError(tiers([1, 2299], [Number.NaN, 1799])), "order");
  assert.equal(individualDraftError(tiers([1, 2299], [10_000, 1799])), "order");
  assert.equal(individualDraftError(tiers([1, 2299], [50, 0])), "price");
  assert.equal(individualDraftError(tiers([1, Number.NaN])), "price");
  assert.equal(individualDraftError(tiers([1, 1_000_001])), "price");
  assert.equal(individualDraftError(tiers([1, 1999.5])), "price");
});

test("normalizeIndividual keeps a valid grid and its cycle, rejects every invalid one", () => {
  assert.deepEqual(normalizeIndividual({ cycle: "year", tiers: DEFAULT_INDIVIDUAL_TIERS }), { cycle: "year", tiers: [...DEFAULT_INDIVIDUAL_TIERS] });
  assert.equal(normalizeIndividual({ cycle: "weekly", tiers: DEFAULT_INDIVIDUAL_TIERS })?.cycle, "month");
  assert.equal(normalizeIndividual({ tiers: [] }), null);
  assert.equal(normalizeIndividual({ tiers: tiers([2, 2299]) }), null);
  assert.equal(normalizeIndividual({ tiers: tiers([1, 2299], [1, 1799]) }), null);
  assert.equal(normalizeIndividual({ tiers: tiers([1, 0]) }), null);
  assert.equal(normalizeIndividual({ tiers: "1-50" }), null);
  assert.equal(normalizeIndividual(null), null);
  assert.equal(normalizeIndividual("grid"), null);
});

test("range labels do not overlap: 1–49, 50–99, 100–149, 150 и более", () => {
  const labels = DEFAULT_INDIVIDUAL_TIERS.map((_, i) => tierRangeLabel(DEFAULT_INDIVIDUAL_TIERS, i));
  assert.deepEqual(labels, ["1–49", "50–99", "100–149", "150 и более"]);
  assert.equal(tierRangeLabel(tiers([1, 2299], [2, 1799]), 0), "1");
  assert.equal(tierRangeLabel(tiers([1, 2299]), 0), "1 и более");
});

test("discount from the base price, rounded; none when the price is not below the base", () => {
  const prices = DEFAULT_INDIVIDUAL_TIERS.map((tier) => tier.priceRub);
  assert.deepEqual(prices.map((price) => tierDiscountPercent(price, 4990)), [54, 64, 70, 74]);
  assert.deepEqual(prices.map((price) => tierDiscountPercent(price, 3990)), [42, 55, 62, 67]);
  assert.equal(tierDiscountPercent(2299, 1990), null);
  assert.equal(tierDiscountPercent(1990, 1990), null);
  assert.equal(tierDiscountPercent(1000, 0), null);
  // Меньше половины процента — «−0 %» на листе не пишем: цена без скидки.
  assert.equal(tierDiscountPercent(4980, 4990), null);
});

test("intro text: food spheres speak of production and HACCP, the rest do not", () => {
  const food = proposalAboutDefault(true);
  const other = proposalAboutDefault(false);
  assert.match(food, /производства/);
  assert.match(food, /ХАССП/);
  assert.doesNotMatch(other, /производств|ХАССП/);
  for (const text of [food, other]) assert.ok(text.length <= ABOUT_MAX, `${text.length} > ${ABOUT_MAX}`);
});

test("Premium list: the owner's six points, short, no forbidden word and no «we won't go lower»", () => {
  assert.equal(PREMIUM_INCLUDED_DEFAULT.length, 6);
  for (const item of PREMIUM_INCLUDED_DEFAULT) assert.ok(item.length <= INCLUDED_ITEM_MAX, `${item.length}: ${item}`);
  const joined = PREMIUM_INCLUDED_DEFAULT.join(" ");
  for (const needle of [/ППК по принципам ХАССП/, /договоров и актов/, /медицинских книжек/, /рядовым сотрудникам/, /нестабильном интернете/, /MAX/, /белых списках/, /реестре российского ПО/]) {
    assert.match(joined, needle);
  }
  assert.doesNotMatch(joined.toLowerCase(), /бланк/);
  assert.doesNotMatch(joined, /ниже\s+не/i);
  assert.equal(includedDraftError(PREMIUM_INCLUDED_DEFAULT), null);
});

test("custom Premium list: limits and normalization", () => {
  assert.equal(INCLUDED_MAX_ITEMS, 7);
  assert.equal(includedDraftError(Array.from({ length: 8 }, (_, i) => `Пункт ${i + 1}`)), "count");
  assert.equal(includedDraftError(["я".repeat(161)]), "length");
  assert.deepEqual(normalizeIncluded(["  Первый  ", "", "   ", "Второй"]), ["Первый", "Второй"]);
  assert.equal(normalizeIncluded(["", "  "]), null);
  assert.equal(normalizeIncluded(["я".repeat(161)]), null);
  assert.equal(normalizeIncluded("Первый"), null);
  assert.equal(normalizeIncluded([1, 2]), null);
});
