import assert from "node:assert/strict";
import test from "node:test";
import {
  bestPagePosition,
  buildRoiReport,
  computePositionDelta,
  isCountedRoiLink,
  parseRoiPosSnapshot,
  roiPageKey,
  type RoiOrderInput,
  type RoiPositionRow,
} from "@/lib/seo/gogetlinks-roi";

function order(partial: Partial<RoiOrderInput> & { id: string }): RoiOrderInput {
  return {
    gglReviewId: null,
    donorDomain: "donor.ru",
    targetUrl: "https://wesetup.ru/zhurnal-haccp",
    anchor: "журнал ХАССП",
    priceRub: 1000,
    status: "paid",
    publishedUrl: null,
    paidAt: null,
    createdAt: "2026-10-01T10:00:00.000Z",
    ...partial,
  };
}

test("computePositionDelta: positive means growth, null when any side is unknown", () => {
  assert.equal(computePositionDelta(17, 8), 9);
  assert.equal(computePositionDelta(8, 17), -9);
  assert.equal(computePositionDelta(5, 5), 0);
  assert.equal(computePositionDelta(null, 5), null);
  assert.equal(computePositionDelta(5, null), null);
  assert.equal(computePositionDelta(0, 5), null);
});

test("parseRoiPosSnapshot reads planner snapshot safely", () => {
  assert.deepEqual(parseRoiPosSnapshot({ yandexPos: 12, googlePos: "--" }), { yandex: 12, google: null });
  assert.deepEqual(parseRoiPosSnapshot({ yandexPos: "7", googlePos: 0 }), { yandex: 7, google: null });
  assert.deepEqual(parseRoiPosSnapshot(null), { yandex: null, google: null });
  assert.deepEqual(parseRoiPosSnapshot([1, 2]), { yandex: null, google: null });
});

test("isCountedRoiLink: paid or placed, never rejected/failed", () => {
  assert.equal(isCountedRoiLink({ status: "paid", publishedUrl: null }), true);
  assert.equal(isCountedRoiLink({ status: "on_check", publishedUrl: "https://d.ru/a" }), true);
  assert.equal(isCountedRoiLink({ status: "in_progress", publishedUrl: null }), false);
  assert.equal(isCountedRoiLink({ status: "rejected", publishedUrl: "https://d.ru/a" }), false);
  assert.equal(isCountedRoiLink({ status: "failed", publishedUrl: null }), false);
});

test("roiPageKey normalizes wesetup URLs and keeps foreign ones", () => {
  assert.deepEqual(roiPageKey("https://www.wesetup.ru/zhurnal-haccp/?utm=1"), {
    key: "/zhurnal-haccp",
    isWesetupPage: true,
  });
  assert.deepEqual(roiPageKey("/zhurnal-haccp"), { key: "/zhurnal-haccp", isWesetupPage: true });
  assert.equal(roiPageKey("https://other.ru/x").isWesetupPage, false);
});

test("bestPagePosition matches by relevant URL or keyword within a date window", () => {
  const rows: RoiPositionRow[] = [
    {
      phrase: "журнал хассп",
      byDate: {
        "2026-09-20": { position: 20, url: "https://wesetup.ru/zhurnal-haccp" },
        "2026-12-10": { position: 9, url: "https://wesetup.ru/zhurnal-haccp/" },
      },
    },
    {
      phrase: "Журнал ХАССП скачать",
      byDate: {
        "2026-12-10": { position: 4, url: "https://wesetup.ru/blog/other" },
      },
    },
    {
      phrase: "чужая фраза",
      byDate: { "2026-12-10": { position: 1, url: "https://wesetup.ru/other" } },
    },
  ];
  const phrases = new Set(["журнал хассп скачать"]);
  assert.deepEqual(bestPagePosition(rows, "/zhurnal-haccp", phrases, { after: "2026-10-01" }), {
    position: 4,
    date: "2026-12-10",
  });
  assert.deepEqual(bestPagePosition(rows, "/zhurnal-haccp", new Set(), { until: "2026-09-30" }), {
    position: 20,
    date: "2026-09-20",
  });
  assert.deepEqual(bestPagePosition(rows, "/nope", new Set(), {}), { position: null, date: null });
});

