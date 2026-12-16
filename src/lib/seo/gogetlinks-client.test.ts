import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  callGglRead,
  callGglWrite,
  GglCallError,
  GglAuthError,
  GglIsolationError,
  initApiAnythingHome,
  pinGglOverallCampaign,
  saveLocalSession,
  readGglWebmasterSource,
  readGglDonorCatalogPages,
  sendGglFirstMessage,
} from "@/lib/seo/gogetlinks-client.server";
import { decodeWin1251 } from "@/lib/seo/gogetlinks-codec";

test("native review actions use only the selected scoped review and require remote confirmation without POST retries", async () => {
  const previous = process.env.API_ANYTHING_HOME;
  const home = mkdtempSync(join(tmpdir(), "ggl-placement-contract-"));
  process.env.API_ANYTHING_HOME = home;
  const publication = "https://donor.example/article";
  const row = `<tr id="col_row_17548775"><td><a href="/campaign/index/id/884931">WeSetup</a><a href="${publication}">Publication</a><input name="curr_list[]" value="17548775" type="checkbox"></td></tr>`;
  const page = (rows = row) => `<form id="table_form_id"><table id="table_content">${rows}<tr id="col_row_999"><td><input name="curr_list[]" value="999" checked type="checkbox"></td></tr></table><input type="hidden" name="check_run" value="-1"></form><script>ReviewsData.indexFormActionUrl = "/reviewsIndex/accept"; ReviewsData.needEditUrl = "/reviewsIndex/needEdit";</script>`;
  const html = (text: string) => new Response(text,{headers:{"content-type":"text/html; charset=utf-8"}});
  let mode = "accept", posts = 0, applied = false, paidReads = 0;
  const fetchImpl: typeof fetch = async (input,init) => {
    const path = new URL(String(input)).pathname;
    if (init?.method !== "POST") {
      if (mode === "changed") return html(page(row.replace("884931","444")));
      if (path.includes("/paid/")) {
        if (applied) paidReads++;
        return html(page(applied && !["unconfirmed","html"].includes(mode) && (mode !== "delayed" || paidReads >= 3) ? row : ""));
      }
      return html(page(applied && mode === "revision" ? "" : row));
    }
    posts++;
    assert.equal(new Headers(init.headers).get("x-requested-with"),"XMLHttpRequest");
    const fields = new URLSearchParams(String(init.body));
    if (mode === "revision") {
      assert.equal(path,"/reviewsIndex/needEdit");
      assert.deepEqual([...fields.keys()],["end_id","add_to_text"]);
      assert.equal(fields.get("add_to_text"),"Исправьте ссылку, пожалуйста");
    } else {
      assert.equal(path,"/reviewsIndex/accept");
      assert.deepEqual(fields.getAll("curr_list[]"),["17548775"]);
      assert.deepEqual([...fields.keys()].sort(),["check_run","curr_list[]"]);
      assert.equal(fields.get("check_run"),"1");
    }
    if (mode === "false") return Response.json({success:false});
    applied = true;
    if (mode === "lost") throw new Error("lost response after write");
    if (mode === "html") return html("Generic success-looking page");
    return Response.json({success:true});
  };
  const prismaClient = { gglAccount: { findFirst: async () => null }, gglCampaign: { findFirst: async () => ({isWesetup:true}) } };
  const run = (action = "accept",reconcileOnly = false) => callGglWrite({opName:"reviewPlacementAction",args:{ campaignId:884931,reviewId:17548775,donorDomain:"donor.example",publishedUrl:publication,action,comment:"Исправьте ссылку, пожалуйста",reconcileOnly,confirmDelaysMs:[0,0,0] },campaignIdForGuard:"c_ws",idempotencyKey:"fixture",prismaClient,fetchImpl});
  try {
    saveLocalSession([{name:"hash",value:"fixture",domain:"gogetlinks.net",path:"/",expires:-1,httpOnly:true,secure:true}]);
    assert.equal((await run()).status,"applied");
    assert.equal(posts,1);
    assert.equal((await run("accept",true)).status,"applied");
    assert.equal(posts,1,"already-paid reconciliation is read-only");
    for (mode of ["unconfirmed","false","changed","html"]) {
      applied = false; posts = 0;
      await assert.rejects(run(),GglCallError);
      assert.equal(posts,mode === "changed" ? 0 : 1);
    }
    mode = "delayed"; applied = false; posts = 0; paidReads = 0;
    assert.equal((await run()).status,"applied","the paid tab may lag a few seconds behind GGL's success answer");
    assert.equal(posts,1);
    mode = "lost"; applied = false; posts = 0;
    assert.equal((await run()).status,"applied","a lost response may be confirmed by an exact paid record");
    assert.equal(posts,1);
    mode = "unconfirmed"; applied = false; posts = 0;
    await assert.rejects(run("accept",true),GglCallError);
    assert.equal(posts,0,"an ambiguous previous action cannot be posted again");
    mode = "revision"; applied = false; posts = 0;
    assert.equal((await run("request_revision")).status,"applied");
    assert.equal(posts,1);
  } finally {
    if (previous === undefined) delete process.env.API_ANYTHING_HOME; else process.env.API_ANYTHING_HOME = previous;
    rmSync(home,{recursive:true,force:true});
  }
});

