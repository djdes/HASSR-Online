import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_INCLUDED_TEXT,
  DEFAULT_PROPOSAL_TIER_DRAFTS,
  clientDocumentRecipients,
  clientDocumentsDateFormatter,
  clientProposalSchema,
  defaultAddressee,
  defaultGreeting,
  defaultProposalMessage,
  deliverableEmail,
  includedFromText,
  invoiceDefaultPoints,
  invoiceDialogDefaults,
  invoiceDraft,
  objectsDraftError,
  proposalDialogFields,
  proposalLastSent,
  proposalNetworkPreview,
  proposalPhoneDraftError,
  PROPOSAL_PHONE_START,
  proposalLookCompareRub,
  proposalLookError,
  proposalLookStart,
  proposalPhoneValue,
  proposalPrefillFromAudit,
  proposalPromoCode,
  proposalRequestBody,
  proposalSendStart,
  tierDraftsToTiers,
  type ProposalDraft,
} from "./client-documents";
import {
  DEFAULT_INDIVIDUAL_TIERS,
  PREMIUM_INCLUDED_DEFAULT,
  individualDraftError,
  individualNetworkLine,
  proposalAboutDefault,
  type IndividualPrices,
} from "./proposal/individual";
import { PROPOSAL_LAYOUTS } from "./proposal/layouts";
import { mskToday } from "./proposal/validity";
import { DEFAULT_PLAN_RATES, MAX_POINTS, planPeriodPriceRub } from "./tariff-plans";

test("recipients: owner and accountant first, company and staff after, technical and duplicate addresses dropped", () => {
  const list = clientDocumentRecipients({
    owner: { name: "Ольга Руководитель", email: "olga@cafe.example" },
    company: { emails: ["info@cafe.example", "OLGA@cafe.example"], accountantEmail: "buh@cafe.example" },
    people: [
      { id: "1", name: "Повар", email: "79990000000@org.staff.local", isActive: true, archived: false, isRoot: false },
      { id: "2", name: "Мария", email: "maria@cafe.example", isActive: true, archived: false, isRoot: false },
      { id: "3", name: "Уволен", email: "old@cafe.example", isActive: false, archived: false, isRoot: false },
    ],
  });
  assert.deepEqual(
    list.map((item) => [item.email, item.source]),
    [
      ["olga@cafe.example", "owner"],
      ["buh@cafe.example", "accountant"],
      ["info@cafe.example", "company"],
      ["maria@cafe.example", "person"],
    ],
  );
  assert.deepEqual(clientDocumentRecipients(null), []);
  assert.equal(deliverableEmail("x@y.local.haccp"), null);
});

test("addressee and greeting come from the director, declined", () => {
  assert.equal(defaultAddressee({ name: "КУЛИКОВА ВИКТОРИЯ ВИКТОРОВНА", post: "ГЕНЕРАЛЬНЫЙ ДИРЕКТОР" }), "Генеральному директору Куликовой Виктории Викторовне");
  assert.equal(defaultGreeting("КУЛИКОВА ВИКТОРИЯ ВИКТОРОВНА"), "Уважаемая Виктория Викторовна!");
  assert.equal(defaultAddressee({ name: "Смирнов Иван Петрович", post: null }), "Руководителю Смирнову Ивану Петровичу");
  assert.equal(defaultAddressee({ name: null, post: "Директор" }), null);
  assert.equal(defaultGreeting("Куликова Виктория Викторовна"), "Уважаемая Виктория Викторовна!");
  assert.equal(defaultGreeting(null), "Добрый день!");
});

test("proposal form defaults: Standard, extras on, empty strings become null", () => {
  const parsed = clientProposalSchema.parse({ addressee: "", greeting: "  ", promoCode: "" });
  assert.deepEqual(parsed, {
    layout: "detailed",
    plan: "standard",
    addressee: null,
    greeting: null,
    extras: { ppk: true, equipment: true },
    promoCode: null,
    individual: null,
    about: null,
    included: null,
    validUntil: null,
    phone: null,
    freeze: true,
  });
});

test("proposal layout: «Подробно» by default, a known variant is kept, anything else is rejected", () => {
  assert.equal(clientProposalSchema.parse({}).layout, "detailed");
  assert.equal(clientProposalSchema.parse({ layout: "letter" }).layout, "letter");
  for (const layout of ["short", "faq", "detailed"] as const) assert.equal(clientProposalSchema.parse({ layout }).layout, layout);
  assert.equal(clientProposalSchema.safeParse({ layout: "bogus" }).success, false);
  assert.equal(clientProposalSchema.safeParse({ layout: null }).success, false);
});

const firstIssue = (input: unknown) => {
  const result = clientProposalSchema.safeParse(input);
  assert.equal(result.success, false, "должно не пройти");
  return result.error?.issues[0]?.message;
};

test("individual prices: a valid grid parses, the cycle defaults to month", () => {
  const parsed = clientProposalSchema.parse({ plan: "premium", individual: { cycle: "year", tiers: DEFAULT_INDIVIDUAL_TIERS } });
  assert.deepEqual(parsed.individual, { cycle: "year", tiers: [...DEFAULT_INDIVIDUAL_TIERS], objects: null });
  assert.equal(clientProposalSchema.parse({ individual: { tiers: [{ from: 1, priceRub: 2299 }] } }).individual?.cycle, "month");
  assert.equal(clientProposalSchema.parse({ individual: null }).individual, null);
});

