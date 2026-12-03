import assert from "node:assert/strict";
import fs from "node:fs";
import dbModule from "./src/lib/db.ts";
import ordersModule from "./src/lib/seo/gogetlinks-orders.server.ts";
import accessModule from "./src/lib/seo/gogetlinks-access.ts";
import clientModule from "./src/lib/seo/gogetlinks-client.server.ts";
import parserModule from "node-html-parser";
const { db } = dbModule;
const expectedBuildSha = "397d0d6965bbab6c2d05bf75b9495e22b10a6756";
const approvedMaximumRub = 1100;
try {
  assert.match(expectedBuildSha, /^[a-f0-9]{40}$/);
  const healthResponse = await fetch("http://127.0.0.1:3002/api/health");
  const health = await healthResponse.json();
  assert.equal(healthResponse.status, 200); assert.equal(health.db, "ok");
  assert.equal(health.buildSha, expectedBuildSha.slice(0, 7));
  assert.equal(fs.readFileSync(".build-sha", "utf8").trim(), expectedBuildSha);
  const order = await db.gglOrder.findUniqueOrThrow({ where: { id: "cmx7f5nkn0016b1tsev6w3jp6" }, include: { article: true, campaign: true } });
  assert.equal(order.campaign.gglCampaignId, 884931); assert.equal(order.campaign.isWesetup, true);
  assert.equal(order.donorSiteId, 277722); assert.equal(order.donorDomain, "posudaguide.ru");
  assert.equal(order.placementFormat, "article"); assert.equal(order.article?.gglArticleId, 112653);
  assert.equal(order.targetUrl, "https://wesetup.ru/journals-info/uv_lamp_runtime");
  assert.equal(order.anchor, "бактерицидный журнал онлайн");
  const user = await db.user.findUniqueOrThrow({ where: { id: order.initiatedByUserId }, select: { id: true, name: true, isRoot: true, isActive: true, archivedAt: true } });
  const actor = await ordersModule.resolveGglActorFromSession({ user: { id: user.id, name: user.name, isRoot: user.isRoot } });
  assert.ok(user.isActive && !user.archivedAt && accessModule.canApproveGglSpend(actor, { allowSeoApproveWithinPlan: false, withinApprovedPlan: false }));
  if (!order.gglReviewId) {
    assert.equal(order.status, "failed", "Never replay an uncertain or already sending order");
    const conflicting = await db.gglOrder.findMany({ where: { id: { not: order.id }, campaignId: order.campaignId, donorDomain: "posudaguide.ru", status: { notIn: ["failed", "rejected", "cancelled"] } }, select: { id: true } });
    assert.equal(conflicting.length, 0, "Do not buy alongside another unresolved donor order");
    console.log(JSON.stringify({ action: "submit_one_approved_order", orderId: order.id, siteId: 277722, articleId: 112653, maximumRub: approvedMaximumRub, buildSha: health.buildSha }));
    const result = await ordersModule.createManualGglOrder({ campaignId: order.campaignId, donorSiteId: 277722, donorDomain: "posudaguide.ru", placementFormat: "article", maxPriceRub: approvedMaximumRub, targetUrl: order.targetUrl, anchor: order.anchor, articleId: order.articleId, idempotencyKey: order.idempotencyKey }, actor);
    assert.equal(result.orderId, order.id); assert.equal(result.status, "pending_webmaster");
  }
  const confirmed = await db.gglOrder.findUniqueOrThrow({ where: { id: order.id }, include: { article: true } });
  assert.ok(confirmed.gglReviewId > 0); assert.ok(Number(confirmed.priceRub) > 0 && Number(confirmed.priceRub) <= approvedMaximumRub);
  assert.ok(["pending_webmaster", "in_progress", "on_check", "paid"].includes(confirmed.status));
  assert.equal(confirmed.article.gglArticleId, 112653);
  let row = null;
  for (const tab of ["propocal", "index", "paid"]) {
    const response = await clientModule.createGglFetch()(`https://gogetlinks.net/reviews/${tab}/in_comp_id/884931`, { redirect: "manual", headers: { cookie: clientModule.loadLocalSession().map(c => `${c.name}=${c.value}`).join("; ") } });
    assert.equal(response.status, 200);
    const html = new TextDecoder(/charset=utf-8/i.test(response.headers.get("content-type") || "") ? "utf-8" : "windows-1251").decode(await response.arrayBuffer());
    row = parserModule.parse(html).querySelector(`#col_row_${confirmed.gglReviewId}`);
    if (row) break;
  }
  assert.ok(row, "Confirmed order must be visible in the real outgoing campaign registry");
  const articleId = /\/articles\/review\/articleId\/(\d+)/.exec(row.outerHTML)?.[1];
  assert.equal(articleId, "112653");
  console.log(JSON.stringify({ verification: "PASS", localOrderId: confirmed.id, remoteReviewId: confirmed.gglReviewId, status: confirmed.status, actualPriceRub: Number(confirmed.priceRub), donor: confirmed.donorDomain, articleId: confirmed.article.gglArticleId, targetUrl: confirmed.targetUrl, anchor: confirmed.anchor, remoteVisible: true, webmasterMessagesSentByProbe: 0 }));
} catch (error) {
  console.error(JSON.stringify({ verification: "NOT_CONFIRMED", message: error.message, classification: error.gglClass, noBlindRetry: true }));
  process.exitCode = 1;
} finally { await db.$disconnect(); }
