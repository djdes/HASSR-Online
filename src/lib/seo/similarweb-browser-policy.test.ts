import { test } from "node:test";
import assert from "node:assert/strict";
import { isSimilarwebBrowserUrl, ownsSimilarwebLogin } from "./similarweb-browser-policy";

test("login browser allows provider HTTPS and blocks local, lookalike and credential URLs", () => {
  for (const url of ["https://pro.similarweb.com/", "https://account.similarweb.com/login", "https://static-us-east-1.similarcdn.com/app.js", "https://accounts.google.com/", "https://pro.similarweb.com:443/"]) assert.equal(isSimilarwebBrowserUrl(url), true, url);
  for (const url of ["http://pro.similarweb.com/", "https://127.0.0.1/", "https://192.168.33.3/", "https://[::1]/", "file:///etc/passwd", "data:text/html,hi", "https://similarweb.com.evil.test/", "https://evilsimilarweb.com/", "https://user:secret@pro.similarweb.com/", "https://pro.similarweb.com:3002/", "not a url"]) assert.equal(isSimilarwebBrowserUrl(url), false, url);
});

test("only the session owner can access a live login, including the expiry boundary", () => {
  assert.equal(ownsSimilarwebLogin("root1", "root1", 1001, 1000), true);
  assert.equal(ownsSimilarwebLogin("root1", "root2", 1001, 1000), false);
  assert.equal(ownsSimilarwebLogin("root1", "root1", 1000, 1000), false);
  assert.equal(ownsSimilarwebLogin("root1", "root1", 999, 1000), false);
});