test("individual prices: invalid rows are rejected with plain Russian messages", () => {
  assert.equal(firstIssue({ individual: { tiers: [{ from: 2, priceRub: 2299 }] } }), "Первая строка цен — с 1 объекта");
  assert.equal(
    firstIssue({ individual: { tiers: [{ from: 1, priceRub: 2299 }, { from: 1, priceRub: 1799 }] } }),
    "В каждой следующей строке объектов должно быть больше (до 9 999)",
  );
  assert.equal(firstIssue({ individual: { tiers: Array.from({ length: 7 }, (_, i) => ({ from: i * 10 + 1, priceRub: 1000 })) } }), "Не больше 6 строк цен");
  const price = "Укажите цену за объект в каждой строке — от 1 до 1 000 000 ₽";
  assert.equal(firstIssue({ individual: { tiers: [{ from: 1, priceRub: 1_000_001 }] } }), price);
  assert.equal(clientProposalSchema.parse({ individual: { tiers: [{ from: 1, priceRub: 1_000_000 }] } }).individual?.tiers[0].priceRub, 1_000_000);
  assert.equal(firstIssue({ individual: { tiers: [{ from: 1, priceRub: 0 }] } }), price);
  assert.equal(firstIssue({ individual: { tiers: [{ from: 1, priceRub: 1999.5 }] } }), price);
  assert.equal(firstIssue({ individual: { tiers: [] } }), "Добавьте хотя бы одну строку цен");
});

test("intro and «Что входит»: limits, blank lines dropped, empty becomes null", () => {
  assert.equal(clientProposalSchema.parse({ about: "   " }).about, null);
  assert.equal(clientProposalSchema.parse({ about: "я".repeat(400) }).about?.length, 400);
  assert.equal(firstIssue({ about: "я".repeat(401) }), "Вступление — не больше 400 знаков");
  assert.deepEqual(clientProposalSchema.parse({ included: ["  Первый  ", "", "   ", "Второй"] }).included, ["Первый", "Второй"]);
  assert.equal(clientProposalSchema.parse({ included: ["", " "] }).included, null);
  // 8 строк, две из них пустые, — 6 пунктов: проходит.
  assert.equal(clientProposalSchema.parse({ included: [...Array.from({ length: 6 }, (_, i) => `Пункт ${i + 1}`), "", " "] }).included?.length, 6);
  assert.equal(firstIssue({ included: Array.from({ length: 8 }, (_, i) => `Пункт ${i + 1}`) }), "В списке «Что входит» — не больше 7 пунктов");
  assert.equal(firstIssue({ included: ["я".repeat(161)] }), "Пункт списка «Что входит» — не больше 160 знаков");
});

test("promo code is not applied together with individual prices", () => {
  const individual = { cycle: "month" as const, tiers: [...DEFAULT_INDIVIDUAL_TIERS] };
  assert.equal(proposalPromoCode({ promoCode: "ROMASHKA10", individual }), null);
  assert.equal(proposalPromoCode({ promoCode: "ROMASHKA10", individual: null }), "ROMASHKA10");
});

const ABOUT = proposalAboutDefault(true);

function draft(overrides: Partial<ProposalDraft> = {}): ProposalDraft {
  return {
    layout: "detailed",
    plan: "premium",
    addressee: "Генеральному директору Ивановой Анне Сергеевне",
    greeting: "Уважаемая Анна Сергеевна!",
    extras: { ppk: true, equipment: true },
    promoCode: "ROMASHKA10",
    individual: { on: true, cycle: "year", tiers: [{ from: "1", price: "2299" }, { from: "50", price: "1799" }], objects: "" },
    about: ABOUT,
    aboutDefault: ABOUT,
    includedText: PREMIUM_INCLUDED_DEFAULT.join("\n"),
    validUntil: "",
    phone: null,
    ...overrides,
  };
}

test("dialog body: individual prices on — the grid as numbers, no promo code, default texts as null; the API accepts it", () => {
  const body = proposalRequestBody(draft());
  assert.equal(body.promoCode, null);
  assert.deepEqual(body.individual, { cycle: "year", tiers: [{ from: 1, priceRub: 2299 }, { from: 50, priceRub: 1799 }], objects: null });
  assert.equal(body.about, null);
  assert.equal(body.included, null);
  const parsed = clientProposalSchema.safeParse(body);
  assert.equal(parsed.success, true);
  assert.deepEqual(parsed.data?.individual, body.individual);
});

test("dialog body: edited texts go as typed, the list only for Premium, individual prices off keep the promo code", () => {
  const edited = proposalRequestBody(draft({ about: "  Сеть кафе  на 120 точек. ", includedText: "Первый пункт\n\n  Второй  пункт \n" }));
  assert.equal(edited.about, "Сеть кафе на 120 точек.");
  assert.deepEqual(edited.included, ["Первый пункт", "Второй пункт"]);
  assert.equal(proposalRequestBody(draft({ plan: "standard", includedText: "Первый пункт" })).included, null);
  const off = proposalRequestBody(draft({ individual: { on: false, cycle: "month", tiers: [], objects: "" } }));
  assert.equal(off.individual, null);
  assert.equal(off.promoCode, "ROMASHKA10");
  assert.equal(proposalRequestBody(draft({ individual: { on: false, cycle: "month", tiers: [], objects: "" }, promoCode: "" })).promoCode, null);
  // Пустое вступление — текст по умолчанию на сервере.
  assert.equal(proposalRequestBody(draft({ about: "   " })).about, null);
});

test("dialog draft: empty fields stay invalid, so the row check blocks the PDF and sending", () => {
  assert.deepEqual(tierDraftsToTiers([{ from: "1", price: "2299" }]), [{ from: 1, priceRub: 2299 }]);
  assert.equal(individualDraftError(tierDraftsToTiers([{ from: "1", price: "" }])), "price");
  assert.equal(individualDraftError(tierDraftsToTiers([{ from: "1", price: "2299" }, { from: "", price: "1799" }])), "order");
  assert.deepEqual(includedFromText("  Один \n\n Два  три \n"), ["Один", "Два три"]);
});

