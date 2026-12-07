import assert from "node:assert/strict";
import { test } from "node:test";
import http from "node:http";
import { EventEmitter } from "node:events";
import { checkHttpLink, checkPostLinks, extractPostLinks, isPublicAddress, publicHttpUrl, requestPinnedHeaders } from "./link-check.server";

const resolve = async () => [{ address: "93.184.216.34", family: 4 }];
test("Node transport uses pinned lookup, original hostname, no pooling and no automatic family lookup", async context => {
  let destroyed = false;
  context.mock.method(http,"request",(url: URL, options: http.RequestOptions & {autoSelectFamily: boolean}, callback: (response: unknown) => void) => {
    assert.equal(url.hostname,"example.com"); assert.equal(options.agent,false); assert.equal(options.autoSelectFamily,false); assert.equal(options.family,4);
    assert.equal(options.maxHeaderSize,16384);
    assert.ok(options.lookup);
    (options.lookup as (host: string,options: object,cb: (error: Error | null,address: string,family: number)=>void)=>void)("example.com",{},(error,address,family) => { assert.equal(error,null); assert.equal(address,"93.184.216.34"); assert.equal(family,4); });
    const request = Object.assign(new EventEmitter(),{end:()=>callback({ statusCode:200,headers:{},destroy:()=>{destroyed=true;} })});
    return request;
  });
  const result = await requestPinnedHeaders(new URL("http://example.com"),(await resolve())[0],"GET",new AbortController().signal);
  assert.equal(result.status,200); assert.equal(destroyed,true);
});
test("private, mapped, special-use IPv4/IPv6 and unusual URL encodings are blocked", () => {
  for (const address of ["127.0.0.1","10.1.1.1","172.16.0.1","192.168.0.1","169.254.169.254","100.64.0.1","0.0.0.0","198.18.1.1","224.1.1.1","::1","::","::ffff:127.0.0.1","::ffff:7f00:1","fc00::1","fe80::1","2001:db8::1","2002:7f00:1::","3fff::1"]) assert.equal(isPublicAddress(address),false,address);
  for (const url of ["http://2130706433/","http://0x7f000001/","http://127.1/","http://[::ffff:127.0.0.1]/","http://localhost/","http://service.local/","file:///etc/passwd","https://user:secret@example.com/","http://example.com:3000"]) assert.throws(() => publicHttpUrl(url),url);
  assert.equal(isPublicAddress("8.8.8.8"),true);
  assert.equal(isPublicAddress("2606:4700:4700::1111"),true);
});
test("DNS pin passed to transport; mixed public/private DNS rejects before transport", async () => {
  let calls = 0;
  const result = await checkHttpLink("https://example.com",{ resolve, request: async (_url,address) => { calls++; assert.equal(address.address,"93.184.216.34"); return { status: 200 }; } });
  assert.equal(result.ok,true);
  const blocked = await checkHttpLink("https://example.com",{ resolve: async () => [...await resolve(),{ address: "10.0.0.1",family: 4 }], request: async () => { calls++; return { status: 200 }; } });
  assert.equal(blocked.error,"unsafe_address"); assert.equal(calls,1);
});
test("private redirect cannot reach transport and public redirect DNS is validated again", async () => {
  let calls = 0;
  const blocked = await checkHttpLink("https://example.com", { resolve, request: async () => { calls++; return { status: 302,location: "http://169.254.169.254/latest/meta-data" }; } });
  assert.equal(blocked.error,"unsafe_url"); assert.equal(calls,1);
  const names: string[] = [];
  const rebound = await checkHttpLink("https://example.com", { resolve: async host => { names.push(host); return names.length === 1 ? resolve() : [{ address: "127.0.0.1",family:4 }]; }, request: async () => ({ status: 302,location: "https://next.example.com" }) });
  assert.equal(rebound.error,"unsafe_address"); assert.deepEqual(names,["example.com","next.example.com"]);
});
test("HEAD fallback, bounded redirect loop, remote HTTP failure and hung DNS deadline", async () => {
  assert.equal((await checkHttpLink("http://")).error,"unsafe_url");
  const methods: string[] = [];
  assert.equal((await checkHttpLink("https://example.com",{ resolve,request: async (_u,_a,method) => { methods.push(method); return { status: method === "HEAD" ? 405 : 206 }; } })).ok,true);
  assert.deepEqual(methods,["HEAD","GET"]);
  assert.equal((await checkHttpLink("https://example.com", { resolve, request: async () => ({ status: 301, location: "/again" }) },{ maxRedirects:1 })).error,"redirect_limit");
  const failed = await checkHttpLink("https://example.com",{ resolve,request: async () => ({ status:503 }) });
  assert.equal(failed.error,"http_error"); assert.equal(failed.reviewRequired,true);
  assert.equal((await checkHttpLink("https://example.com", { resolve: () => new Promise(() => {}) },{ timeoutMs:10 })).error,"timeout");
});
test("extracts and deduplicates text/button links; link batches cap sockets", async () => {
  assert.deepEqual(extractPostLinks("[Link](https://example.com/a). https://example.com/a","https://example.com/b"),["https://example.com/a","https://example.com/b"]);
  let active = 0, maximum = 0;
  const result = await checkPostLinks(Array.from({length:9},(_,i) => `https://example.com/${i}`).join(" "),null,{ resolve, request: async () => { maximum = Math.max(maximum,++active); await new Promise(r=>setTimeout(r,1)); active--; return { status:200 }; } });
  assert.equal(result.length,9); assert.equal(maximum,4);
});

test("own site links are trusted even when the server resolves them locally", async () => {
  const { checkHttpLink: check, isOwnSiteHost } = await import("./link-check.server");
  assert.equal(isOwnSiteHost("wesetup.ru"), true);
  assert.equal(isOwnSiteHost("www.wesetup.ru"), true);
  assert.equal(isOwnSiteHost("evil.example"), false);
  let calls = 0;
  const result = await check("https://wesetup.ru/glossary/capa", { resolve: async () => { calls++; return [{ address: "127.0.0.1", family: 4 }]; } });
  assert.equal(result.ok, true); assert.equal(calls, 0);
  const foreign = await check("https://evil.example/", { resolve: async () => [{ address: "127.0.0.1", family: 4 }] });
  assert.equal(foreign.error, "unsafe_address");
});
