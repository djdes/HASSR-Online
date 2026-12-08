import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ownJournalPath } from "@/lib/own-journal-schedule";
import { ownJournalSignInHref } from "@/lib/own-journal-sign-in";

describe("QR-код журнала без входа", () => {
  it("страница журнала с окном записи — вход с возвратом к этому окну", () => {
    const href = ownJournalSignInHref("/journals/own/cmabc123", "?fill=1");
    assert.equal(href, `/login?next=${encodeURIComponent(ownJournalPath("cmabc123", true))}`);
    assert.equal(new URL(href ?? "", "https://wesetup.test").searchParams.get("next"), "/journals/own/cmabc123?fill=1");
  });

  it("лишние параметры адреса в возврат не попадают", () => {
    assert.equal(ownJournalSignInHref("/journals/own/cmabc123/", "?utm_source=x&fill=1&next=//evil.example"), `/login?next=${encodeURIComponent("/journals/own/cmabc123?fill=1")}`);
  });

  it("без `fill=1` и на других страницах правило молчит", () => {
    assert.equal(ownJournalSignInHref("/journals/own/cmabc123", ""), null);
    assert.equal(ownJournalSignInHref("/journals/own/cmabc123", "?fill=0"), null);
    assert.equal(ownJournalSignInHref("/journals/own/cmabc123/edit", "?fill=1"), null);
    assert.equal(ownJournalSignInHref("/journals/own", "?fill=1"), null);
    assert.equal(ownJournalSignInHref("/journals/hygiene", "?fill=1"), null);
    assert.equal(ownJournalSignInHref("/api/journals/own/cmabc123", "?fill=1"), null);
  });

  it("адрес с чужими знаками в id не становится возвратом", () => {
    assert.equal(ownJournalSignInHref("/journals/own/a%2Fb", "?fill=1"), null);
    assert.equal(ownJournalSignInHref("/journals/own/..", "?fill=1"), null);
  });
});
