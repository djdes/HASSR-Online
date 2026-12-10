import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { callGglWrite, GglAuthError, GglCallError, saveLocalSession } from "./gogetlinks-client.server";

test("native order uses the catalog basket/buy contract and confirms a matching remote row", async (t) => {
  const previousHome = process.env.API_ANYTHING_HOME;
  const home = mkdtempSync(join(tmpdir(), "ggl-order-contract-"));
  process.env.API_ANYTHING_HOME = home;
  saveLocalSession([{ name: "hash", value: "fixture", domain: "gogetlinks.net", path: "/", expires: -1, httpOnly: true, secure: true }]);
  const target = "https://wesetup.ru/journals-info/uv_lamp_runtime";
  const anchor = "бактерицидный журнал онлайн";
  const args = { campaignId: "884931", donorSiteId: "277722", donorDomain: "posudaguide.ru", placementFormat: "article", maxPriceRub: 1101, articleId: "112653", targetUrl: target, anchor };
  const html = (value: string) => new Response(value, { headers: { "content-type": "text/html; charset=utf-8" } });
  const prismaClient = { gglAccount: { findFirst: async () => null }, gglCampaign: { findFirst: async () => ({ isWesetup: true }) } };
  let mode = "ok", paid = false, buys = 0, adds = 0, basketReady = false;
  const row = () => {
    const outgoing = mode.startsWith("outgoing");
    const campaignLink = outgoing ? `<a href="/campaign/index/id/${mode === "outgoing_wrong_campaign" ? "4101" : "884931"}">WeSetup</a>` : "";
    const targetCells = outgoing ? (mode === "outgoing_wrong_anchor" ? '<td data-th="Анкор">Чужой анкор</td>' : "") : `<td data-th="URL"><a href="${mode === "wrong_target" ? "https://other.ru/journals-info/uv_lamp_runtime" : target}">${target}</a></td><td data-th="Анкор">${anchor}</td>`;
    return `<tr id="col_row_99800"><td data-th="Сайт"><a href="https://posudaguide.ru/">posudaguide.ru</a>${campaignLink}<a href="/articles/review/articleId/${["wrong_article", "outgoing_wrong_article"].includes(mode) ? "999" : "112653"}">Статья</a></td>${targetCells}<td data-th="Цена">1 100 ₽</td></tr>`;
  };
  const fetchImpl: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (!path.startsWith("/unchors/")) assert.equal(init?.redirect, "manual");
    const fields = new URLSearchParams(String(init?.body ?? ""));
    if (path.startsWith("/reviews/")) {
      assert.equal(init?.method, "GET");
      assert.equal(new Headers(init?.headers).has("x-requested-with"), false, "full review pages require navigation headers");
      assert.match(path, /^\/reviews\/(propocal|index|paid)\/in_comp_id\/884931$/);
      if (mode === "auth") return new Response("", { status: 401 });
      const visible = mode === "existing" || mode === "wrong_article" || mode === "wrong_target" || mode === "outgoing_existing" || mode.startsWith("outgoing_wrong") || (paid && !["missing_id", "lost_unknown", "paid_auth", "paid_http", "paid_html"].includes(mode));
      return html(`<div id="table_content"><table>${visible && path.includes("/propocal/") ? row() : ""}</table></div>`);
    }
    if (path === "/searchSites") {
      return html(`<script>SearchSitesData.basketAddUrl = "\\/searchSites\\/basket\\/action\\/add"; SearchSitesData.basketUrl = "/searchSites/basket"; SearchSitesData.buyUrl = "${mode === "changed_catalog" ? "/wrong/buy" : "/searchSites/buy"}"; SearchSitesData.typesReview = {"link":0,"post":1,"paper":4,"img":3};</script>`);
    }
    if (path === "/articles/article/id/112653") {
      return html(`<form action="/articles/save"><input name="id" value="112653"><select name="campaign_id"><option disabled selected value="">Выберите кампанию</option><option selected value="${mode === "foreign_article" ? "4101" : "884931"}">WeSetup</option></select><textarea name="text"><p><a href="${target}">${mode === "outgoing_wrong_body" ? "Чужой анкор" : anchor}</a></p></textarea></form>`);
    }
    if (path === "/searchSites/basket") {
      assert.equal(init?.method, "POST");
      assert.equal(fields.get("campId"), "884931");
      const siteId = mode === "foreign_basket" ? "999" : "277722";
      const price = mode === "price_hike" ? 1200 : 1100;
      const info = basketReady || mode === "foreign_basket" ? { campId: 884931, count: 1, price, source: [{ siteId, price }] } : [];
      return html(`<script>BasketData.basketInfo = ${JSON.stringify(info)};</script><table><tr data-site-id="${siteId}"><td><a href="https://posudaguide.ru/">posudaguide.ru</a></td></tr></table>`);
    }
    if (path === "/unchors/index/comp_id/884931") {
      return html(`<input name="comp_id" value="884931"><table><tr><td><input name="uk_id[]" value="28663798"><input name="url[]" value="${target}"><input name="unckor[]" value="${anchor}"></td></tr></table>`);
    }
    if (path === "/searchSites/basket/action/add") {
      adds++;
      assert.deepEqual(Object.fromEntries(fields), { "data[0][siteId]": "277722", "data[0][anchorId]": "28663798", "data[0][typeReview]": "4", "data[0][articleId]": "112653", campId: "884931", type_search_engine: "", search_type: "", isReportRecommended: "false" });
      basketReady = true;
      return Response.json({ success: true });
    }
    assert.equal(path, "/searchSites/buy", "no article chooser POST, fallback or message request");
    buys++;
    assert.equal(basketReady, true);
    assert.equal(init?.method, "POST");
    assert.equal(new Headers(init?.headers).get("x-requested-with"), "XMLHttpRequest");
    assert.deepEqual(Object.fromEntries(fields), { campId: "884931", typeOpenComp: "0" });
    if (mode === "validation") return Response.json({ success: false, data: { error: "Площадка недоступна" } });
    paid = true;
    if (mode === "lost_confirmed" || mode === "lost_unknown" || mode === "outgoing_lost") throw new Error("connection closed after request");
    if (mode === "paid_auth") return new Response("", { status: 401 });
    if (mode === "paid_http") return new Response("Unavailable", { status: 503 });
    if (mode === "paid_html") return html("<html>Article chooser</html>");
    return Response.json({ success: true });
  };
  const submit = () => callGglWrite<{ reviewId: number; priceRub: number }>({ opName: "submitLinkOrder", args, idempotencyKey: "fixture-order", prismaClient, fetchImpl });
  const reset = (next: string) => { mode = next; paid = false; buys = 0; adds = 0; basketReady = false; };
  try {
    await t.test("sends once, persists the remote ID and price, and reconciles a replay without buying", async () => {
      const result = await submit();
      assert.equal(result.status, "applied");
      assert.deepEqual(result.data, { reviewId: 99800, id: 99800, priceRub: 1100 });
      assert.equal(buys, 1);
      assert.equal((await submit()).data.reviewId, 99800);
      assert.equal(buys, 1);
      assert.equal(adds, 1);
    });
    await t.test("a lost buy response is recovered only by reading the matching order", async () => {
      reset("lost_confirmed");
      assert.equal((await submit()).data.reviewId, 99800);
      assert.equal(buys, 1);
    });
    for (const outgoing of ["outgoing", "outgoing_existing", "outgoing_lost"]) await t.test(`confirms ${outgoing} without URL/anchor columns through the exact saved article`, async () => {
      reset(outgoing);
      assert.equal((await submit()).data.reviewId, 99800);
      assert.equal(buys, outgoing === "outgoing_existing" ? 0 : 1);
      assert.equal((await submit()).data.reviewId, 99800);
      assert.equal(buys, outgoing === "outgoing_existing" ? 0 : 1, "read-only replay never buys again");
    });
    for (const bad of ["foreign_basket", "price_hike", "foreign_article", "changed_catalog", "wrong_article", "wrong_target", "validation", "outgoing_wrong_campaign", "outgoing_wrong_article", "outgoing_wrong_body", "outgoing_wrong_anchor"]) {
      await t.test(`rejects ${bad} without a false success`, async () => {
        reset(bad);
        await assert.rejects(submit(), e => e instanceof GglCallError && e.gglClass === "not_applied");
        assert.equal(buys, bad === "validation" ? 1 : 0);
        if (bad === "foreign_basket") assert.equal(adds, 0, "foreign basket is never modified");
        if (["wrong_article", "wrong_target", "outgoing_wrong_article"].includes(bad)) {
          await assert.rejects(submit(), e => e instanceof Error && e.message.includes("уже есть другая заявка на posudaguide.ru"), "another request on the donor is named, not reported as unconfirmed");
        }
      });
    }
    for (const bad of ["missing_id", "lost_unknown", "paid_auth", "paid_http", "paid_html"]) {
      await t.test(`keeps ${bad} uncertain without replay or automatic relogin`, async () => {
        reset(bad);
        await assert.rejects(submit(), e => e instanceof GglCallError && e.gglClass === "may_have_applied");
        assert.equal(buys, 1);
      });
    }
    await t.test("auth before purchase remains an auth failure", async () => {
      reset("auth");
      await assert.rejects(submit(), GglAuthError);
      assert.equal(buys, 0);
    });
  } finally {
    if (previousHome === undefined) delete process.env.API_ANYTHING_HOME; else process.env.API_ANYTHING_HOME = previousHome;
    rmSync(home, { recursive: true, force: true });
  }
});
