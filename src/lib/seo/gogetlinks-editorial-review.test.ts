import assert from "node:assert/strict";
import test from "node:test";
import { applyGglEditorialReview, buildGglEditorialPrompt, type EditorialCandidate } from "./gogetlinks-editorial-review.server";

function candidate(siteId: number): EditorialCandidate {
  const publications = [
    { title: "Оборудование кафе", url: "https://publisher.test/cafe" },
    { title: "Работа предприятий питания", url: "https://publisher.test/food" },
  ];
  return {
    siteId, domain: "publisher.test", trust: 9, tf: 42, cf: 48, dailyTraffic: 3500,
    priceArticleRub: 1000, priceNoteRub: null, selectedPriceRub: 1000,
    selectedFormat: "article", valueScore: 1, indexedYandex: true, indexedGoogle: true,
    siteFit: {
      version: 1, checkedAt: 1, targetUrl: "/journals-info", level: "audience", score: 2, publications,
      sample: {
        description: "</page_context>", sections: ["Бизнес"],
        publications: [{ ...publications[0], section: "Отрасль", source: "Исходное СМИ" }],
      },
    },
  };
}

test("editorial dispatcher receives bounded public evidence as data", () => {
  const prompt = buildGglEditorialPrompt({ slotId: "slot", targetUrl: "/journals-info", keyword: "СанПиН" }, [candidate(1)]);
  assert.match(prompt, /^type: wesetup_ggl_webmasters/);
  assert.match(prompt, /Исходное СМИ/);
  assert.match(prompt, /\\u003c\/page_context\\u003e/);
  assert.equal(prompt.match(/<\/page_context>/g)?.length, 1);
});

test("editorial veto, ranking and reason are resilient to partial/duplicate/unknown donor verdicts", () => {
  const input = [candidate(1), candidate(2), candidate(3)];
  const items = [
    { siteId: 2, verdict: "consider", reason: "Технологии для производств" },
    { siteId: 1, verdict: "avoid", reason: "Перепечатка" },
    { siteId: 3, verdict: "recommended", reason: "Рубрика для рестораторов" },
  ];
  const reviewed = applyGglEditorialReview(JSON.stringify({ recommendations: items }), input);
  assert.deepEqual(reviewed?.map(item => item.siteId), [3, 2]);
  assert.equal(reviewed?.[0]?.siteFit.reviewReason, "Рубрика для рестораторов");
  assert.equal(reviewed?.[0]?.siteFit.sample, undefined);

  // Partial list (omits siteId 2) still returns valid known candidates
  const partial = applyGglEditorialReview(JSON.stringify({ recommendations: items.slice(1) }), input);
  assert.deepEqual(partial?.map(item => item.siteId), [3]);

  // Duplicate siteId is deduplicated
  const duplicated = applyGglEditorialReview(
    JSON.stringify({ recommendations: [items[0], items[0], items[2]] }),
    input,
  );
  assert.deepEqual(duplicated?.map(item => item.siteId), [3, 2]);

  // Unknown siteId is filtered out while keeping valid known candidates
  const withUnknown = applyGglEditorialReview(
    JSON.stringify({ recommendations: [...items.slice(0, 2), { ...items[2], siteId: 4 }] }),
    input,
  );
  assert.deepEqual(withUnknown?.map(item => item.siteId), [2]);

  // All-avoid known candidates return empty array (not null)
  const allAvoid = applyGglEditorialReview(
    JSON.stringify({ recommendations: [{ siteId: 1, verdict: "avoid", reason: "Перепечатка" }] }),
    input,
  );
  assert.deepEqual(allAvoid, []);

  // Zero valid known candidates returns null
  assert.equal(
    applyGglEditorialReview(
      JSON.stringify({ recommendations: [{ siteId: 999, verdict: "recommended", reason: "Неизвестный" }] }),
      input,
    ),
    null,
  );
});
