import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { fnvUnit, innerBand, realisticReading, smoothDailyNoise } from "./autofill-values";

function days(from: string, count: number): string[] {
  const start = Date.parse(`${from}T00:00:00.000Z`);
  return Array.from({ length: count }, (_, i) => new Date(start + i * 86_400_000).toISOString().slice(0, 10));
}

describe("realisticReading", () => {
  it("холодильник +2…+6: только +3…+5, никогда на границе", () => {
    for (const day of days("2026-11-01", 120)) {
      for (const slot of [0, 1, 2]) {
        const value = realisticReading({ min: 2, max: 6, seedKey: "fridge-1", dateKey: day, slotIndex: slot });
        assert.ok(value !== null && value >= 3 && value <= 5, `${day}/${slot}: ${value}`);
      }
    }
  });

  it("морозильник −25…−18: не −25 и не −18", () => {
    for (const day of days("2026-11-01", 120)) {
      const value = realisticReading({ min: -25, max: -18, seedKey: "freezer", dateKey: day });
      assert.ok(value !== null && value > -25 && value < -18, `${day}: ${value}`);
    }
  });

  it("склад 18–25 °C с десятыми: с запасом от границ", () => {
    for (const day of days("2026-11-01", 60)) {
      const value = realisticReading({ min: 18, max: 25, seedKey: "room:t", dateKey: day, decimals: 1 })!;
      assert.ok(value >= 19 && value <= 24, `${day}: ${value}`);
      assert.equal(Math.round(value * 10) / 10, value);
    }
  });

  it("соседние дни близки: шаг не больше половины полосы", () => {
    const series = days("2026-11-01", 60).map((day) =>
      realisticReading({ min: -25, max: -18, seedKey: "freezer-2", dateKey: day, decimals: 1 })!
    );
    const [lo, hi] = innerBand(-25, -18, 1);
    for (let i = 1; i < series.length; i += 1) {
      assert.ok(Math.abs(series[i] - series[i - 1]) <= (hi - lo) / 2, `${i}: ${series[i - 1]} → ${series[i]}`);
    }
  });

  it("детерминированно и разное у разных приборов", () => {
    const a = realisticReading({ min: 18, max: 25, seedKey: "a", dateKey: "2026-11-20", decimals: 1 });
    assert.equal(a, realisticReading({ min: 18, max: 25, seedKey: "a", dateKey: "2026-11-20", decimals: 1 }));
    const values = new Set(
      ["a", "b", "c", "d", "e", "f"].map((key) =>
        realisticReading({ min: 18, max: 25, seedKey: key, dateKey: "2026-11-20", decimals: 1 })
      )
    );
    assert.ok(values.size > 1);
  });

  it("без нормы — как раньше", () => {
    assert.equal(realisticReading({ min: null, max: null, seedKey: "x", dateKey: "2026-11-01" }), null);
    assert.equal(realisticReading({ min: 4, max: null, seedKey: "x", dateKey: "2026-11-01" }), 4);
    assert.equal(realisticReading({ min: 4, max: 4, seedKey: "x", dateKey: "2026-11-01" }), 4);
  });

  it("шум и хеш в [0, 1]", () => {
    for (const day of days("2026-01-01", 40)) {
      const n = smoothDailyNoise("k", day);
      assert.ok(n >= 0 && n <= 1);
    }
    assert.ok(fnvUnit("abc") >= 0 && fnvUnit("abc") <= 1);
    assert.notEqual(fnvUnit("2026-11-01:a"), fnvUnit("2026-11-02:a"));
  });
});
