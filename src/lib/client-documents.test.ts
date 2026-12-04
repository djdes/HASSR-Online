import assert from "node:assert/strict";
import test from "node:test";

import { clientDocumentRecipients, clientProposalSchema, defaultAddressee, defaultGreeting, deliverableEmail, proposalPromoCode } from "./client-documents";
import { DEFAULT_INDIVIDUAL_TIERS } from "./proposal/individual";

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
  });
});

const firstIssue = (input: unknown) => {
  const result = clientProposalSchema.safeParse(input);
  assert.equal(result.success, false, "должно не пройти");
  return result.error?.issues[0]?.message;
};

test("individual prices: a valid grid parses, the cycle defaults to month", () => {
  const parsed = clientProposalSchema.parse({ plan: "premium", individual: { cycle: "year", tiers: DEFAULT_INDIVIDUAL_TIERS } });
  assert.deepEqual(parsed.individual, { cycle: "year", tiers: [...DEFAULT_INDIVIDUAL_TIERS] });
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
  const price = "Укажите цену за объект в каждой строке — от 1 до 999 999 ₽";
  assert.equal(firstIssue({ individual: { tiers: [{ from: 1, priceRub: 1_000_000 }] } }), price);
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