test("dialog body: the variant goes along; fields the variant hides go as null («Коротко» — no greeting, not «Подробно» — no intro and list)", () => {
  const typed = { greeting: "Уважаемая Анна Сергеевна!", about: "x", plan: "premium" as const, includedText: "a\nb" };
  const short = proposalRequestBody(draft({ ...typed, layout: "short" }));
  assert.equal(short.layout, "short");
  assert.equal(short.greeting, null);
  assert.equal(short.about, null);
  assert.equal(short.included, null);
  for (const layout of ["faq", "letter"] as const) {
    const body = proposalRequestBody(draft({ ...typed, layout }));
    assert.equal(body.layout, layout);
    assert.equal(body.greeting, "Уважаемая Анна Сергеевна!", layout);
    assert.equal(body.about, null, layout);
    assert.equal(body.included, null, layout);
  }
  const detailed = proposalRequestBody(draft({ ...typed, layout: "detailed" }));
  assert.equal(detailed.layout, "detailed");
  assert.equal(detailed.greeting, "Уважаемая Анна Сергеевна!");
  assert.equal(detailed.about, "x");
  assert.deepEqual(detailed.included, ["a", "b"]);
  // Тело с вариантом проходит схему API.
  assert.equal(clientProposalSchema.parse(short).layout, "short");
  assert.equal(clientProposalSchema.parse(short).greeting, null);
});

const OBJECTS_MESSAGE = "Объектов у клиента — целое число от 1 до 9 999";
const GRID = [...DEFAULT_INDIVIDUAL_TIERS];

/** Сегодня + n дней по Москве, «ГГГГ-ММ-ДД». */
function mskDay(offsetDays: number): string {
  return mskToday(new Date(Date.now() + offsetDays * 86_400_000));
}

test("objects and validity date: accepted in range, rejected with plain Russian messages", () => {
  const parsed = clientProposalSchema.parse({ individual: { cycle: "month", tiers: GRID, objects: 120 }, validUntil: mskDay(10) });
  assert.equal(parsed.individual?.objects, 120);
  assert.equal(parsed.validUntil, mskDay(10));
  assert.equal(clientProposalSchema.parse({ individual: { cycle: "month", tiers: GRID } }).individual?.objects, null);
  for (const bad of [0, 10000, 2.5]) assert.equal(firstIssue({ individual: { cycle: "month", tiers: GRID, objects: bad } }), OBJECTS_MESSAGE, String(bad));
  assert.equal(firstIssue({ validUntil: mskDay(-2) }), "Срок действия цен не может быть раньше сегодняшнего дня");
  assert.equal(firstIssue({ validUntil: mskDay(400) }), "Срок действия цен — не дальше чем через год");
  assert.equal(firstIssue({ validUntil: "31.12.2026" }), "Срок действия цен — дата в формате ГГГГ-ММ-ДД");
  assert.equal(clientProposalSchema.parse({ validUntil: "" }).validUntil, null);
});

test("dialog body: objects as a number (empty → null), validity date as typed (empty → null)", () => {
  const body = proposalRequestBody(draft({ individual: { on: true, cycle: "month", tiers: [{ from: "1", price: "2299" }], objects: " 120 " }, validUntil: mskDay(30) }));
  assert.equal(body.individual?.objects, 120);
  assert.equal(body.validUntil, mskDay(30));
  assert.equal(clientProposalSchema.safeParse(body).success, true);
  assert.equal(proposalRequestBody(draft()).individual?.objects, null);
  assert.equal(proposalRequestBody(draft()).validUntil, null);
});

/** Поля отправки, которых в старых записях аудита нет: по умолчанию. */
const NO_DELIVERY = {
  addressee: null,
  greeting: null,
  validUntil: null,
  promoCode: null,
  subject: null,
  message: null,
  to: [] as string[],
  telegram: [] as string[],
  max: [] as string[],
  attachPdf: true,
  phone: null,
  phoneKnown: false,
  freeze: true,
};

test("prefill from the last sent KP: plan, extras, prices with objects and texts; broken parts fall back", () => {
  const details = {
    plan: "premium",
    extras: { ppk: false, equipment: true },
    individual: { cycle: "year", tiers: GRID, objects: 120 },
    about: "  Сеть кафе на 120 точек. ",
    included: ["Первый пункт", "Второй пункт"],
    promoCode: null,
    to: ["client@cafe.example"],
  };
  assert.deepEqual(proposalPrefillFromAudit(details), {
    layout: "detailed",
    plan: "premium",
    extras: { ppk: false, equipment: true },
    individual: { cycle: "year", tiers: GRID, objects: 120 },
    about: "Сеть кафе на 120 точек.",
    included: ["Первый пункт", "Второй пункт"],
    ...NO_DELIVERY,
    to: ["client@cafe.example"],
  });
  assert.deepEqual(proposalPrefillFromAudit({ plan: "x", individual: { tiers: [] } }), {
    layout: "detailed",
    plan: "standard",
    extras: { ppk: true, equipment: true },
    individual: null,
    about: null,
    included: null,
    ...NO_DELIVERY,
  });
  const tooLong = proposalPrefillFromAudit({ about: "я".repeat(401), included: ["а".repeat(161)] });
  assert.equal(tooLong?.about, null);
  assert.equal(tooLong?.included, null);
  assert.equal(proposalPrefillFromAudit(null), null);
  assert.equal(proposalPrefillFromAudit("x"), null);
});

