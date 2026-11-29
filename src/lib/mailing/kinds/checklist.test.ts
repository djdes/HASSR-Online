import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { mailingKindOptions } from "@/lib/mailing/kinds";
import { buildRecipientContext, withMaxFallback } from "@/lib/mailing/queue";
import { getMailingTemplate } from "@/lib/mailing/templates";

import { checklistCount, checksLabel, defaultChecklistPayload, validateChecklistPayload, type ChecklistMailPayload } from "./checklist-shared";
import { nowrapHyphens, typograph } from "./regular-shared";

/** Неразрывные пробелы типографики — обычными, чтобы сверять тексты. */
const sp = (text: string | undefined) => (text ?? "").replace(/\u00a0/g, " ");

function context(id: string) {
  return buildRecipientContext(
    { id, token: `${id}.sig`, email: "ivan@mail.ru", name: "Иван", companyName: "Кафе «Ромашка»", sphere: "cafe", userId: "u1", organizationId: "o1", contactId: null, links: [], payload: null },
    "https://wesetup.ru"
  );
}

describe("письма на постоянную основу: типографика", () => {
  it("предлоги и союзы не висят, число — с единицей, тире не начинает строку", () => {
    const t = (text: string) => typograph(text).replace(/\u00a0/g, "_");
    assert.equal(t("и в холодильниках"), "и_в_холодильниках");
    assert.equal(t("отметка по QR не снимает"), "отметка по_QR не_снимает");
    assert.equal(t("для проверки"), "для_проверки");
    assert.equal(t("14 дней"), "14_дней");
    assert.equal(t("утром — и вечером"), "утром_— и_вечером");
    assert.equal(t("строка\n\nв абзаце"), "строка\n\nв_абзаце", "переносы строк не трогаются");
    assert.equal(t("[тарифы](https://wesetup.ru/pricing)"), "[тарифы](https://wesetup.ru/pricing)");
    assert.equal(nowrapHyphens("по QR-коду"), 'по <span style="white-space:nowrap">QR-коду</span>');
  });
});

describe("«Чек-лист»: данные и проверка", () => {
  it("зарегистрирован, готовый чек-лист проходит проверку", () => {
    const option = mailingKindOptions().find((k) => k.kind === "checklist");
    assert.equal(option?.label, "Чек-лист");
    const payload = option?.defaultPayload as ChecklistMailPayload;
    assert.deepEqual(payload.sections.map((s) => s.title), ["Каждый день", "Раз в неделю", "Раз в месяц"]);
    assert.equal(checklistCount(payload), 9);
    assert.equal(validateChecklistPayload(payload).ok, true);
  });

  it("разделы: название и пункты обязательны, пустые строки и пустой раздел убираются", () => {
    const base = defaultChecklistPayload();
    assert.equal(validateChecklistPayload({ ...base, sections: [] }).ok, false);
    assert.equal(validateChecklistPayload({ ...base, sections: [{ title: "", items: ["Пункт"] }] }).ok, false);
    assert.equal(validateChecklistPayload({ ...base, sections: [{ title: "Каждый день", items: ["", " "] }] }).ok, false);
    const r = validateChecklistPayload({ ...base, sections: [{ title: "Каждый день", items: ["Пункт", "", "  Второй  "] }, { title: "", items: [] }] });
    assert.ok(r.ok);
    assert.deepEqual(r.payload.sections, [{ title: "Каждый день", items: ["Пункт", "Второй"] }]);
    const many = validateChecklistPayload({ ...base, sections: [{ title: "Каждый день", items: Array.from({ length: 9 }, (_, i) => `Пункт ${i}`) }] });
    assert.ok(!many.ok && /не больше 8/.test(many.error));
  });

  it("склонение счётчика", () => {
    assert.deepEqual([1, 3, 9, 11, 21, 24].map((n) => sp(checksLabel(n))), [
      "1 проверка",
      "3 проверки",
      "9 проверок",
      "11 проверок",
      "21 проверка",
      "24 проверки",
    ]);
  });
});

describe("«Чек-лист»: письмо и каналы", () => {
  it("тёмная шапка с градиентом против тёмной темы Gmail, квадраты, совет, кнопка", async () => {
    const template = getMailingTemplate("checklist");
    assert.ok(template);
    const { ctx, links } = context("cl1");
    const r = await template.render(defaultChecklistPayload(), ctx);
    const html = sp(r.email?.html);
    assert.equal(r.email?.subject, "Чек-лист на неделю: что проверить на кухне");
    assert.match(html, /class="cl-hero" bgcolor="#0b1024" style="[^"]*background-image:linear-gradient\(#0b1024,#0b1024\)/);
    assert.match(html, /Чек-лист на неделю<span[^>]*>&nbsp;·&nbsp;9 проверок<\/span>/);
    assert.equal((html.match(/border:2px solid #5566f6;border-radius:4px/g) ?? []).length, 9, "квадрат на каждый пункт");
    assert.match(html, /Совет\.<\/strong>/);
    assert.match(html, /href="https:\/\/wesetup\.ru\/r\/cl1\.sig\/0"[^>]*>Открыть журналы/);
    assert.deepEqual(links(), ["/journals"]);
    const text = sp(r.email?.text);
    assert.match(text, /КАЖДЫЙ ДЕНЬ\n\[ \] Температура холодильников/);
    assert.match(text, /Отписаться от новостей и предложений: https:\/\/wesetup\.ru\/unsubscribe\/cl1\.sig/);
    const max = withMaxFallback(r);
    assert.match(sp(max.telegram?.text), /<b>Раз в неделю<\/b>\n□ Сроки годности/);
    assert.equal(max.max?.buttonText, "Открыть журналы");
    assert.equal(r.push?.url, "/journals");
  });

  it("тексты экранируются", async () => {
    const template = getMailingTemplate("checklist");
    assert.ok(template);
    const { ctx } = context("cl2");
    const payload = { ...defaultChecklistPayload(), sections: [{ title: "<b>x</b>", items: ["<script>alert(1)</script>"] }] };
    const html = (await template.render(payload, ctx)).email?.html ?? "";
    assert.doesNotMatch(html, /<script>|<b>x<\/b>/);
    assert.match(html, /&lt;script&gt;/);
  });
});
