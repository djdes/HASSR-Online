import assert from "node:assert/strict";
import dbModule from "./src/lib/db.ts";
import clientModule from "./src/lib/seo/gogetlinks-client.server.ts";
import cardModule from "./src/lib/seo/gogetlinks-applications.ts";
import ordersModule from "./src/lib/seo/gogetlinks-orders.server.ts";
import accessModule from "./src/lib/seo/gogetlinks-access.ts";
const { db } = dbModule;
try {
  const order = await db.gglOrder.findUniqueOrThrow({ where: { id: "cmx7f5nkn0016b1tsev6w3jp6" }, include: { article: true, campaign: true } });
  const user = await db.user.findUniqueOrThrow({ where: { id: order.initiatedByUserId }, select: { id: true, name: true, isRoot: true, isActive: true, archivedAt: true } });
  const actor = await ordersModule.resolveGglActorFromSession({ user: { id: user.id, name: user.name, isRoot: user.isRoot } });
  assert.ok(user.isActive && !user.archivedAt && accessModule.canApproveGglSpend(actor, { allowSeoApproveWithinPlan: false, withinApprovedPlan: false }), "Original initiating account must still be active and authorized");
  const card = cardModule.parseGglSiteCard(await clientModule.readGglWebmasterSource({ kind: "site", siteId: 277722 }), 277722);
  assert.equal(card.domain, "posudaguide.ru");
  const snapshots = await db.platformSetting.findMany({ where: { key: { endsWith: ":884931:list" } }, select: { value: true } });
  const offers = snapshots.flatMap(row => JSON.parse(row.value).applications ?? []).filter(app => app.siteId === 277722 || app.domain === "posudaguide.ru").map(app => ({ siteId: app.siteId, domain: app.domain, priceRub: app.priceRub }));
  console.log(JSON.stringify({ order: { id: order.id, status: order.status, remoteId: order.gglReviewId, articleId: order.article?.gglArticleId, campaignId: order.campaign.gglCampaignId, priceRub: Number(order.priceRub) }, actorAuthorized: true, livePrices: card.fields.filter(f => /Стоимость размещения/.test(f.group)), cachedOffers: offers, approvedMaximumRub: 1100, paidRequests: 0 }));
} finally { await db.$disconnect(); }