test("first contact sends only through the matching composer and verifies the message in history", async () => {
  const pair = "/comp_id/77/site_id/101";
  const body = "Здравствуйте! В какой рубрике выйдет статья?";
  const composer = `<div id="pm_content"></div><form id="post_form">
    <input name="csrf_token" value="composer-fixture"><textarea name="message_value"></textarea>
    </form><script>
    PrivateMessagePersonalData.sendLink = "/privateMessage/send${pair}";
    PrivateMessagePersonalData.loadLink = "/privateMessage/contentPersonal${pair}";
    </script>`;
  const html = (value: string) => new Response(value, { headers: { "content-type": "text/html; charset=utf-8" } });
  let claimed = false;
  let mode: "sent" | "unavailable" | "wrong" | "unconfirmed" = "sent";
  let posts = 0;
  const fetchImpl: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === `/privateMessage/personal${pair}`) {
      if (mode === "unavailable") return html("<script>window.close();</script>");
      if (mode === "wrong") return html(composer.replaceAll("site_id/101", "site_id/102"));
      return html(composer);
    }
    assert.equal(init?.method, "POST");
    assert.equal(new Headers(init?.headers).get("x-requested-with"), "XMLHttpRequest");
    const fields = new URLSearchParams(String(init?.body));
    if (path === `/privateMessage/send${pair}`) {
      posts += 1;
      assert.equal(fields.get("csrf_token"), "composer-fixture");
      assert.equal(fields.get("message_value"), body);
      return Response.json({ success: true });
    }
    assert.equal(path, `/privateMessage/contentPersonal${pair}`);
    assert.equal(fields.get("page"), "0");
    return html(mode === "unconfirmed" ? "<div>Waiting</div>" : `<div>${body}</div>`);
  };
  const send = () => sendGglFirstMessage({
    campaignId: 77, siteId: 101, body,
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
  }, { fetchImpl, skipDbSync: true });
  mode = "unavailable";
  assert.equal(await send(), "unavailable");
  mode = "wrong";
  assert.equal(await send(), "unavailable");
  assert.equal(claimed, false);
  mode = "sent";
  assert.equal(await send(), "sent");
  assert.equal(await send(), "duplicate");
  assert.equal(posts, 1);
  claimed = false;
  mode = "unconfirmed";
  assert.equal(await send(), "unconfirmed");
  assert.equal(await send(), "duplicate");
  assert.equal(posts, 2);
});