test("prefill: the variant of the last sent KP; missing or unknown — «Подробно»", () => {
  assert.equal(proposalPrefillFromAudit({ layout: "faq" })?.layout, "faq");
  assert.equal(proposalPrefillFromAudit({ layout: "letter", plan: "vip" })?.layout, "letter");
  assert.equal(proposalPrefillFromAudit({ plan: "vip" })?.layout, "detailed");
  assert.equal(proposalPrefillFromAudit({ layout: "bogus" })?.layout, "detailed");
  assert.equal(proposalPrefillFromAudit({ layout: 3 })?.layout, "detailed");
});

test("context: the last successful send becomes the dialog prefill with its date; no send — none", () => {
  const createdAt = new Date("2026-12-04T10:15:00.000Z");
  const last = proposalLastSent({ createdAt, details: { plan: "vip", individual: { cycle: "month", tiers: GRID, objects: 40 } } });
  assert.equal(last?.sentAt, "2026-12-04T10:15:00.000Z");
  assert.equal(last?.plan, "vip");
  assert.equal(last?.individual?.objects, 40);
  assert.equal(proposalLastSent({ createdAt, details: null }), null);
  assert.equal(proposalLastSent(null), null);
});

test("prefill: delivery fields of the last KP — addressee, greeting, date, promo, subject, letter, recipients, messengers, PDF", () => {
  const prefill = proposalPrefillFromAudit({
    addressee: " Генеральному директору Иванову Ивану Ивановичу ",
    greeting: "Уважаемый Иван Иванович!",
    validUntil: "2026-12-31",
    promoCode: "START",
    subject: "КП СЕТАП для ООО «Ромашка»",
    message: "Здравствуйте!\n\nПервые **14 дней** бесплатно.",
    to: ["a@cafe.example", "B@cafe.example", "not-an-email", "a@cafe.example"],
    telegram: ["user-1", "user-2"],
    max: ["user-3"],
    attachPdf: false,
  });
  assert.equal(prefill?.addressee, "Генеральному директору Иванову Ивану Ивановичу");
  assert.equal(prefill?.greeting, "Уважаемый Иван Иванович!");
  assert.equal(prefill?.validUntil, "2026-12-31");
  assert.equal(prefill?.promoCode, "START");
  assert.equal(prefill?.subject, "КП СЕТАП для ООО «Ромашка»");
  assert.equal(prefill?.message, "Здравствуйте!\n\nПервые **14 дней** бесплатно.");
  assert.deepEqual(prefill?.to, ["a@cafe.example", "b@cafe.example"]);
  assert.deepEqual(prefill?.telegram, ["user-1", "user-2"]);
  assert.deepEqual(prefill?.max, ["user-3"]);
  assert.equal(prefill?.attachPdf, false);
});

test("prefill: broken delivery fields fall back — nulls, empty lists, PDF attached", () => {
  const prefill = proposalPrefillFromAudit({
    addressee: 5,
    greeting: "   ",
    validUntil: "2026-02-30",
    promoCode: {},
    subject: "т".repeat(201),
    message: ["текст"],
    to: "a@cafe.example",
    telegram: [1, "user-1", ""],
    max: "user-2",
    attachPdf: "no",
  });
  assert.equal(prefill?.addressee, null);
  assert.equal(prefill?.greeting, null);
  assert.equal(prefill?.validUntil, null);
  assert.equal(prefill?.promoCode, null);
  assert.equal(prefill?.subject, null);
  assert.equal(prefill?.message, null);
  assert.deepEqual(prefill?.to, []);
  assert.deepEqual(prefill?.telegram, ["user-1"]);
  assert.deepEqual(prefill?.max, []);
  assert.equal(prefill?.attachPdf, true);
});

test("last sent KP: «mine» — the same staff member sent it; unknown sender — not mine", () => {
  const createdAt = new Date("2026-12-04T10:15:00.000Z");
  assert.equal(proposalLastSent({ createdAt, details: {}, userId: "staff-1" }, "staff-1")?.mine, true);
  assert.equal(proposalLastSent({ createdAt, details: {}, userId: "staff-2" }, "staff-1")?.mine, false);
  assert.equal(proposalLastSent({ createdAt, details: {}, userId: null }, "staff-1")?.mine, false);
  assert.equal(proposalLastSent({ createdAt, details: {} })?.mine, false);
});

const SENDER = { name: "Анна Петрова", phone: "+7 900 000-00-00", email: "anna@wesetup.ru" };
const CONTENTS = {
  detailed: "стоимость, что входит в тариф и как начать",
  short: "цена и главное о сервисе на одном листе",
  faq: "ответы на частые вопросы, цена и как начать",
  letter: "коротко о сервисе, цена и как начать",
  full: "что умеет СЕТАП, индивидуальные цены и условия",
  brief: "главное о СЕТАП и цены на одном листе",
  cold: "коротко о СЕТАП и цена",
  email: "главное о СЕТАП и цена — прямо в письме",
  full2: "что вы теряете без СЕТАП, индивидуальная цена и условия",
} as const;

