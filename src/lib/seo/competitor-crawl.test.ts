import assert from "node:assert/strict";
import test from "node:test";
import { crawlCompetitorSiteIntelligence } from "./competitor-crawl.server";

const resolveHost = async () => ["93.184.216.34"];
const response = (body: string, xml = false) => new Response(body, { headers: { "content-type": xml ? "application/xml" : "text/html" } });

test("crawler follows sitemap indexes and real pages, deduplicates phrases and keeps URLs", async () => {
  const requested: string[] = [];
  const result = await crawlCompetitorSiteIntelligence("example.org", { resolveHost, maxPages: 4, fetchImpl: async (input) => {
    const url = String(input); requested.push(url);
    if (url.endsWith("sitemap.xml")) return response('<sitemapindex><sitemap><loc>https://example.org/inner.xml</loc></sitemap></sitemapindex>', true);
    if (url.endsWith("inner.xml")) return response('<urlset><url><loc>https://example.org/journal</loc></url><url><loc>https://127.0.0.1/secret</loc></url></urlset>', true);
    if (url.endsWith("/journal")) return response('<h1>Журнал контроля температуры</h1><h2>Журнал уборок</h2>');
    return response('<title>Журналы ХАССП</title><a href="/journal">Журнал контроля температуры</a><a href="https://partner.org/">Партнёр</a>');
  } });
  assert.equal(result.pagesCrawled, 2);
  assert.ok(result.phrases.some((p) => p.phrase === "журнал уборок" && p.url.endsWith("/journal")));
  assert.equal(result.phrases.filter((p) => p.phrase === "журнал контроля температуры").length, 1);
  assert.deepEqual(result.outgoingUrls, ["https://partner.org"]);
  assert.ok(!requested.some((url) => url.includes("127.0.0.1")));
});

test("crawler rejects private DNS and cross-host redirects before fetching targets", async () => {
  let requests = 0;
  const blocked = await crawlCompetitorSiteIntelligence("example.org", { resolveHost: async () => ["127.0.0.1"], fetchImpl: async () => { requests++; return response("private"); } });
  assert.equal(requests, 0);
  assert.equal(blocked.pagesCrawled, 0);
  await crawlCompetitorSiteIntelligence("example.org", { resolveHost, fetchImpl: async (url) => { requests++; assert.equal(new URL(String(url)).hostname, "example.org"); return new Response(null, { status: 302, headers: { location: "https://internal.lan/" } }); } });
  assert.equal(requests, 2);
});

test("crawler stops at the page limit and never converts XML slugs into measured keywords", async () => {
  const result = await crawlCompetitorSiteIntelligence("example.org", { resolveHost, maxPages: 3, fetchImpl: async (url) => String(url).endsWith(".xml")
    ? response(`<urlset>${Array.from({ length: 40 }, (_, i) => `<url><loc>https://example.org/haccp-${i}</loc></url>`).join("")}</urlset>`, true)
    : response('<h1>Журнал уборок</h1>') });
  assert.equal(result.pagesCrawled, 3);
  assert.deepEqual(result.phrases.map((p) => p.phrase), ["журнал уборок"]);
});
