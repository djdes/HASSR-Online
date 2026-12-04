import assert from "node:assert/strict";
import test from "node:test";

import {
  clientDocumentRecipients,
  clientProposalSchema,
  defaultAddressee,
  defaultGreeting,
  deliverableEmail,
  includedFromText,
  proposalLastSent,
  proposalPrefillFromAudit,
  proposalPromoCode,
  proposalRequestBody,
  tierDraftsToTiers,
  type ProposalDraft,
} from "./client-documents";
import { DEFAULT_INDIVIDUAL_TIERS, PREMIUM_INCLUDED_DEFAULT, individualDraftError, proposalAboutDefault } from "./proposal/individual";
import { mskToday } from "./proposal/validity";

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
    plan: "standard",
    addressee: null,
    greeting: null,
    extras: { ppk: true, equipment: true },
    promoCode: null,
    individual: null,
    about: null,
    included: null,
    validUntil: null,
  });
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

test("prefill from the last sent KP: plan, extras, prices with objects and texts; broken parts fall back", () => {
  const details = {
    plan: "premium",
    extras: { ppk: false, equipment: true },
    individual: { cycle: "year", tiers: GRID, objects: 120 },
    about: "  Сеть кафе на 120 точек. ",
    included: ["Первый пункт", "Второй пункт"],
    promoCode: null,
    to: "client@cafe.example",
  };
  assert.deepEqual(proposalPrefillFromAudit(details), {
    plan: "premium",
    extras: { ppk: false, equipment: true },
    individual: { cycle: "year", tiers: GRID, objects: 120 },
    about: "Сеть кафе на 120 точек.",
    included: ["Первый пункт", "Второй пункт"],
  });
  assert.deepEqual(proposalPrefillFromAudit({ plan: "x", individual: { tiers: [] } }), {
    plan: "standard",
    extras: { ppk: true, equipment: true },
    individual: null,
    about: null,
    included: null,
  });
  const tooLong = proposalPrefillFromAudit({ about: "я".repeat(401), included: ["а".repeat(161)] });
  assert.equal(tooLong?.about, null);
  assert.equal(tooLong?.included, null);
  assert.equal(proposalPrefillFromAudit(null), null);
  assert.equal(proposalPrefillFromAudit("x"), null);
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
