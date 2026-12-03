import assert from "node:assert/strict";
import dbModule from "./src/lib/db.ts";
import clientModule from "./src/lib/seo/gogetlinks-client.server.ts";
import ordersModule from "./src/lib/seo/gogetlinks-orders.server.ts";
import accessModule from "./src/lib/seo/gogetlinks-access.ts";
import codecModule from "./src/lib/seo/gogetlinks-codec.ts";
import parserModule from "node-html-parser";
const { db } = dbModule;
try {
  const order = await db.gglOrder.findUniqueOrThrow({ where: { id: "cmx7f5nkn0016b1tsev6w3jp6" }, include: { article: true, campaign: true } });
  assert.equal(order.campaign.gglCampaignId, 884931); assert.equal(order.campaign.isWesetup, true);
  assert.equal(order.donorSiteId, 277722); assert.equal(order.donorDomain, "posudaguide.ru");
  assert.equal(order.article.gglArticleId, 112653);
  const user = await db.user.findUniqueOrThrow({ where: { id: order.initiatedByUserId }, select: { id: true, name: true, isRoot: true, isActive: true, archivedAt: true } });
  const actor = await ordersModule.resolveGglActorFromSession({ user: { id: user.id, name: user.name, isRoot: user.isRoot } });
  assert.ok(user.isActive && !user.archivedAt && accessModule.canApproveGglSpend(actor, { allowSeoApproveWithinPlan: false, withinApprovedPlan: false }));
  await clientModule.readGglWebmasterSource({ kind: "site", siteId: 277722 });
  const request = clientModule.createGglFetch();
  const cookie = clientModule.loadLocalSession().map(c => `${c.name}=${c.value}`).join("; ");
  const read = async path => {
    assert.ok(path.startsWith("/reviews/") || path === "/articles/article/id/112653", "Only read-only order/article paths are allowed");
    const response = await request(`https://gogetlinks.net${path}`, { redirect: "manual", headers: { cookie } });
    assert.equal(response.status, 200);
    const html = new TextDecoder(/charset=utf-8/i.test(response.headers.get("content-type") || "") ? "utf-8" : "windows-1251").decode(await response.arrayBuffer());
    return parserModule.parse(html, { blockTextElements: { textarea: true, script: true, style: true, pre: true, noscript: true } });
  };
  const rows = (await read("/reviews/propocal/in_comp_id/884931")).querySelectorAll('tr[id="col_row_25533562"]');
  assert.equal(rows.length, 1);
  const row = rows[0], links = row.querySelectorAll("a[href]").map(a => a.getAttribute("href"));
  assert.ok(links.includes("https://posudaguide.ru/"));
  assert.ok(links.includes("/campaign/index/id/884931"));
  assert.ok(links.includes("/articles/review/articleId/112653"));
  const priceRub = codecModule.parseRubAmount(row.querySelector('td[data-th="Цена"]')?.text);
  assert.equal(priceRub, 1100);
  const editor = await read("/articles/article/id/112653");
  const form = editor.querySelector('form[action="/articles/save"]');
  assert.ok(form?.querySelector('select[name="campaign_id"] option[value="884931"][selected]:not([disabled])'));
  assert.equal(form.querySelector('input[name="id"]')?.getAttribute("value"), "112653");
  const body = form.querySelector('textarea[name="text"]');
  assert.ok([body?.rawText, body?.text].some(value => value && parserModule.parse(value).querySelectorAll("a[href]").some(a => a.getAttribute("href") === order.targetUrl && a.text.replace(/\s+/g," ").trim() === order.anchor)));
  await db.$transaction(async tx => {
    const changed = await tx.gglOrder.updateMany({ where: { id: order.id, campaignId: order.campaignId, articleId: order.articleId, donorSiteId: 277722, status: "sending", gglReviewId: null }, data: { gglReviewId: 25533562, status: "pending_webmaster", priceRub } });
    if (changed.count !== 1) {
      const current = await tx.gglOrder.findUniqueOrThrow({ where: { id: order.id } });
      assert.equal(current.gglReviewId, 25533562);
    }
    await tx.gglArticle.updateMany({ where: { id: order.articleId, campaignId: order.campaignId, gglArticleId: 112653 }, data: { status: "attached" } });
    await tx.auditLog.create({ data: { organizationId: process.env.PLATFORM_ORG_ID || "platform", userId: actor.id, userName: actor.name, action: "ggl.order.manual_reconcile", entity: "GglOrder", entityId: order.id, details: { remoteReviewId: 25533562, articleId: 112653, priceRub, donorDomain: "posudaguide.ru", targetUrl: order.targetUrl, anchor: order.anchor, paidRetry: false } } });
  });
  const confirmed = await db.gglOrder.findUniqueOrThrow({ where: { id: order.id }, include: { article: true } });
  console.log(JSON.stringify({ verification: "PASS", localOrderId: confirmed.id, remoteReviewId: confirmed.gglReviewId, status: confirmed.status, actualPriceRub: Number(confirmed.priceRub), donor: confirmed.donorDomain, articleId: confirmed.article.gglArticleId, articleStatus: confirmed.article.status, targetUrl: confirmed.targetUrl, anchor: confirmed.anchor, remoteVisible: true, extraPaidRequests: 0, webmasterMessages: 0 }));
} catch (error) { console.error(JSON.stringify({ verification: "NOT_CONFIRMED", message: error.message, noPaidRetry: true })); process.exitCode = 1; }
finally { await db.$disconnect(); }
