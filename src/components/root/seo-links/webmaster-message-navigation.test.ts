import { test } from "node:test";
import assert from "node:assert/strict";
import { copyAndOpenGgl, GGL_CATALOG_URL, gglPersonalMessageUrl } from "./webmaster-message-navigation";

test("only a confirmed open composer offers a personal link", () => {
  for (const state of [false, null]) assert.equal(gglPersonalMessageUrl(state, 884931, 254386), null);
  assert.equal(gglPersonalMessageUrl(true, null, 254386), null);
  assert.equal(gglPersonalMessageUrl(true, 884931, -1), null);
  assert.equal(gglPersonalMessageUrl(true, 884931, 254386), "https://gogetlinks.net/privateMessage/personal/comp_id/884931/site_id/254386");
  assert.equal(GGL_CATALOG_URL, "https://gogetlinks.net/searchSites");
  assert.equal(new URL(GGL_CATALOG_URL).search, "");
});

test("opens synchronously without waiting for clipboard permission", async () => {
  let finish!: () => void;
  const calls: string[] = [];
  const result = copyAndOpenGgl("draft", GGL_CATALOG_URL, text => {
    calls.push(text);
    return new Promise(resolve => { finish = resolve; });
  }, href => { calls.push(href); });
  assert.deepEqual(calls, ["draft", GGL_CATALOG_URL]);
  finish();
  await result;
});

test("clipboard errors still open the catalog and are reported to the caller", async () => {
  let opened = 0;
  await assert.rejects(copyAndOpenGgl("draft", GGL_CATALOG_URL, () => { throw Error("denied"); }, () => { opened++; }), /denied/);
  assert.equal(opened, 1);
});

test("empty draft opens the catalog without using clipboard", async () => {
  let opened = 0;
  await copyAndOpenGgl("", GGL_CATALOG_URL, async () => { assert.fail("clipboard should not run"); }, () => { opened++; });
  assert.equal(opened, 1);
});
