import assert from "node:assert/strict";
import test from "node:test";
import { videoPlansFrom } from "./facts";

const rates = { standard: { month: 100, year: 80 }, premium: { month: 200, year: 150 }, vip: { month: 900, year: 700 } };

test("недоступный тариф и период исключаются, цены из переданных", () => {
  const plans = videoPlansFrom({
    rates,
    available: { standard: { month: true, year: true }, premium: { month: true, year: false }, vip: { month: false, year: false } },
  });
  assert.deepEqual(plans.map((p) => p.name), ["Стандарт", "Премиум"]);
  assert.match(plans[0].price, /100 ₽.*80 ₽/);
  assert.doesNotMatch(plans[1].price, /150/);
});
