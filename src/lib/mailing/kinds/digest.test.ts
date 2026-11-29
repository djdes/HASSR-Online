import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { mailingKindOptions } from "@/lib/mailing/kinds";
import { buildRecipientContext, withMaxFallback } from "@/lib/mailing/queue";
import { getMailingTemplate } from "@/lib/mailing/templates";

import { coerceDigestPayload, defaultDigestPayload, emptyDigestItem, validateDigestPayload, type DigestMailPayload } from "./digest-shared";

/** Неразрывные пробелы типографики — обычными, чтобы сверять тексты. */
const sp = (text: string | undefined) => (text ?? "").replace(/\u00a0/g, " ");

function context(id: string) {
  return buildRecipientContext(
    { id, token: `${id}.sig`, email: "ivan@mail.ru", name: "Иван", companyName: "Кафе «Ромашка»", sphere: "cafe", userId: "u1", organizationId: "o1", contactId: null, links: [], payload: null },
    "https://wesetup.ru"
  );
}

describe("«Дайджест»: данные и проверка", () => {
  it("зарегистрирован, готовый выпуск проходит проверку", () => {
    const option = mailingKindOptions().find((k) => k.kind === "digest");
    assert.equal(option?.label, "Дайджест");
    const payload = option?.defaultPayload as DigestMailPayload;
    assert.equal(payload.items.length, 3);
    assert.ok(payload.subject && payload.preheader && payload.headline && payload.intro);
    assert.equal(validateDigestPayload(payload).ok, true);
  });

  it("новости: хотя бы одна, у каждой заголовок и текст, ссылка — безопасная", () => {
    const base = defaultDigestPayload();
    const without = validateDigestPayload({ ...base, items: [] });
    assert.ok(!without.ok && /хотя бы одну новость/.test(without.error));
    assert.equal(validateDigestPayload({ ...base, items: [{ ...base.items[0], title: "" }] }).ok, false);
    assert.equal(validateDigestPayload({ ...base, items: [{ ...base.items[0], text: "" }] }).ok, false);
    const bad = validateDigestPayload({ ...base, items: [{ ...base.items[0], linkUrl: "javascript:alert(1)" }] });
    assert.ok(!bad.ok && /Новость 1/.test(bad.error));
    assert.equal(validateDigestPayload({ ...base, items: [{ ...base.items[0], linkText: "", linkUrl: "" }] }).ok, true);
  });

  it("пустая добавленная карточка молча убирается, лишние — обрезаются", () => {
    const base = defaultDigestPayload();
    const r = validateDigestPayload({ ...base, items: [...base.items, emptyDigestItem()] });
    assert.ok(r.ok && r.payload.items.length === 3);
    const many = coerceDigestPayload({ items: Array.from({ length: 9 }, () => base.items[0]) });
    assert.equal(many.items.length, 5);
  });

  it("тема и кнопка — как у остальных видов", () => {
    const base = defaultDigestPayload();
    assert.equal(validateDigestPayload({ ...base, subject: " " }).ok, false);
    assert.equal(validateDigestPayload({ ...base, headline: "" }).ok, false);
    assert.equal(validateDigestPayload({ ...base, buttonUrl: "javascript:alert(1)" }).ok, false);
    assert.equal(validateDigestPayload({ ...base, buttonText: "", buttonUrl: "" }).ok, true);
  });
});

describe("«Дайджест»: письмо и каналы", () => {
  it("номера новостей, главная на подложке, ссылки с учётом кликов по порядку", async () => {
    const template = getMailingTemplate("digest");
    assert.ok(template);
    const { ctx, links } = context("dg1");
    const r = await template.render(defaultDigestPayload(), ctx);
    const html = sp(r.email?.html);
    assert.equal(r.email?.subject, "Что нового в WeSetup: языки для сотрудников и режим проверки");
    assert.equal(sp(r.email?.preheader), "Три обновления месяца — коротко и по делу, на две минуты чтения.");
    assert.match(html, /<h1[^>]*>Что нового в WeSetup<\/h1>/);
    assert.match(html, /Здравствуйте, Иван!/);
    for (const n of ["01", "02", "03"]) assert.match(html, new RegExp(`>${n}</span>`));
    assert.match(html, /class="dg-item d-tint" bgcolor="#f5f6ff"/);
    assert.equal((html.match(/class="dg-item/g) ?? []).length, 1, "на подложке — только главная");
    assert.match(html, /href="https:\/\/wesetup\.ru\/r\/dg1\.sig\/0"[^>]*>Открыть журналы&nbsp;→/);
    assert.match(html, /href="https:\/\/wesetup\.ru\/r\/dg1\.sig\/2"[^>]*>Открыть кабинет/);
    assert.match(html, /<span style="white-space:nowrap">QR-код<\/span>/);
    assert.match(html, /https:\/\/wesetup\.ru\/unsubscribe\/dg1\.sig/);
    assert.deepEqual(links(), ["/journals", "/inspection", "/dashboard"]);
    // Без картинок письмо не теряет смысла: кроме знака WeSetup картинок нет.
    assert.deepEqual([...new Set(html.match(/<img[^>]*src="([^"]+)"/g)?.map((m) => m.match(/src="([^"]+)"/)?.[1]))].sort(), [
      "https://wesetup.ru/brand/wordmark-dark.png",
      "https://wesetup.ru/brand/wordmark.png",
    ]);
    const text = sp(r.email?.text);
    assert.match(text, /01\. Журналы — на родном языке сотрудника/);
    assert.match(text, /Отписаться от новостей и предложений: https:\/\/wesetup\.ru\/unsubscribe\/dg1\.sig/);
    const max = withMaxFallback(r);
    assert.match(sp(max.telegram?.text), /^<b>Что нового в WeSetup<\/b>/);
    assert.match(sp(max.telegram?.text), /<b>02<\/b> «Пришла проверка»/);
    assert.equal(max.max?.buttonText, "Открыть кабинет");
    assert.equal(r.push?.url, "/dashboard");
  });

  it("короткий текст заменяет список в мессенджерах; тексты экранируются", async () => {
    const template = getMailingTemplate("digest");
    assert.ok(template);
    const { ctx } = context("dg2");
    const base = defaultDigestPayload();
    const payload = { ...base, shortBody: "Коротко: три обновления.", items: [{ ...base.items[0], title: "<script>alert(1)</script>" }] };
    const r = await template.render(payload, ctx);
    assert.doesNotMatch(r.email?.html ?? "", /<script>/);
    assert.match(r.email?.html ?? "", /&lt;script&gt;/);
    assert.match(sp(r.telegram?.text), /Коротко: три обновления\./);
    assert.doesNotMatch(sp(r.telegram?.text), /<b>01<\/b>/);
  });
});