test("catalog reads the anchor token from the index and paginates through the observed read-only endpoint", async () => {
  const seen: string[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    seen.push(`${init?.method} ${new URL(String(url)).pathname}`);
    if (init?.method === "GET") {
      assert.equal(new URL(String(url)).search, "");
      return new Response('<script>window.anchorEditToken = "catalog_fixture_token_123";</script>', { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    const fields = new URLSearchParams(String(init?.body));
    assert.equal(fields.get("compaing_id_list[]"), "77");
    assert.equal(fields.get("anchor_token"), "catalog_fixture_token_123");
    assert.equal(fields.get("from_ses"), "1");
    assert.equal(fields.has("condition"), false);
    return Response.json({ success: true, data: `<table>Page ${fields.get("page")}</table>` });
  };
  const result = await readGglDonorCatalogPages({ campaignId: 77, pages: [2, 3] }, { fetchImpl, skipDbSync: true, allowRelogin: false });
  assert.deepEqual(result, [{ page: 2, html: "<table>Page 2</table>" }, { page: 3, html: "<table>Page 3</table>" }]);
  assert.deepEqual(seen, ["GET /searchSites", "POST /searchSites/table", "POST /searchSites/table"]);
});

test("webmaster reads only POST the observed listing/card endpoints, with scoped filters and no purchase", async () => {
  const previous = process.env.API_ANYTHING_HOME;
  process.env.API_ANYTHING_HOME = mkdtempSync(join(tmpdir(), "ggl-webmaster-read-"));
  const seen: string[] = [];
  try {
    saveLocalSession([{ name: "hash", value: "fixture", domain: "gogetlinks.net", path: "/", expires: -1, httpOnly: true, secure: true }]);
    const fetchImpl: typeof fetch = async (url, init) => {
      seen.push(String(url));
      assert.equal(init?.method, "POST");
      const body = new URLSearchParams(String(init?.body));
      if (String(url).endsWith("/reviews/table")) {
        assert.equal(body.get("action"), "request");
        assert.equal(body.get("in_comp_id"), "77");
        assert.equal(body.get("page_num"), "2");
        return Response.json({ success: true, data: "<div>Заявки</div>" });
      }
      assert.equal(String(url), "https://gogetlinks.net/viewSiteInfo");
      assert.equal(body.get("siteId"), "101");
      assert.equal(body.get("type"), "1");
      return new Response("<div>Карточка</div>", { headers: { "content-type": "text/html; charset=utf-8" } });
    };
    const opts = { fetchImpl, skipDbSync: true, allowRelogin: false };
    assert.equal(await readGglWebmasterSource({ kind: "applications", campaignId: 77, page: 2 }, opts), "<div>Заявки</div>");
    assert.equal(await readGglWebmasterSource({ kind: "site", siteId: 101 }, opts), "<div>Карточка</div>");
    await assert.rejects(() => readGglWebmasterSource({ kind: "site", siteId: -1 }, opts));
    assert.deepEqual(seen, ["https://gogetlinks.net/reviews/table", "https://gogetlinks.net/viewSiteInfo"]);
    await assert.rejects(() => readGglWebmasterSource({ kind: "site", siteId: 101 }, { ...opts, fetchImpl: async () => new Response("", { status: 429 }) }), error => error instanceof GglCallError && error.gglClass === "rate");
  } finally {
    if (previous === undefined) delete process.env.API_ANYTHING_HOME; else process.env.API_ANYTHING_HOME = previous;
  }
});

function encodeWin1251Bytes(text: string): Uint8Array<ArrayBuffer> {
  const decoder = new TextDecoder("windows-1251");
  const charToByte = new Map<string, number>();
  for (let b = 0; b <= 255; b++) {
    const ch = decoder.decode(new Uint8Array([b]));
    if (ch && ch !== "\uFFFD") {
      charToByte.set(ch, b);
    }
  }
  const bytes: number[] = [];
  for (const ch of text) {
    bytes.push(charToByte.get(ch) ?? 0x3f);
  }
  const out = new Uint8Array(bytes.length);
  out.set(bytes);
  return out;
}

test("native article upload follows the observed editor/save/table contract and reconciles retries", async (t) => {
  const previousHome = process.env.API_ANYTHING_HOME;
  const tempHome = mkdtempSync(join(tmpdir(), "ggl-native-article-"));
  process.env.API_ANYTHING_HOME = tempHome;
  const title = "График и учёт генеральных уборок в общепите и медицине";
  const bodyHtml = '<p>Уборка &amp; контроль: <a href="https://wesetup.ru/journals-info/general_cleaning">WeSetup</a>.</p>';
  const legacyBody = bodyHtml.replace("/journals-info/general_cleaning", "/zhurnal-generalnyh-uborok");
  const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const html = (value: string) => new Response(encodeWin1251Bytes(value), { headers: { "content-type": "text/html; charset=windows-1251" } });
  const editor = (id = "", campaign = "884931", text = bodyHtml) => `<form action="/articles/save" onsubmit="return article.request(this)">
    <input type="hidden" name="id" value="${id}"><input type="hidden" name="csrf" value="fixture-token">
    <input name="name" value="${id ? escape(title) : ""}"><select name="campaign_id"><option disabled value="" selected>Выберите кампанию</option><option value="${campaign}" ${id ? "selected" : ""}>WeSetup</option></select>
    <textarea name="text" id="tinymce">${id ? text : ""}</textarea><textarea name="announcement"></textarea>
    <input name="meta_title"><textarea name="meta_description"></textarea><input name="meta_keywords"><button type="submit">Сохранить</button></form>`;
  const row = (id: number, name: string) => `<tr><td><a href="/articles/article/id/${id}" rel="modal:open">${escape(name === title ? name.slice(0, 40) + "..." : name)}</a></td></tr>`;
  const prismaClient = {
    gglAccount: { findFirst: async () => null },
    gglCampaign: { findFirst: async ({ where }: { where: { OR: Array<{ gglCampaignId?: number }> } }) => ({
      isWesetup: where.OR.some(c => c.gglCampaignId === 884931),
    }) },
  };
  type Mode = "ok" | "invalid_form" | "foreign_action" | "wrong_campaign" | "validation" | "unconfirmed" | "wrong_body" | "duplicate" | "auth" | "http_error" | "lost_response" | "anchor_failure" | "ambiguous_creation";
  let mode: Mode = "ok";
  let saved = false;
  let saves = 0;
  let requests = 0;
  let anchorSaved = false;
  const anchorTarget = "https://wesetup.ru/journals-info/general_cleaning";
  const anchorRows = new Map<number, string>([[11, anchorTarget]]);
  let nextAnchorId = 22;
  let lastCreatedId = 0;
  const resetAnchors = () => { anchorRows.clear(); anchorRows.set(11, anchorTarget); anchorSaved = false; };
  let anchorWrites = 0;
  const fetchImpl: typeof fetch = async (url, init) => {
    requests++;
    const path = new URL(String(url)).pathname;
    if (path === "/unchors/index/comp_id/884931") {
      assert.equal(init?.method, "GET");
      return html(`<input name="comp_id" value="884931"><script>UnchorsTableData.token = "fixture_anchor";</script><table>${[...anchorRows].map(([id, anchor]) => `<tr><td><input name="uk_id[]" value="${id}"><input name="url[]" value="${anchorTarget}"><input name="unckor[]" value="${anchor}"></td></tr>`).join("")}</table>`);
    }
    if (path === "/unchors/change/token/fixture_anchor/type/save") {
      anchorWrites++;
      const fields = new URLSearchParams(String(init?.body));
      assert.equal(fields.get("url[]"), "https://wesetup.ru/journals-info/general_cleaning");
      assert.equal(fields.get("unckor[]"), "WeSetup");
      assert.equal(fields.get("comp_id"), "884931");
      if (mode === "anchor_failure") return Response.json({ success: false });
      if (fields.get("updated") === "url[]") {
        assert.equal(fields.get("uid"), "");
        lastCreatedId = nextAnchorId++;
        anchorRows.set(lastCreatedId, anchorTarget);
        if (mode === "ambiguous_creation") anchorRows.set(nextAnchorId++, anchorTarget);
      } else {
        assert.equal(fields.get("updated"), "unckor[]");
        assert.equal(fields.get("uid"), String(lastCreatedId), "only updates the row just created for this target");
        assert.notEqual(fields.get("uid"), "11", "preserves the pre-existing bare-URL anchor");
        anchorRows.set(lastCreatedId, "WeSetup");
        anchorSaved = true;
      }
      return Response.json({ success: true });
    }
    if (path === "/articles/article") {
      assert.equal(init?.method, "GET", "the editor is never a save endpoint");
      if (mode === "auth") return new Response("", { status: 401 });
      if (mode === "invalid_form") return html("<html>No editor</html>");
      if (mode === "foreign_action") return html(editor().replace('/articles/save', 'https://other.example/articles/save'));
      return html(editor());
    }
    const fields = new URLSearchParams(String(init?.body));
    if (path === "/articles/table") {
      assert.equal(init?.method, "POST");
      assert.equal(fields.get("campaign"), "884931");
      assert.equal(fields.get("search"), title);
      const oldRows = row(19733, "Чужая статья Yesbeat") + row(19734, title + " — другая редакция");
      return html(`<table>${oldRows}${saved ? row(19800, title) : ""}${mode === "duplicate" ? row(19801, title) : ""}</table>`);
    }
    if (path === "/articles/article/id/19800" || path === "/articles/article/id/19801") {
      assert.equal(init?.method, "GET");
      return html(editor(path.split("/").at(-1), mode === "wrong_campaign" ? "4101" : "884931", mode === "wrong_body" ? "<p>Чужой текст</p>" : bodyHtml));
    }
    assert.equal(path, "/articles/save", "no purchase or message endpoints are called");
    saves++;
    assert.equal(anchorSaved, true, "article links must be registered before saving");
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "manual");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("x-requested-with"), "XMLHttpRequest");
    assert.match(headers.get("content-type")!, /charset=UTF-8/i);
    assert.equal(fields.get("name"), title);
    assert.equal(fields.get("text"), bodyHtml);
    assert.equal(fields.get("campaign_id"), "884931");
    assert.equal(fields.get("csrf"), "fixture-token");
    assert.equal(fields.get("announcement"), "Описание & контроль");
    assert.equal(fields.has("title"), false);
    assert.equal(fields.has("bodyHtml"), false);
    assert.equal(fields.has("campaignId"), false);
    if (mode === "http_error") return new Response("Unavailable", { status: 503 });
    if (mode === "validation") return Response.json({ success: false, data: { error: "Проверьте текст статьи" } });
    saved = mode !== "unconfirmed";
    if (mode === "lost_response") throw new Error("connection closed after saving");
    return Response.json({ success: true, data: {} });
  };
  const upload = (campaignId = "884931") => callGglWrite<{ articleId: number }>({
    opName: "uploadArticle", args: { title, bodyHtml: legacyBody, announcement: "Описание & контроль", campaignId },
    idempotencyKey: "fixture-upload", prismaClient, fetchImpl,
  });
  try {
    await t.test("saves via the form action and confirms exact content in the matching campaign", async () => {
      const result = await upload();
      assert.equal(result.status, "applied");
      assert.equal(result.data?.articleId, 19800);
      assert.equal((result.data as unknown as { bodyHtml: string }).bodyHtml, bodyHtml);
      assert.equal(saves, 1);
      assert.equal(requests, 10);
      assert.equal(anchorWrites, 2);
      assert.equal(anchorRows.get(11), anchorTarget);
      assert.equal((await upload()).data?.articleId, 19800);
      assert.equal(saves, 1, "a retry reuses the saved article");
      assert.equal(anchorWrites, 2);
    });
    for (const badMode of ["invalid_form", "foreign_action", "wrong_campaign", "validation", "unconfirmed", "wrong_body", "duplicate", "http_error"] as const) {
      await t.test(`does not confirm ${badMode}`, async () => {
        mode = badMode;
        resetAnchors();
        saved = ["wrong_campaign", "wrong_body", "duplicate"].includes(mode);
        saves = 0;
        await assert.rejects(upload(), err => err instanceof GglCallError && err.gglClass === "not_applied");
        // A same-title article with other text/campaign is an older version: save ours, never confirm theirs.
        assert.equal(saves, ["validation", "unconfirmed", "http_error", "wrong_campaign", "wrong_body"].includes(mode) ? 1 : 0);
      });
    }
    await t.test("keeps auth failures distinct from unconfirmed saves", async () => {
      mode = "auth"; saved = false; saves = 0; resetAnchors();
      await assert.rejects(upload(), GglAuthError);
      assert.equal(saves, 0);
    });
    await t.test("anchor-registration failure stops before article save", async () => {
      mode = "anchor_failure"; saved = false; saves = 0; resetAnchors();
      await assert.rejects(upload(), err => err instanceof GglCallError && err.gglClass === "not_applied");
      assert.equal(saves, 0);
    });
    await t.test("ambiguous newly created anchor rows do not overwrite an existing anchor or save the article", async () => {
      mode = "ambiguous_creation"; saved = false; saves = 0; resetAnchors();
      await assert.rejects(upload(), err => err instanceof GglCallError && err.gglClass === "not_applied");
      assert.equal(saves, 0);
      assert.ok([...anchorRows.values()].every(value => value === anchorTarget));
    });
    await t.test("closed or foreign article links fail before any request", async () => {
      const before = requests;
      for (const href of ["https://yesbeat.ru/", "https://wesetup.ru/dashboard"]) {
        await assert.rejects(callGglWrite({ opName: "uploadArticle", args: { title, bodyHtml: `<a href="${href}">WeSetup</a>`, campaignId: "884931" }, idempotencyKey: "bad-link", prismaClient, fetchImpl }), GglIsolationError);
      }
      assert.equal(requests, before);
    });
    await t.test("a lost save response is reconciled without a duplicate write", async () => {
      mode = "lost_response"; saved = false; saves = 0; resetAnchors();
      await assert.rejects(upload(), GglCallError);
      assert.equal(saved, true);
      mode = "ok";
      assert.equal((await upload()).data?.articleId, 19800);
      assert.equal(saves, 1);
    });
    await t.test("foreign campaigns fail isolation before any request, including the native field alias", async () => {
      const before = requests;
      await assert.rejects(upload("4101"), GglIsolationError);
      await assert.rejects(callGglWrite({ opName: "uploadArticle", args: { title, bodyHtml, campaign_id: "4101" }, idempotencyKey: "foreign", prismaClient, fetchImpl }), GglIsolationError);
      assert.equal(requests, before);
    });
  } finally {
    if (previousHome === undefined) delete process.env.API_ANYTHING_HOME; else process.env.API_ANYTHING_HOME = previousHome;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

test("callGglRead: <64KB windows-1251 pages with passive layout reCAPTCHA succeed without corrupting Cyrillic", async () => {
  const tempHome = mkdtempSync(join(tmpdir(), "ggl-client-test-"));
  const prevHome = process.env.API_ANYTHING_HOME;
  process.env.API_ANYTHING_HOME = tempHome;

  try {
    // Seed a poisoned tier > 1 in state.json to verify sanitizeGglTierState clears it
    initApiAnythingHome();
    writeFileSync(
      join(tempHome, "state.json"),
      JSON.stringify({ tier: { "gogetlinks/listActiveCampaigns": 2 } }),
      "utf8",
    );
    saveLocalSession([
      {
        name: "PHPSESSID",
        value: "test-sess-123",
        domain: "gogetlinks.net",
        path: "/",
        expires: Math.floor(Date.now() / 1000) + 3600,
        httpOnly: true,
        secure: true,
      },
      {
        name: "hash",
        value: "test-hash-123",
        domain: "gogetlinks.net",
        path: "/",
        expires: Math.floor(Date.now() / 1000) + 3600,
        httpOnly: true,
        secure: true,
      },
    ]);

    const activeCampaignsHtml = `<!doctype html>
<html>
<head>
  <meta charset="windows-1251">
  <script src="https://www.google.com/recaptcha/api.js?onload=recapthcaOnload&render=explicit" async defer></script>
</head>
<body>
  <div class="g-recaptcha" data-sitekey="abc"></div>
  <table class="finance__table"><tbody><tr><td id="balance">8 936,06</td></tr></tbody></table>
  <div id="table-content">
    <table>
      <tbody>
        <tr id="comp_row_0">
          <td class="table-checkbox"><input class="check-box-comp-id" type="checkbox" value="884931"></td>
          <td data-th="Кампания">
            <div class="table__td">
              <a href="/campaign/index/id/884931">WeSetup электронные журналы ХАССП</a>
              <div><a class="text-primary-100" href="https://wesetup.ru">wesetup.ru</a></div>
            </div>
          </td>
          <td data-th="Видимость"><a href="#">Доступна</a></td>
          <td data-th="Контроль качества"><a href="#">Автозамена</a></td>
          <td data-th="Потрачено (за месяц/всего)"><a href="#">0 Р</a></td>
          <td data-th="Ссылки"><a href="#">0</a></td>
        </tr>
      </tbody>
    </table>
  </div>
</body>
</html>`;

    const emptyPaidHtml = `<!doctype html>
<html>
<head>
  <meta charset="windows-1251">
  <script src="https://www.google.com/recaptcha/api.js?onload=recapthcaOnload&render=explicit"></script>
</head>
<body>
  <div class="g-recaptcha"></div>
  <table class="finance__table"><tbody><tr><td>8 936,06</td></tr></tbody></table>
  <div id="table_content">
    <table><tbody><tr><td colspan="10" class="text-center">Ссылок по этой кампании пока нет</td></tr></tbody></table>
  </div>
</body>
</html>`;

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/campaigns")) {
        const bytes = encodeWin1251Bytes(activeCampaignsHtml);
        assert.ok(bytes.length < 64_000);
        assert.match(decodeWin1251(bytes), /электронные журналы ХАССП/);
        return new Response(bytes, {
          status: 200,
          headers: { "content-type": "text/html; charset=windows-1251" },
        });
      }
      if (url.includes("/reviews/paid/in_comp_id/884931")) {
        return new Response(encodeWin1251Bytes(emptyPaidHtml), {
          status: 200,
          headers: { "content-type": "text/html; charset=windows-1251" },
        });
      }
      if (url.includes("/reviews/propocal")) {
        // GoGetLinks redirects empty review tabs to /reviews/request (unaccepted spam offers)
        return new Response("", {
          status: 302,
          headers: { location: "https://gogetlinks.net/reviews/request" },
        });
      }
      throw new Error(`Unexpected URL in mockFetch: ${url}`);
    };

    const campaigns = await callGglRead<Array<Record<string, string>>>(
      "listActiveCampaigns",
      undefined,
      { fetchImpl: mockFetch, skipDbSync: true, allowRelogin: false },
    );
    assert.equal(campaigns.length, 1);
    assert.equal(campaigns[0].campaignId, "884931");
    assert.equal(campaigns[0].name, "WeSetup электронные журналы ХАССП");
    assert.equal(campaigns[0].domain, "wesetup.ru");
    assert.equal(campaigns[0].siteUrl, "https://wesetup.ru/");

    const brandPrimaryCampaigns = await callGglRead<Array<Record<string, string>>>(
      "listActiveCampaigns",
      undefined,
      {
        fetchImpl: async () =>
          new Response(
            encodeWin1251Bytes(
              activeCampaignsHtml.replace(
                '<div><a class="text-primary-100" href="https://wesetup.ru">wesetup.ru</a></div>',
                '<div class="small"><a href="http://wesetup.ru/" target="_blank" class="tw-text-brand-primary">wesetup.ru</a></div>',
              ),
            ),
            {
              status: 200,
              headers: { "content-type": "text/html; charset=windows-1251" },
            },
          ),
        skipDbSync: true,
        allowRelogin: false,
      },
    );
    assert.equal(brandPrimaryCampaigns.length, 1);
    assert.equal(brandPrimaryCampaigns[0].domain, "wesetup.ru");
    assert.equal(brandPrimaryCampaigns[0].siteUrl, "http://wesetup.ru/");

    const paidRows = await callGglRead<unknown[]>(
      "listCampaignPaidLinks",
      { campaignId: "884931" },
      { fetchImpl: mockFetch, skipDbSync: true, allowRelogin: false },
    );
    assert.deepEqual(paidRows, []);

    const inProgressRows = await callGglRead<unknown[]>(
      "listReviewsByTab",
      { tab: "in_progress" },
      { fetchImpl: mockFetch, skipDbSync: true, allowRelogin: false },
    );
    assert.deepEqual(inProgressRows, []);
  } finally {
    if (prevHome === undefined) delete process.env.API_ANYTHING_HOME;
    else process.env.API_ANYTHING_HOME = prevHome;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

test("callGglRead: genuine reCAPTCHA interstitial page is still rejected as blocked", async () => {
  const tempHome = mkdtempSync(join(tmpdir(), "ggl-client-block-"));
  const prevHome = process.env.API_ANYTHING_HOME;
  process.env.API_ANYTHING_HOME = tempHome;

  try {
    saveLocalSession([
      {
        name: "PHPSESSID",
        value: "test-sess-block",
        domain: "gogetlinks.net",
        path: "/",
        expires: Math.floor(Date.now() / 1000) + 3600,
        httpOnly: true,
        secure: true,
      },
      {
        name: "hash",
        value: "test-hash-block",
        domain: "gogetlinks.net",
        path: "/",
        expires: Math.floor(Date.now() / 1000) + 3600,
        httpOnly: true,
        secure: true,
      },
    ]);

    const realChallengeHtml = `<!doctype html>
<html>
<head><title>Prove your humanity</title></head>
<body>
  <h1>Prove your humanity</h1>
  <div class="g-recaptcha" data-sitekey="real-wall"></div>
</body>
</html>`;

    await assert.rejects(
      () =>
        callGglRead("listMessageThreads", undefined, {
          fetchImpl: async () =>
            new Response(realChallengeHtml, {
              status: 200,
              headers: { "content-type": "text/html; charset=utf-8" },
            }),
          skipDbSync: true,
          allowRelogin: false,
        }),
      (err: unknown) => err instanceof GglCallError && err.gglClass === "blocked",
    );
  } finally {
    if (prevHome === undefined) delete process.env.API_ANYTHING_HOME;
    else process.env.API_ANYTHING_HOME = prevHome;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

test("callGglWrite + pinGglOverallCampaign: executes 5-step modal creation without set_prices_to_all and enforces wesetup.ru isolation", async () => {
  const tempHome = mkdtempSync(join(tmpdir(), "ggl-client-write-"));
  const prevHome = process.env.API_ANYTHING_HOME;
  process.env.API_ANYTHING_HOME = tempHome;

  try {
    saveLocalSession([
      {
        name: "PHPSESSID",
        value: "test-sess-write",
        domain: "gogetlinks.net",
        path: "/",
        expires: Math.floor(Date.now() / 1000) + 3600,
        httpOnly: true,
        secure: true,
      },
      {
        name: "hash",
        value: "test-hash-cookie",
        domain: "gogetlinks.net",
        path: "/",
        expires: Math.floor(Date.now() / 1000) + 3600,
        httpOnly: true,
        secure: true,
      },
    ]);

    const calledUrls: string[] = [];
    let savedBody = "";

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calledUrls.push(url);
      if (url === "https://gogetlinks.net/campaign") {
        const html = `<form><input type="hidden" name="token" value="deadbeef1234"><script>var stopWords = ["казино"];</script><input name="link[1]" value="240"></form>`;
        return new Response(html, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }
      if (url === "https://gogetlinks.net/campaign/checkUrl") {
        return new Response(JSON.stringify({ error: "" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/unchors/change/token/deadbeef1234/type/save")) {
        return new Response(JSON.stringify({ error: "", count: 1 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/campaign/exist/type/find_exists")) {
        return new Response(JSON.stringify({ exist: false }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === "https://gogetlinks.net/campaign/save") {
        savedBody = String(init?.body ?? "");
        return new Response(
          JSON.stringify({ error: "", params: { redirect_url: "/searchSites" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === "https://gogetlinks.net/campaigns/setOverallCampaignId") {
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected write URL: ${url}`);
    };

    const mockPrisma = {
      gglAccount: { findFirst: async () => null, update: async () => ({}) },
      gglCampaign: {
        findFirst: async ({ where }: { where: { OR?: Array<{ gglCampaignId?: number }> } }) => {
          const isWs = where.OR?.some((c) => c.gglCampaignId === 884931);
          const isLegacy = where.OR?.some((c) => c.gglCampaignId === 4101);
          if (isWs) return { isWesetup: true };
          if (isLegacy) return { isWesetup: false };
          return null;
        },
      },
    };

    // Rejects non-wesetup domain before touching network
    await assert.rejects(
      () =>
        callGglWrite({
          opName: "createOrUpdateCampaign",
          args: { name: "Чужой сайт", siteUrl: "https://yesbeat.ru" },
          idempotencyKey: "bad-domain-1",
          prismaClient: mockPrisma,
          fetchImpl: mockFetch,
        }),
      GglIsolationError,
    );
    assert.equal(calledUrls.length, 0);

    // Executes 5-step modal creation for wesetup.ru without set_prices_to_all
    const created = await callGglWrite({
      opName: "createOrUpdateCampaign",
      args: {
        name: "WeSetup электронные журналы ХАССП казино",
        siteUrl: "https://wesetup.ru",
      },
      idempotencyKey: "create-ws-modal-1",
      prismaClient: mockPrisma,
      fetchImpl: mockFetch,
    });
    assert.equal(created.status, "applied");
    assert.equal(calledUrls.length, 5);
    const savedParams = new URLSearchParams(savedBody);
    assert.equal(savedParams.get("token"), "deadbeef1234");
    assert.equal(savedParams.get("url_mask"), "wesetup.ru");
    assert.equal(savedParams.get("comp_name"), "WeSetup электронные журналы ХАССП");
    assert.equal(savedParams.has("set_prices_to_all"), false);

    // Rejects pinning legacy campaign #4101
    await assert.rejects(
      () =>
        pinGglOverallCampaign(4101, {
          prismaClient: mockPrisma,
          fetchImpl: mockFetch,
          idempotencyKey: "pin-legacy-4101",
        }),
      GglIsolationError,
    );

    // Pins wesetup.ru campaign #884931
    await pinGglOverallCampaign(884931, {
      prismaClient: mockPrisma,
      fetchImpl: mockFetch,
      idempotencyKey: "pin-ws-884931",
    });
    assert.ok(calledUrls.includes("https://gogetlinks.net/campaigns/setOverallCampaignId"));
  } finally {
    if (prevHome === undefined) delete process.env.API_ANYTHING_HOME;
    else process.env.API_ANYTHING_HOME = prevHome;
    rmSync(tempHome, { recursive: true, force: true });
  }
});
