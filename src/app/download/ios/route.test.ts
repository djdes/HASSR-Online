import assert from "node:assert/strict";
import test from "node:test";

import { isPublicCacheablePage } from "@/lib/robots-txt";

import { GET } from "./route";

function get(cookie?: string) {
  return GET(new Request("https://wesetup.ru/download/ios", cookie ? { headers: { cookie } } : {}));
}

test("/download/ios ведёт на инструкцию установки для iPhone относительным адресом", () => {
  const response = get();
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "/iphone");
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("/download/ios — на языке посетителя; языки без своей страницы — русская", () => {
  assert.equal(get("wesetup.site-locale=en").headers.get("location"), "/en/iphone");
  assert.equal(get("other=1; wesetup.site-locale=uz").headers.get("location"), "/uz/iphone");
  assert.equal(get("wesetup.site-locale=de").headers.get("location"), "/iphone");
  assert.equal(get("wesetup.site-locale=xx").headers.get("location"), "/iphone");
});

test("ответ зависит от куки — proxy не ставит ему публичный кэш", () => {
  assert.equal(isPublicCacheablePage("/download/ios"), false);
});