test("default letter: what the variant contains, the free trial in bold, signed with the company phones (495 and mobile)", () => {
  assert.equal(
    defaultProposalMessage({ companyName: "ООО «Ромашка»", sender: SENDER, layout: "detailed", attachPdf: true }),
    "Здравствуйте!\n\n" +
      "Направляем коммерческое предложение СЕТАП для ООО «Ромашка» — оно во вложении (PDF) и по ссылке ниже: стоимость, что входит в тариф и как начать.\n\n" +
      "Первые **14 дней — бесплатно и без карты**. Удобнее обсудить голосом — позвоните или напишите мне, созвонимся.\n\n" +
      "С уважением, Анна Петрова\n+7 (495) 109-65-43, +7 (925) 305-80-77",
  );
  for (const layout of PROPOSAL_LAYOUTS) {
    const text = defaultProposalMessage({ companyName: "ООО «Ромашка»", sender: SENDER, layout, attachPdf: true });
    assert.ok(text.includes(`по ссылке ниже: ${CONTENTS[layout]}.`), layout);
    assert.ok(text.includes("**14 дней — бесплатно и без карты**"), layout);
  }
});

test("default letter: without the PDF — «откройте его по ссылке ниже»; the company phones whatever the sender has; no company — no «для»", () => {
  const plain = defaultProposalMessage({ companyName: "ООО «Ромашка»", sender: SENDER, layout: "short", attachPdf: false });
  assert.ok(plain.includes("для ООО «Ромашка» — откройте его по ссылке ниже: цена и главное о сервисе на одном листе."));
  assert.doesNotMatch(plain, /вложении/);
  const byEmail = defaultProposalMessage({ companyName: null, sender: { ...SENDER, phone: null }, layout: "faq", attachPdf: true });
  assert.ok(byEmail.includes("коммерческое предложение СЕТАП — оно во вложении"));
  assert.ok(byEmail.endsWith("С уважением, Анна Петрова\n+7 (495) 109-65-43, +7 (925) 305-80-77"));
  const nameOnly = defaultProposalMessage({ companyName: null, sender: { name: "Анна Петрова", phone: null, email: null }, layout: "letter", attachPdf: true });
  assert.ok(nameOnly.endsWith("С уважением, Анна Петрова\n+7 (495) 109-65-43, +7 (925) 305-80-77"));
});

const START_NOW = new Date("2026-12-05T12:00:00+03:00");
const START_DEFAULTS = {
  addressee: "Генеральному директору Иванову Ивану Ивановичу",
  greeting: "Уважаемый Иван Иванович!",
  promoCodes: ["START"],
  messengers: [
    { userId: "user-1", telegram: true, max: false },
    { userId: "user-2", telegram: true, max: true },
  ],
  now: START_NOW,
  defaultMessage: (layout: (typeof PROPOSAL_LAYOUTS)[number], attachPdf: boolean) =>
    defaultProposalMessage({ companyName: "ООО «Ромашка»", sender: SENDER, layout, attachPdf }),
};
const sentBy = (details: Record<string, unknown>, userId = "staff-1") =>
  proposalLastSent({ createdAt: new Date("2026-12-04T10:15:00.000Z"), details, userId }, "staff-1");

test("send start: no previous KP — the defaults", () => {
  assert.deepEqual(proposalSendStart(null, START_DEFAULTS), {
    addressee: START_DEFAULTS.addressee,
    greeting: START_DEFAULTS.greeting,
    validUntil: "",
    promoCode: "",
    subject: null,
    message: null,
    to: null,
    telegram: [],
    max: [],
    attachPdf: true,
  });
  assert.equal(proposalSendStart(null, { ...START_DEFAULTS, addressee: null }).addressee, "");
});

test("send start: my last KP restores everything — still linked messengers only", () => {
  const last = sentBy({
    addressee: "Директору Петрову Петру Петровичу",
    greeting: "Добрый день!",
    validUntil: "2026-12-31",
    promoCode: "START",
    subject: "Тема",
    message: "Текст **жирный**",
    to: ["a@cafe.example"],
    telegram: ["user-1", "gone"],
    max: ["user-1", "user-2"],
    attachPdf: false,
  });
  assert.deepEqual(proposalSendStart(last, START_DEFAULTS), {
    addressee: "Директору Петрову Петру Петровичу",
    greeting: "Добрый день!",
    validUntil: "2026-12-31",
    promoCode: "START",
    subject: "Тема",
    message: "Текст **жирный**",
    to: ["a@cafe.example"],
    telegram: ["user-1"],
    max: ["user-2"],
    attachPdf: false,
  });
});

test("send start: my last KP with the untouched default letter — the letter follows the variant and the PDF again", () => {
  // Отправил «Коротко» с PDF и текстом по умолчанию → в окне это не «свой» текст: сменишь
  // вариант или снимешь галку PDF — текст поменяется, а не уйдёт клиенту «во вложении (PDF)» без вложения.
  const letter = START_DEFAULTS.defaultMessage;
  const untouched = proposalSendStart(sentBy({ layout: "short", attachPdf: true, message: letter("short", true), to: ["a@cafe.example"] }), START_DEFAULTS);
  assert.equal(untouched.message, null);
  assert.equal(untouched.attachPdf, true);
  const noPdf = proposalSendStart(sentBy({ layout: "faq", attachPdf: false, message: letter("faq", false), to: ["a@cafe.example"] }), START_DEFAULTS);
  assert.equal(noPdf.message, null);
  const edited = `${letter("short", true)}\n\nЖду ответа до пятницы.`;
  assert.equal(proposalSendStart(sentBy({ layout: "short", attachPdf: true, message: edited, to: ["a@cafe.example"] }), START_DEFAULTS).message, edited);
  // Текст по умолчанию другого состояния, чем у того КП, — выбор отправителя: остаётся как был.
  const otherState = proposalSendStart(sentBy({ layout: "short", attachPdf: false, message: letter("short", true), to: ["a@cafe.example"] }), START_DEFAULTS);
  assert.equal(otherState.message, letter("short", true));
});

