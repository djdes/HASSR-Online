import assert from "node:assert/strict";
import { db } from "@/lib/db";
import { callGglWrite, createGglFetch, GglCallError } from "@/lib/seo/gogetlinks-client.server";

async function main() {
  const order = await db.gglOrder.findUniqueOrThrow({ where: { id: "cmx7f5nkn0016b1tsev6w3jp6" }, include: { article: true, campaign: true } });
  assert.equal(order.status, "failed"); assert.equal(order.gglReviewId, null);
  assert.equal(order.article?.gglArticleId, 112653); assert.equal(order.campaign.gglCampaignId, 884931);
  assert.equal(order.donorSiteId, 277722); assert.equal(order.donorDomain, "posudaguide.ru");
  let interceptedBuy = 0;
  const transport = createGglFetch();
  const fetchImpl: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === "/searchSites/buy") {
      interceptedBuy++;
      console.log(JSON.stringify({ interceptedPaidRequest: true, sentToGgl: false, fields: Object.fromEntries(new URLSearchParams(String(init?.body))) }));
      throw new Error("Deliberately intercepted: paid submission awaits user approval");
    }
    if (init?.method === "POST") {
      assert.ok(["/searchSites/basket", "/searchSites/basket/action/add"].includes(path), `Unexpected write blocked: ${path}`);
      const fields = new URLSearchParams(String(init.body));
      assert.equal(fields.get("campId"), "884931");
      if (path.endsWith("/add")) {
        assert.equal(fields.get("data[0][siteId]"), "277722"); assert.equal(fields.get("data[0][articleId]"), "112653");
      }
    }
    console.log(JSON.stringify({ step: `${init?.method} ${path}` }));
    return transport(url, init);
  };
  await assert.rejects(callGglWrite({
    opName: "submitLinkOrder", campaignIdForGuard: order.campaignId, idempotencyKey: "ggl-e2e-free-preflight-only",
    args: { campaignId: "884931", donorSiteId: "277722", donorDomain: "posudaguide.ru", placementFormat: "article", maxPriceRub: 1101,
      articleId: "112653", targetUrl: order.targetUrl, anchor: order.anchor }, fetchImpl,
  }), e => e instanceof GglCallError && e.gglClass === "may_have_applied");
  assert.equal(interceptedBuy, 1, "current native code must reach the exact final step");
  const after = await db.gglOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(after.status, order.status); assert.equal(after.gglReviewId, null);
  console.log(JSON.stringify({ preflight: "PASS", actualPaidRequests: 0, actualWebmasterMessages: 0, localOrderUnchanged: true }));
}
main().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(async () => { await db.$disconnect(); });
