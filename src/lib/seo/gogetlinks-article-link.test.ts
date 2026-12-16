import assert from "node:assert/strict";
import test from "node:test";
import { alignArticleLinkWithSlot } from "@/lib/seo/gogetlinks-article-link";

const target = "https://wesetup.ru/journals-info/general_cleaning";
const anchor = "журнал проведения генеральных уборок";

test("rewrites a stale wesetup link to the slot target and anchor", () => {
  const body = '<p>См. <a href="https://wesetup.ru/sanpin-2-3-2-4-4282-26" target="_blank">wesetup.ru</a> и <a href="https://rospotrebnadzor.ru">РПН</a>.</p>';
  const result = alignArticleLinkWithSlot(body, target, anchor);
  assert.equal(result.status, "rewritten");
  assert.equal(
    result.bodyHtml,
    `<p>См. <a href="${target}" target="_blank">${anchor}</a> и <a href="https://rospotrebnadzor.ru">РПН</a>.</p>`,
  );
  assert.equal(alignArticleLinkWithSlot(result.bodyHtml, target, anchor).status, "ok");
});

test("reports a missing or ambiguous wesetup link instead of guessing", () => {
  assert.equal(alignArticleLinkWithSlot("<p>Без ссылок</p>", target, anchor).status, "no_link");
  const two = '<a href="https://wesetup.ru/a">a</a> <a href="https://www.wesetup.ru/b">b</a>';
  assert.equal(alignArticleLinkWithSlot(two, target, anchor).status, "several_links");
});

test("keeps a body that already matches", () => {
  const body = `<a href="${target}">${anchor}</a>`;
  assert.deepEqual(alignArticleLinkWithSlot(body, target, anchor), { status: "ok", bodyHtml: body });
});