test("send start: an expired date, a withdrawn promo, a promo with individual prices — the defaults", () => {
  assert.equal(proposalSendStart(sentBy({ validUntil: "2026-12-04" }), START_DEFAULTS).validUntil, "");
  assert.equal(proposalSendStart(sentBy({ validUntil: "2026-12-05" }), START_DEFAULTS).validUntil, "2026-12-05", "today is still valid");
  assert.equal(proposalSendStart(sentBy({ promoCode: "OLD" }), START_DEFAULTS).promoCode, "");
  assert.equal(
    proposalSendStart(sentBy({ promoCode: "START", individual: { cycle: "year", tiers: GRID } }), START_DEFAULTS).promoCode,
    "",
  );
});

test("send start: another sender's KP — subject and letter by default; an old record without them — by default too", () => {
  const theirs = proposalSendStart(sentBy({ subject: "Тема", message: "Текст", to: ["a@cafe.example"] }, "staff-2"), START_DEFAULTS);
  assert.equal(theirs.subject, null);
  assert.equal(theirs.message, null);
  assert.deepEqual(theirs.to, ["a@cafe.example"], "recipients are restored whoever sent it");
  const old = proposalSendStart(sentBy({ to: ["a@cafe.example"], addressee: null, greeting: null }), START_DEFAULTS);
  assert.equal(old.subject, null);
  assert.equal(old.message, null);
  assert.equal(old.attachPdf, true);
  assert.equal(old.addressee, START_DEFAULTS.addressee);
  assert.equal(old.greeting, START_DEFAULTS.greeting);
});

test("send start: no channels left (a link only, or the people unlinked) — the default recipients", () => {
  const linkOnly = proposalSendStart(sentBy({ to: [], telegram: [], max: [], attachPdf: false }), START_DEFAULTS);
  assert.equal(linkOnly.to, null);
  assert.deepEqual(linkOnly.telegram, []);
  assert.equal(linkOnly.attachPdf, false);
  const unlinked = proposalSendStart(sentBy({ to: [], telegram: ["gone"] }), START_DEFAULTS);
  assert.equal(unlinked.to, null);
  assert.deepEqual(unlinked.telegram, []);
  const telegramOnly = proposalSendStart(sentBy({ to: [], telegram: ["user-2"] }), START_DEFAULTS);
  assert.deepEqual(telegramOnly.to, [], "a messenger-only KP restores «no email»");
  assert.deepEqual(telegramOnly.telegram, ["user-2"]);
});

test("dialog fields: no previous KP — the defaults (also what «Начать заново» restores)", () => {
  const fields = proposalDialogFields(null, { about: "О сервисе по сфере" });
  assert.deepEqual(fields, {
    layout: "detailed",
    plan: "standard",
    extras: { ppk: true, equipment: true },
    individualOn: false,
    cycle: "month",
    tiers: DEFAULT_INDIVIDUAL_TIERS.map((tier) => ({ from: String(tier.from), price: String(tier.priceRub) })),
    objects: "",
    look: proposalLookStart(null),
    freeze: true,
    about: "О сервисе по сфере",
    includedText: PREMIUM_INCLUDED_DEFAULT.join("\n"),
  });
  assert.deepEqual(DEFAULT_PROPOSAL_TIER_DRAFTS, fields.tiers);
  assert.equal(DEFAULT_INCLUDED_TEXT, fields.includedText);
});

test("dialog fields: prefilled from the last KP — plan, extras, individual prices with objects, edited texts", () => {
  const fields = proposalDialogFields(
    {
      layout: "faq",
      plan: "premium",
      extras: { ppk: false, equipment: true },
      individual: { cycle: "year", tiers: [{ from: 1, priceRub: 1500 }, { from: 50, priceRub: 1200 }], objects: 120 },
      about: "Свой текст о сервисе",
      included: ["Пункт 1", "Пункт 2"],
      ...NO_DELIVERY,
    },
    { about: "О сервисе по сфере" },
  );
  assert.deepEqual(fields, {
    layout: "faq",
    plan: "premium",
    extras: { ppk: false, equipment: true },
    individualOn: true,
    cycle: "year",
    tiers: [
      { from: "1", price: "1500" },
      { from: "50", price: "1200" },
    ],
    objects: "120",
    look: proposalLookStart(null),
    freeze: true,
    about: "Свой текст о сервисе",
    includedText: "Пункт 1\nПункт 2",
  });
  // Без индивидуальных цен, объектов и правок текста — эти части по умолчанию.
  const plain = proposalDialogFields(
    { layout: "letter", plan: "vip", extras: { ppk: true, equipment: false }, individual: null, about: null, included: null, ...NO_DELIVERY },
    { about: "О сервисе" },
  );
  assert.equal(plain.layout, "letter");
  assert.equal(plain.plan, "vip");
  assert.deepEqual(plain.extras, { ppk: true, equipment: false });
  assert.equal(plain.individualOn, false);
  assert.equal(plain.cycle, "month");
  assert.deepEqual(plain.tiers, DEFAULT_PROPOSAL_TIER_DRAFTS);
  assert.equal(plain.objects, "");
  assert.equal(plain.about, "О сервисе");
  assert.equal(plain.includedText, DEFAULT_INCLUDED_TEXT);
  const noObjects = proposalDialogFields(
    { layout: "detailed", plan: "premium", extras: { ppk: true, equipment: false }, individual: { cycle: "month", tiers: [{ from: 1, priceRub: 2000 }] }, about: null, included: null, ...NO_DELIVERY },
    { about: "О сервисе" },
  );
  assert.equal(noObjects.objects, "");
});

test("objects field: empty or a whole number 1…9 999 is fine, anything else is an error", () => {
  for (const ok of ["", " ", "1", "120", "9999"]) assert.equal(objectsDraftError(ok), false, ok);
  for (const bad of ["0", "10000", "1.5", "abc", "-3"]) assert.equal(objectsDraftError(bad), true, bad);
});

