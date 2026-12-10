import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { REELS_FRAMES, REELS_TIMELINE, REELS_TIPS, accentParts, accentWords, reelsTip } from "@/lib/reels-tips";

describe("Фишка дня", () => {
  it("отрезки идут встык и дают ровно 10 секунд", () => {
    const parts = Object.values(REELS_TIMELINE);
    assert.equal(parts[0][0], 0);
    for (let i = 1; i < parts.length; i += 1) assert.equal(parts[i][0], parts[i - 1][1]);
    assert.equal(parts[parts.length - 1][1], REELS_FRAMES);
    assert.equal(REELS_FRAMES, 300);
  });

  it("у выпусков уникальные id и номера, хук короткий", () => {
    assert.equal(new Set(REELS_TIPS.map((tip) => tip.id)).size, REELS_TIPS.length);
    assert.equal(new Set(REELS_TIPS.map((tip) => tip.number)).size, REELS_TIPS.length);
    for (const tip of REELS_TIPS) {
      assert.ok(accentWords(tip.hook).length <= 6, `${tip.id}: хук длиннее 6 слов`);
      assert.ok(tip.caption.includes("wesetup.ru"), `${tip.id}: нет ссылки в подписи`);
    }
  });

  it("акцент в звёздочках", () => {
    assert.deepEqual(accentParts("за *10 секунд*"), [
      { text: "за ", accent: false },
      { text: "10 секунд", accent: true },
    ]);
    assert.deepEqual(accentWords("за *10 секунд*").map((w) => w.accent), [false, true, true]);
  });

  it("неизвестный выпуск — понятная ошибка", () => {
    assert.throws(() => reelsTip("nope"), /Нет выпуска/);
  });
});
