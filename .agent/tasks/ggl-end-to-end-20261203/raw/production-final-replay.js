import assert from "node:assert/strict";
import fs from "node:fs";
import dbModule from "./src/lib/db.ts";
import clientModule from "./src/lib/seo/gogetlinks-client.server.ts";
const { db } = dbModule;
try {
  const expected = "df655b4928c56180ee2b967cd991d0d3169fe4cd";
  const response = await fetch("http://127.0.0.1:3002/api/health");
  const health = await response.json();
  assert.equal(response.status, 200); assert.equal(health.db, "ok"); assert.equal(health.buildSha, expected.slice(0, 7));
  assert.equal(fs.readFileSync(".build-sha", "utf8").trim(), expected);
  const order = await db.gglOrder.findUniqueOrThrow({ where: { id: "cmx7f5nkn0016b1tsev6w3jp6" }, include: { article: true } });
  assert.equal(order.gglReviewId, 25533562); assert.equal(Number(order.priceRub), 1100); assert.equal(order.article.gglArticleId, 112653);
  const transport = clientModule.createGglFetch();
  let reads = 0;
  const fetchImpl = async (url, init) => {
    const path = new URL(String(url)).pathname;
    assert.equal(init?.method, "GET", "No POST or paid/free write is allowed during final production confirmation");
    assert.ok(/^\/reviews\/(propocal|index|paid)\/in_comp_id\/884931$/.test(path) || path === "/articles/article/id/112653");
    reads++;
    return transport(url, init);
  };
  const result = await clientModule.callGglWrite({ opName: "submitLinkOrder", campaignIdForGuard: order.campaignId, idempotencyKey: order.idempotencyKey,
    args: { campaignId: "884931", donorSiteId: "277722", donorDomain: "posudaguide.ru", placementFormat: "article", maxPriceRub: 1100, articleId: "112653", targetUrl: order.targetUrl, anchor: order.anchor }, fetchImpl });
  assert.equal(result.status, "applied"); assert.equal(result.data.reviewId, 25533562); assert.equal(result.data.priceRub, 1100);
  console.log(JSON.stringify({ verification: "PASS", buildSha: health.buildSha, httpStatus: response.status, db: health.db, reviewId: result.data.reviewId, priceRub: result.data.priceRub, localStatus: order.status, reads, paidRequests: 0, messages: 0 }));
} catch (error) { console.error(JSON.stringify({ verification: "FAIL", message: error.message, noPaidRetry: true })); process.exitCode = 1; }
finally { await db.$disconnect(); }
