import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { parse } from "node-html-parser";
import { isPrivateIp } from "@/lib/platform-mail";

const NICHE = /хассп|haccp|санпин|журнал|общепит|контрол|температур|бракераж|уборк|гигиен|чек.?лист|аудит|пищев|дезинфек|санитар|безопасност|ресторан|производств|хранени|маркировк|сырь|продукц|питани|кафе|срок годност/i;
const SKIP_PATH = /\/(?:api|root|login|signin|register|account|cart|checkout|privacy|terms|auth)(?:\/|$)|\.(?:pdf|png|jpg|jpeg|gif|webp|svg|zip|css|js|mp[34]|woff2?)$/i;

export interface CompetitorCrawlResult {
  phrases: Array<{ phrase: string; url: string }>;
  pagesCrawled: number;
  outgoingUrls: string[];
  errors: string[];
}

/** Bounded, same-site HTML/sitemap crawl; every phrase comes from actual page text. */
export async function crawlCompetitorSiteIntelligence(
  domain: string,
  opts: {
    fetchImpl?: typeof fetch;
    resolveHost?: (host: string) => Promise<string[]>;
    maxPages?: number;
    budgetMs?: number;
  } = {},
): Promise<CompetitorCrawlResult> {
  const result: CompetitorCrawlResult = { phrases: [], pagesCrawled: 0, outgoingUrls: [], errors: [] };
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain) || isIP(domain)) return result;
  const fetchFn = opts.fetchImpl ?? fetch;
  const maxPages = Math.min(48, Math.max(1, opts.maxPages ?? 36));
  const deadline = AbortSignal.timeout(opts.budgetMs ?? 45_000);
  const resolveHost = opts.resolveHost ?? (async (host: string) => (await lookup(host, { all: true })).map((r) => r.address));
  const phraseSet = new Set<string>();
  const seen = new Set<string>();
  const outgoing = new Set<string>();
  const pages: string[] = [`https://${domain}/`];
  const sitemaps: string[] = [`https://${domain}/sitemap.xml`];
  let bytesRead = 0;

  function sameSite(raw: string, base: string): string | null {
    try {
      const u = new URL(raw, base);
      if (u.protocol !== "https:" || u.port || u.username || u.password || u.hostname.replace(/^www\./, "") !== domain || SKIP_PATH.test(u.pathname)) return null;
      u.hash = "";
      u.search = "";
      return u.toString();
    } catch { return null; }
  }

  async function readPage(raw: string): Promise<{ body: string; url: string } | null> {
    let url = raw;
    for (let redirects = 0; redirects < 4 && !deadline.aborted; redirects++) {
      const checked = sameSite(url, raw);
      if (!checked) return null;
      const host = new URL(checked).hostname;
      // Validate every hop. Never forward proxy credentials or Similarweb cookies to competitors.
      const ips = await resolveHost(host);
      if (!ips.length || ips.some((ip) => isPrivateIp(ip) || (isIP(ip) === 6 && !/^[23][a-f\d]{3}:/i.test(ip)))) return null;
      const res = await fetchFn(checked, {
        redirect: "manual",
        headers: { "user-agent": "WeSetup-SEO/1.0 (+https://wesetup.ru)", accept: "text/html,application/xml,text/xml" },
        signal: AbortSignal.any([deadline, AbortSignal.timeout(6500)]),
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        await res.body?.cancel();
        if (!location) return null;
        const next = sameSite(location, checked);
        if (!next) return null;
        url = next;
        continue;
      }
      if (!res.ok || !/html|xml|text\/plain/i.test(res.headers.get("content-type") ?? "")) { await res.body?.cancel(); return null; }
      if (!res.body) return null;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let body = "";
      let pageBytes = 0;
      try {
        while (!deadline.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          pageBytes += value.byteLength;
          bytesRead += value.byteLength;
          if (pageBytes > 1_000_000 || bytesRead > 12_000_000) break;
          body += decoder.decode(value, { stream: true });
        }
        body += decoder.decode();
      } finally { await reader.cancel().catch(() => {}); }
      return { body, url: checked };
    }
    return null;
  }

  function extract(body: string, url: string) {
    const doc = parse(body);
    for (const tag of doc.querySelectorAll("script,style,nav,footer,header")) tag.remove();
    const texts = doc.querySelectorAll("title,h1,h2,h3,a").map((tag) => tag.textContent);
    for (const meta of doc.querySelectorAll("meta")) {
      const name = meta.getAttribute("name")?.toLowerCase();
      if (name === "keywords") texts.push(...(meta.getAttribute("content") ?? "").split(/[,;]/));
    }
    for (const text of texts) {
      const phrase = text.replace(/\s+/g, " ").replace(/^[\s\d.·•—–-]+|[\s|·•]+$/g, "").trim().toLowerCase();
      if (phrase.length < 5 || phrase.length > 180 || !NICHE.test(phrase) || phraseSet.has(phrase) || phraseSet.size >= 2000) continue;
      phraseSet.add(phrase);
      result.phrases.push({ phrase, url });
    }
    // Read all links (including navigation) for page discovery.
    const links = parse(body).querySelectorAll("a[href]");
    for (const a of links) {
      const href = a.getAttribute("href") ?? "";
      const target = sameSite(href, url);
      if (target) {
        if (!seen.has(target) && !pages.includes(target) && pages.length < 500 && !/\.xml$/i.test(target)) pages.push(target);
      } else {
        try {
          const external = new URL(href, url);
          if (external.protocol === "https:" && !external.username && !external.password && external.hostname.replace(/^www\./, "") !== domain && outgoing.size < 50) outgoing.add(external.origin);
        } catch { /* Invalid link. */ }
      }
    }
  }

  // Sitemap indexes and URL sets are both supported, without turning slugs into invented keywords.
  for (let i = 0; i < Math.min(sitemaps.length, 4) && !deadline.aborted; i++) {
    try {
      const response = await readPage(sitemaps[i]!);
      if (!response) continue;
      const xml = parse(response.body);
      const isIndex = /<sitemapindex\b/i.test(response.body);
      for (const loc of xml.querySelectorAll("loc")) {
        const u = sameSite(loc.textContent.trim().replace(/&amp;/g, "&"), response.url);
        if (!u) continue;
        if (isIndex || /\.xml$/i.test(u)) { if (!sitemaps.includes(u) && sitemaps.length < 4) sitemaps.push(u); }
        else if (!pages.includes(u) && pages.length < 500) pages.push(u);
      }
    } catch { /* Public site or sitemap unavailable; try the homepage. */ }
  }
  while (pages.length && result.pagesCrawled < maxPages && !deadline.aborted && bytesRead < 12_000_000) {
    const batch = pages.splice(0, Math.min(3, maxPages - result.pagesCrawled));
    await Promise.all(batch.map(async (url) => {
      if (seen.has(url)) return;
      seen.add(url);
      try {
        const response = await readPage(url);
        if (!response) return;
        result.pagesCrawled++;
        extract(response.body, response.url);
      } catch { if (result.errors.length < 3) result.errors.push(`Не удалось прочитать ${url}`); }
    }));
    // Failed requests also count towards the request budget.
    if (seen.size >= maxPages) break;
  }
  result.outgoingUrls = [...outgoing];
  return result;
}