test("network preview in the dialog: the same line as the KP; nothing while the rows or the count are incomplete", () => {
  const line = proposalNetworkPreview({ cycle: "month", tiers: DEFAULT_PROPOSAL_TIER_DRAFTS, objects: "120" }, 4990);
  assert.equal(line, individualNetworkLine({ cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS], objects: 120 }, 4990));
  assert.match(line ?? "", /^Для 120 объектов: было /);
  assert.equal(proposalNetworkPreview({ cycle: "month", tiers: DEFAULT_PROPOSAL_TIER_DRAFTS, objects: "" }, 4990), null);
  assert.equal(proposalNetworkPreview({ cycle: "month", tiers: DEFAULT_PROPOSAL_TIER_DRAFTS, objects: "0" }, 4990), null);
  assert.equal(proposalNetworkPreview({ cycle: "month", tiers: [{ from: "1", price: "" }], objects: "120" }, 4990), null);
});

const STORED: IndividualPrices = {
  plan: "premium",
  cycle: "month",
  tiers: [...DEFAULT_INDIVIDUAL_TIERS],
  objects: 120,
  sentAt: "2026-12-04T10:00:00.000Z",
  sentBy: "Анна Петрова",
};

test("invoice dialog defaults: stored KP prices — switch on, points from the KP objects (capped), else the subscription, else 1", () => {
  const current = { tier: "standard", cycle: "year", points: 3 } as const;
  assert.deepEqual(invoiceDialogDefaults({ current, individual: STORED }), { tier: "standard", cycle: "year", points: 120, useIndividual: true });
  assert.deepEqual(invoiceDialogDefaults({ current, individual: { ...STORED, objects: null } }), { tier: "standard", cycle: "year", points: 3, useIndividual: true });
  assert.deepEqual(invoiceDialogDefaults({ current: null, individual: { ...STORED, objects: null } }), { tier: "standard", cycle: "year", points: 1, useIndividual: true });
  assert.equal(invoiceDialogDefaults({ current: null, individual: { ...STORED, objects: 1200 } }).points, MAX_POINTS);
  // Цен КП нет — как сегодня: тариф, период и точки текущей подписки.
  assert.deepEqual(invoiceDialogDefaults({ current: { tier: "vip", cycle: "month", points: 2 }, individual: null }), { tier: "vip", cycle: "month", points: 2, useIndividual: false });
  assert.deepEqual(invoiceDialogDefaults({ current: null, individual: null }), { tier: "standard", cycle: "year", points: 1, useIndividual: false });
});

test("invoice switch toggled: on — the KP objects, off — today's points (the subscription's, else 1)", () => {
  const current = { tier: "premium", cycle: "month", points: 10 } as const;
  assert.equal(invoiceDefaultPoints({ current, individual: STORED }, true), 120);
  assert.equal(invoiceDefaultPoints({ current, individual: STORED }, false), 10, "switched off, the dialog works exactly as today");
  assert.equal(invoiceDefaultPoints({ current: null, individual: STORED }, false), 1);
  assert.equal(invoiceDefaultPoints({ current: null, individual: { ...STORED, objects: 1200 } }, true), MAX_POINTS);
  assert.equal(invoiceDefaultPoints({ current, individual: { ...STORED, objects: null } }, true), 10);
  assert.equal(invoiceDefaultPoints({ current, individual: null }, true), 10, "no stored prices — no KP objects to take");
  assert.equal(invoiceDialogDefaults({ current, individual: STORED }).points, invoiceDefaultPoints({ current, individual: STORED }, true));
});

test("invoice request: by KP prices — the KP tariff and period, no promo code, estimate at the row price; off — as today", () => {
  const on = invoiceDraft({ stored: STORED, useIndividual: true, tier: "standard", cycle: "year", points: 120, promoCode: "ROMASHKA10", rates: DEFAULT_PLAN_RATES });
  assert.deepEqual(on.body, { tier: "premium", cycle: "month", points: 120, promoCode: null, individual: true });
  assert.equal(on.pointPriceRub, 1499);
  assert.equal(on.estimateRub, 1499 * 120);
  const year = invoiceDraft({ stored: { ...STORED, cycle: "year" }, useIndividual: true, tier: "standard", cycle: "month", points: 10, promoCode: "", rates: DEFAULT_PLAN_RATES });
  assert.deepEqual(year.body, { tier: "premium", cycle: "year", points: 10, promoCode: null, individual: true });
  assert.equal(year.estimateRub, 2299 * 10 * 12);
  const off = invoiceDraft({ stored: STORED, useIndividual: false, tier: "standard", cycle: "year", points: 120, promoCode: "ROMASHKA10", rates: DEFAULT_PLAN_RATES });
  assert.deepEqual(off.body, { tier: "standard", cycle: "year", points: 120, promoCode: "ROMASHKA10", individual: false });
  assert.equal(off.pointPriceRub, null);
  assert.equal(off.estimateRub, planPeriodPriceRub(DEFAULT_PLAN_RATES, "standard", "year", 120));
  // Цен нет — переключателю не на что опереться: счёт по прайсу.
  const missing = invoiceDraft({ stored: null, useIndividual: true, tier: "vip", cycle: "month", points: 2, promoCode: "", rates: DEFAULT_PLAN_RATES });
  assert.deepEqual(missing.body, { tier: "vip", cycle: "month", points: 2, promoCode: null, individual: false });
});

