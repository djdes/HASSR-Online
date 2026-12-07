import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import http from "node:http";
import https from "node:https";

const blocked = new BlockList();
for (const [ip, bits] of [ ["0.0.0.0",8], ["10.0.0.0",8], ["100.64.0.0",10], ["127.0.0.0",8], ["169.254.0.0",16], ["172.16.0.0",12], ["192.0.0.0",24], ["192.0.2.0",24], ["192.168.0.0",16], ["192.88.99.0",24], ["198.18.0.0",15], ["198.51.100.0",24], ["203.0.113.0",24], ["224.0.0.0",4], ["240.0.0.0",4] ] as const) blocked.addSubnet(ip, bits, "ipv4");
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
for (const [ip, bits] of [["2001::",23], ["2001:db8::",32], ["2002::",16], ["3fff::",20]] as const) blocked.addSubnet(ip,bits,"ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  return family === 4 ? !blocked.check(address,"ipv4") : family === 6 && global6.check(address,"ipv6") && !blocked.check(address,"ipv6");
}

export function publicHttpUrl(raw: string, base?: URL): URL {
  let url: URL;
  try { url = new URL(raw, base); } catch { throw new Error("unsafe_url"); }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || (url.port && !['80','443'].includes(url.port)) || !host.includes('.') && !isIP(host) || /(^|\.)(localhost|local|internal|test|invalid|home|lan)\.?$/i.test(host) || isIP(host) && !isPublicAddress(host)) throw new Error("unsafe_url");
  url.hash = "";
  return url;
}

/**
 * Свой сайт. На сервере его домен смотрит на локальный адрес (nginx на той же
 * машине), поэтому проверка «ссылка ведёт в локальную сеть» отбрасывала все
 * посты со ссылкой на wesetup.ru. Своему домену доверяем без запроса.
 */
export function isOwnSiteHost(host: string): boolean {
  const own = new Set(["wesetup.ru", "www.wesetup.ru"]);
  for (const raw of [process.env.NEXTAUTH_URL, process.env.APP_URL]) {
    try { if (raw) own.add(new URL(raw).hostname.toLowerCase()); } catch { /* пустой или кривой адрес — пропускаем */ }
  }
  own.delete("localhost");
  return own.has(host.toLowerCase().replace(/\.$/, ""));
}

export type LinkCheckResult = { url: string; finalUrl?: string; ok: boolean; status?: number; error?: "unsafe_url" | "unsafe_address" | "timeout" | "network" | "redirect_limit" | "http_error"; reviewRequired: boolean };
type Address = { address: string; family: number };
type HeadersResult = { status: number; location?: string };
export type LinkCheckDependencies = {
  resolve?: (hostname: string) => Promise<Address[]>;
  request?: (url: URL, address: Address, method: "HEAD" | "GET", signal: AbortSignal) => Promise<HeadersResult>;
};

/** No proxy, cookies, automatic redirects or secondary DNS lookup. TLS still verifies the original hostname. */
export function requestPinnedHeaders(url: URL, address: Address, method: "HEAD" | "GET", signal: AbortSignal): Promise<HeadersResult> {
  return new Promise((resolve, reject) => {
    const options: http.RequestOptions & { autoSelectFamily: boolean } = {
      method, signal, agent: false, maxHeaderSize: 16_384, family: address.family, autoSelectFamily: false,
      headers: { "User-Agent": "WeSetup-LinkCheck/1.0", ...(method === "GET" ? { Range: "bytes=0-0" } : {}) },
      lookup: (_host, _options, callback) => callback(null, address.address, address.family),
    };
    const request = (url.protocol === "https:" ? https : http).request(url, options, response => {
      resolve({ status: response.statusCode ?? 0, location: response.headers.location });
      // Only accessibility is needed; never buffer an attacker-controlled body.
      response.destroy();
    });
    request.on("error", reject);
    request.end();
  });
}

/** A single deadline includes DNS, every redirect, and HEAD -> GET fallback. */
export async function checkHttpLink(raw: string, deps: LinkCheckDependencies = {}, options: { timeoutMs?: number; maxRedirects?: number } = {}): Promise<LinkCheckResult> {
  const controller = new AbortController();
  const timeoutMs = Math.max(1, Math.min(options.timeoutMs ?? 8000, 15000));
  const maxRedirects = Math.max(0, Math.min(options.maxRedirects ?? 4, 5));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = async (): Promise<LinkCheckResult> => {
    let url = publicHttpUrl(raw);
    for (let count = 0; count <= maxRedirects; count++) {
      const host = url.hostname.replace(/^\[|\]$/g, "");
      if (url.protocol === "https:" && isOwnSiteHost(host)) return { url: raw, finalUrl: url.href, ok: true, reviewRequired: false };
      const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await (deps.resolve ?? ((name: string) => lookup(name, { all: true })))(host);
      if (controller.signal.aborted) throw new Error("timeout");
      if (!addresses.length || addresses.some(a => !isPublicAddress(a.address))) throw new Error("unsafe_address");
      const request = deps.request ?? requestPinnedHeaders;
      let response = await request(url, addresses[0], "HEAD", controller.signal);
      if ([405,501].includes(response.status)) response = await request(url,addresses[0],"GET",controller.signal);
      if ([301,302,303,307,308].includes(response.status) && response.location) {
        if (count === maxRedirects) throw new Error("redirect_limit");
        url = publicHttpUrl(response.location,url);
        continue;
      }
      const ok = response.status >= 200 && response.status < 300;
      return { url: raw, finalUrl: url.href, ok, status: response.status, ...(ok ? {} : { error: "http_error" as const }), reviewRequired: !ok };
    }
    throw new Error("redirect_limit");
  };
  try {
    return await Promise.race([work(), new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error("timeout")); }, timeoutMs); })]);
  } catch (error) {
    const message = error instanceof Error ? error.message : "network";
    const code = ["unsafe_url","unsafe_address","timeout","redirect_limit"].includes(message) ? message as NonNullable<LinkCheckResult["error"]> : "network";
    return { url: raw, ok: false, error: code, reviewRequired: true };
  } finally { clearTimeout(timer); controller.abort(); }
}

export function extractPostLinks(text: string, buttonUrl?: string | null): string[] {
  return [...new Set([...(text.match(/https?:\/\/[^\s<>"\]]+/gi) ?? []).map(url => url.replace(/[.,;!?)]+$/, "")), ...(buttonUrl ? [buttonUrl] : [])])];
}

export async function checkPostLinks(text: string, buttonUrl?: string | null, deps: LinkCheckDependencies = {}): Promise<LinkCheckResult[]> {
  const urls = extractPostLinks(text, buttonUrl);
  if (urls.length > 20) throw new Error("too_many_links");
  const results: LinkCheckResult[] = [];
  // Bounded batches prevent a draft from exhausting sockets.
  for (let index = 0; index < urls.length; index += 4) results.push(...await Promise.all(urls.slice(index,index+4).map(url => checkHttpLink(url,deps))));
  return results;
}
