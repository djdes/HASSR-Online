import assert from "node:assert/strict";
import { db } from "@/lib/db";
import { callGglWrite, createGglFetch } from "@/lib/seo/gogetlinks-client.server";
async function main() {
  const order = await db.gglOrder.findUniqueOrThrow({ where: { id: "cmx7f5nkn0016b1tsev6w3jp6" }, include: { article: true, campaign: true } });
  assert.equal(order.gglReviewId, 25533562); assert.equal(Number(order.priceRub), 1100);
  const transport = createGglFetch();
  let reads = 0;
  const fetchImpl: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    assert.equal(init?.method, "GET", "all paid/free POSTs are forbidden in this confirmation probe");
    assert.ok(/^\/reviews\/(propocal|index|paid)\/in_comp_id\/884931$/.test(path) || path === "/articles/article/id/112653");
    reads++;
    console.log(JSON.stringify({ read: path }));
    return transport(url, init);
  };
  const result = await callGglWrite<{ reviewId: number; priceRub: number }>({ opName: "submitLinkOrder", campaignIdForGuard: order.campaignId, idempotencyKey: order.idempotencyKey,
    args: { campaignId: "884931", donorSiteId: "277722", donorDomain: "posudaguide.ru", placementFormat: "article", maxPriceRub: 1100, articleId: "112653", targetUrl: order.targetUrl, anchor: order.anchor }, fetchImpl });
  assert.equal(result.status, "applied"); assert.equal(result.data.reviewId, 25533562); assert.equal(result.data.priceRub, 1100);
  console.log(JSON.stringify({ verification: "PASS", reviewId: result.data.reviewId, priceRub: result.data.priceRub, reads, paidRequests: 0, messages: 0, localOrderStatus: order.status }));
}
main().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(async () => { await db.$disconnect(); });