test("buildRoiReport groups by normalized page, sums spend, sorts by spend", () => {
  const report = buildRoiReport({
    orders: [
      order({ id: "a", priceRub: 1000, paidAt: "2026-10-01T00:00:00.000Z" }),
      order({ id: "b", targetUrl: "https://wesetup.ru/zhurnal-haccp/", priceRub: 1500, paidAt: "2026-11-01T00:00:00.000Z" }),
      order({ id: "c", status: "rejected", priceRub: 9999 }),
      order({ id: "d", targetUrl: "https://wesetup.ru/prikazy", priceRub: 500 }),
      order({ id: "e", targetUrl: "https://wesetup.ru/pending", status: "in_progress" }),
    ],
    yandexRows: null,
    googleRows: null,
  });
  assert.equal(report.pages.length, 2);
  const [first, second] = report.pages;
  assert.equal(first.pageKey, "/zhurnal-haccp");
  assert.equal(first.linksCount, 2);
  assert.equal(first.spendRub, 2500);
  assert.equal(first.costPerLinkRub, 1250);
  assert.equal(first.firstPlacedAt, "2026-10-01T00:00:00.000Z");
  assert.equal(first.lastPlacedAt, "2026-11-01T00:00:00.000Z");
  assert.equal(first.orders.length, 3, "rejected order is listed but not counted");
  assert.equal(first.orders.find((o) => o.id === "c")?.counted, false);
  assert.equal(second.pageKey, "/prikazy");
  assert.equal(first.positions.yandex.delta, null, "no Topvisor → нет данных");
  assert.equal(first.linksNotHelping, false);
  assert.equal(report.totals.spendRub, 3000);
});

test("buildRoiReport: snapshot before vs Topvisor now, flags ≥3 links without growth", () => {
  const yandexRows: RoiPositionRow[] = [
    {
      phrase: "журнал хассп",
      byDate: {
        "2026-09-01": { position: 30, url: "https://wesetup.ru/zhurnal-haccp" },
        "2026-12-15": { position: 14, url: "https://wesetup.ru/zhurnal-haccp" },
      },
    },
  ];
  const snapshotOrders = [
    order({ id: "1", paidAt: "2026-10-01T00:00:00.000Z", slotPosSnapshot: { yandexPos: 12, googlePos: null } }),
    order({ id: "2", paidAt: "2026-10-10T00:00:00.000Z" }),
    order({ id: "3", paidAt: "2026-10-20T00:00:00.000Z" }),
  ];
  const flagged = buildRoiReport({ orders: snapshotOrders, yandexRows, googleRows: null }).pages[0];
  assert.equal(flagged.positions.yandex.before, 12);
  assert.equal(flagged.positions.yandex.beforeSource, "snapshot");
  assert.equal(flagged.positions.yandex.now, 14);
  assert.equal(flagged.positions.yandex.delta, -2);
  assert.equal(flagged.primaryEngine, "yandex");
  assert.equal(flagged.linksNotHelping, true);
  assert.equal(flagged.positions.google.delta, null);

  // Без снимка «до» берётся из истории Topvisor до первой ссылки: 30 → 14, рост.
  const historyOrders = snapshotOrders.map((o) => ({ ...o, slotPosSnapshot: null }));
  const grown = buildRoiReport({ orders: historyOrders, yandexRows, googleRows: null }).pages[0];
  assert.equal(grown.positions.yandex.before, 30);
  assert.equal(grown.positions.yandex.beforeSource, "history");
  assert.equal(grown.positions.yandex.delta, 16);
  assert.equal(grown.linksNotHelping, false);
});

test("buildRoiReport: no flag with fewer than 3 links or unknown delta", () => {
  const yandexRows: RoiPositionRow[] = [
    { phrase: "x", byDate: { "2026-12-15": { position: 40, url: "https://wesetup.ru/zhurnal-haccp" } } },
  ];
  const two = buildRoiReport({
    orders: [
      order({ id: "1", slotPosSnapshot: { yandexPos: 10 } }),
      order({ id: "2" }),
    ],
    yandexRows,
    googleRows: null,
  }).pages[0];
  assert.equal(two.primaryDelta, -30);
  assert.equal(two.linksNotHelping, false);

  const unknown = buildRoiReport({
    orders: [order({ id: "1" }), order({ id: "2" }), order({ id: "3" })],
    yandexRows: [],
    googleRows: [],
  }).pages[0];
  assert.equal(unknown.primaryDelta, null);
  assert.equal(unknown.linksNotHelping, false);
});

test("buildRoiReport: measurements from before the first link never count as «now»", () => {
  const page = buildRoiReport({
    orders: [order({ id: "1", paidAt: "2026-12-01T00:00:00.000Z", slotPosSnapshot: { yandexPos: 10 } })],
    yandexRows: [
      { phrase: "x", byDate: { "2026-11-20": { position: 9, url: "https://wesetup.ru/zhurnal-haccp" } } },
    ],
    googleRows: null,
  }).pages[0];
  assert.equal(page.positions.yandex.now, null);
  assert.equal(page.positions.yandex.delta, null);
});