test("даты в окнах документов — по Москве: сервер (UTC) и браузер рисуют одно и то же", () => {
  const fmt = clientDocumentsDateFormatter("ru");
  // 22:47 UTC — уже 01:47 5 декабря по Москве: без пояса сервер писал «04.12», браузер в Москве — «05.12» (гидратация расходилась).
  assert.equal(fmt("2026-12-04T22:47:35.327Z"), "05.12.2026");
  assert.equal(fmt("2026-12-04T20:59:59.000Z"), "04.12.2026");
  // Дата без времени — тот же календарный день.
  assert.equal(fmt("2026-12-04"), "04.12.2026");
  assert.equal(clientDocumentsDateFormatter("en")("2026-12-04T22:47:35.327Z"), "12/05/2026");
});

test("телефон в КП: как на сайте, партнёра или свой номер; по умолчанию — сайт", () => {
  const partner = { brand: "Консалт", phone: "+7 (900) 111-22-33" };
  assert.equal(proposalPhoneValue("site", "", partner), null);
  assert.equal(proposalPhoneValue("partner", "", partner), partner.phone);
  assert.equal(proposalPhoneValue("partner", "", null), null);
  assert.equal(proposalPhoneValue("custom", "  +7 (495)  123-45-67 ", partner), "+7 (495) 123-45-67");
  assert.equal(proposalPhoneDraftError("custom", "12-34"), true);
  assert.equal(proposalPhoneDraftError("custom", "+7 495 123-45-67"), false);
  assert.equal(proposalPhoneDraftError("site", ""), false);

  assert.deepEqual(PROPOSAL_PHONE_START, { mode: "site", custom: "" }, "по умолчанию — телефоны сайта, не прошлый номер и не партнёра");

  assert.equal(clientProposalSchema.parse({}).phone, null);
  assert.equal(clientProposalSchema.parse({ phone: " +7 (495) 123-45-67 " }).phone, "+7 (495) 123-45-67");
  assert.equal(clientProposalSchema.safeParse({ phone: "abc" }).success, false);
  const prefill = proposalPrefillFromAudit({ phone: "+7 (495) 123-45-67" });
  assert.equal(prefill?.phone, "+7 (495) 123-45-67");
  assert.equal(prefill?.phoneKnown, true);
  assert.equal(proposalPrefillFromAudit({})?.phoneKnown, false);
});

test("вид блока цен СЕТАП в окне: по умолчанию ничего не уходит, изменения — в теле запроса, ошибки полей, зачёркнутая для скидки", () => {
  const start = proposalLookStart(null);
  assert.deepEqual(start, {
    compare: "price",
    compareObjects: "150",
    compareRub: "",
    to: "",
    note: "чем больше подключённых объектов — тем ниже стоимость для каждого",
    agreed: true,
    agreedNote: "",
    postpay: true,
  });
  const base = {
    layout: "full" as const,
    plan: "standard" as const,
    addressee: "",
    greeting: "",
    extras: { ppk: true, equipment: true },
    promoCode: "",
    about: "",
    aboutDefault: "",
    includedText: "",
    validUntil: "",
    phone: null,
  };
  const tiers = [
    { from: "1", price: "2990" },
    { from: "6", price: "2790" },
  ];
  const plain = proposalRequestBody({ ...base, individual: { on: true, cycle: "month", tiers, objects: "", look: start } });
  assert.deepEqual(plain.individual, { cycle: "month", tiers: [{ from: 1, priceRub: 2990 }, { from: 6, priceRub: 2790 }], objects: null });
  assert.equal(plain.freeze, true);

  const look = { ...start, compare: "custom" as const, compareRub: "3490", to: "10", note: "", agreed: false, agreedNote: " до 1 февраля ", postpay: false };
  const body = proposalRequestBody({ ...base, individual: { on: true, cycle: "month", tiers, objects: "", look }, freeze: false });
  assert.deepEqual(body.individual, {
    cycle: "month",
    tiers: [{ from: 1, priceRub: 2990 }, { from: 6, priceRub: 2790 }],
    objects: null,
    compare: { kind: "custom", rub: 3490 },
    to: 10,
    note: "",
    agreed: false,
    agreedNote: "до 1 февраля",
    postpay: false,
  });
  assert.equal(body.freeze, false);
  // API принимает и хранит без значений по умолчанию.
  const parsed = clientProposalSchema.parse(body);
  assert.deepEqual(parsed.individual, { ...body.individual });
  assert.equal(parsed.freeze, false);
  const parsedDefault = clientProposalSchema.parse(plain);
  assert.deepEqual(parsedDefault.individual, plain.individual);
  assert.equal(clientProposalSchema.safeParse({ ...body, individual: { ...body.individual, to: 3 } }).success, false, "«до» меньше начала строки");

  const parsedTiers = [{ from: 1, priceRub: 2990 }, { from: 6, priceRub: 2790 }];
  assert.equal(proposalLookError(look, parsedTiers), null);
  assert.equal(proposalLookError({ ...look, to: "5" }, parsedTiers), "to");
  assert.equal(proposalLookError({ ...look, compareRub: "" }, parsedTiers), "compare");
  assert.equal(proposalLookError({ ...start, compareObjects: "0" }, parsedTiers), "compare");
  assert.equal(proposalLookError({ ...start, agreedNote: "я".repeat(161) }, parsedTiers), "agreedNote");

  assert.equal(proposalLookCompareRub(start, DEFAULT_PLAN_RATES, "standard"), 2993);
  assert.equal(proposalLookCompareRub(look, DEFAULT_PLAN_RATES, "standard"), 3490);
  assert.equal(proposalLookCompareRub({ ...start, compare: "none" }, DEFAULT_PLAN_RATES, "standard"), null);
});
