import assert from "node:assert/strict";
import test from "node:test";

import { needsRender, slidesHash } from "./render-hash";

const slides = [{ kind: "hook", heading: "A", bullets: ["x"] }, { kind: "cta", heading: "B" }];

test("slidesHash: не зависит от порядка ключей и от названия/описания", () => {
  const a = slidesHash({ slides });
  assert.equal(a, slidesHash({ slides: [{ heading: "A", bullets: ["x"], kind: "hook" }, { heading: "B", kind: "cta" }] }));
  assert.equal(a, slidesHash({ ...({ title: "other" } as object), slides }));
  assert.notEqual(a, slidesHash({ slides: [{ ...slides[0], heading: "A!" }, slides[1]] }));
  assert.equal(slidesHash(null), null);
});

test("needsRender: правка слайдов после рендера — да, иначе нет", () => {
  const rendered = slidesHash({ slides });
  assert.equal(needsRender({ slides }, rendered), false);
  assert.equal(needsRender({ slides: [{ ...slides[0], heading: "Новый" }, slides[1]] }, rendered), true);
  assert.equal(needsRender({ slides }, null), false, "нет хэша — не блокируем");
  assert.equal(needsRender(null, rendered), false);
});
