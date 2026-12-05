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
  individualNetworkLine,
  individualNetworkTotals,
  individualObjectsValid,
  individualPeriodRub,
  individualPointPriceRub,
  individualTierFor,
  normalizeIncluded,
  normalizeIndividual,
  normalizeIndividualPrices,
  proposalAboutDefault,
  tierDiscountPercent,
  tierRangeLabel,
  type ProposalTier,
} from "./individual";
import { formatProposalRub as rub } from "./price";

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

const DEFAULT = [...DEFAULT_INDIVIDUAL_TIERS];

test("network row: the row whose start is the largest one not above the count", () => {
  const from = (count: number) => individualTierFor(DEFAULT, count).from;
  assert.equal(from(1), 1);
  assert.equal(from(49), 1);
  assert.equal(from(50), 50);
  assert.equal(from(99), 50);
  assert.equal(from(120), 100);
  assert.equal(from(150), 150);
  assert.equal(from(9999), 150);
  assert.equal(individualPointPriceRub(DEFAULT, 49), 2299);
  assert.equal(individualPointPriceRub(DEFAULT, 120), 1499);
});

test("network line: the owner's 120 objects — before, after and saving per month", () => {
  assert.equal(
    individualNetworkLine({ cycle: "month", tiers: DEFAULT, objects: 120 }, 4990),
    `Для 120 объектов: было ${rub(598800)} в месяц, стало ${rub(179880)}, экономия ${rub(418920)}.`,
  );
  assert.equal(
    individualNetworkLine({ cycle: "month", tiers: DEFAULT, objects: 1 }, 4990),
    `Для 1 объекта: было ${rub(4990)} в месяц, стало ${rub(2299)}, экономия ${rub(2691)}.`,
  );
  assert.equal(
    individualNetworkLine({ cycle: "month", tiers: DEFAULT, objects: 21 }, 4990),
    `Для 21 объекта: было ${rub(104790)} в месяц, стало ${rub(48279)}, экономия ${rub(56511)}.`,
  );
  assert.equal(individualNetworkLine({ cycle: "month", tiers: tiers([1, 5000]), objects: 10 }, 4990), `Для 10 объектов: ${rub(50000)} в месяц.`);
  assert.equal(individualNetworkLine({ cycle: "month", tiers: DEFAULT }, 4990), null);
  assert.equal(individualNetworkLine({ cycle: "month", tiers: DEFAULT, objects: null }, 4990), null);
});

test("network totals as numbers: the same before and after as the line", () => {
  assert.deepEqual(individualNetworkTotals({ cycle: "month", tiers: DEFAULT, objects: 120 }, 4990), { objects: 120, beforeRub: 598800, afterRub: 179880 });
  assert.deepEqual(individualNetworkTotals({ cycle: "month", tiers: DEFAULT, objects: 1 }, 4990), { objects: 1, beforeRub: 4990, afterRub: 2299 });
  // Цена не ниже прайса — числа как есть, без «экономии».
  assert.deepEqual(individualNetworkTotals({ cycle: "month", tiers: tiers([1, 5000]), objects: 10 }, 4990), { objects: 10, beforeRub: 49900, afterRub: 50000 });
  assert.equal(individualNetworkTotals({ cycle: "month", tiers: DEFAULT }, 4990), null);
  assert.equal(individualNetworkTotals({ cycle: "month", tiers: DEFAULT, objects: null }, 4990), null);
  assert.equal(individualNetworkTotals({ cycle: "month", tiers: DEFAULT, objects: 0 }, 4990), null);
});

test("objects: whole number from 1 to 9 999; an invalid value is dropped, the prices stay", () => {
  assert.equal(individualObjectsValid(1), true);
  assert.equal(individualObjectsValid(9999), true);
  for (const bad of [0, 10000, 2.5, "120", null, undefined, Number.NaN]) assert.equal(individualObjectsValid(bad), false, String(bad));
  assert.equal(normalizeIndividual({ cycle: "month", tiers: DEFAULT, objects: 120 })?.objects, 120);
  for (const bad of [0, 10000, 2.5, "120"]) {
    const value = normalizeIndividual({ cycle: "month", tiers: DEFAULT, objects: bad });
    assert.deepEqual(value?.tiers, DEFAULT, String(bad));
    assert.equal(value?.objects, undefined, String(bad));
  }
});

test("stored KP prices for the invoice: valid shape only", () => {
  const stored = { plan: "premium", cycle: "month", tiers: DEFAULT, objects: 120, sentAt: "2026-12-04T10:00:00.000Z", sentBy: "Анна" };
  assert.deepEqual(normalizeIndividualPrices(stored), stored);
  assert.deepEqual(normalizeIndividualPrices({ ...stored, objects: 0, sentBy: null }), { ...stored, objects: null, sentBy: null });
  for (const bad of [
    null,
    "x",
    { ...stored, plan: "gold" },
    { ...stored, cycle: "week" },
    { ...stored, tiers: [] },
    { ...stored, tiers: tiers([2, 100]) },
    { ...stored, sentAt: 5 },
    { ...stored, sentAt: "вчера" },
  ]) {
    assert.equal(normalizeIndividualPrices(bad), null, JSON.stringify(bad));
  }
});

test("period price at the stored prices: per-point price × points × months", () => {
  assert.equal(individualPeriodRub({ cycle: "month", tiers: DEFAULT }, 120), 179880);
  assert.equal(individualPeriodRub({ cycle: "year", tiers: DEFAULT }, 150), 1299 * 150 * 12);
  assert.equal(individualPeriodRub({ cycle: "month", tiers: DEFAULT }, 1), 2299);
});
