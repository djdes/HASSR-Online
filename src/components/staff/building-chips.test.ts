import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { BuildingChips } from "./building-chips";

const office = { id: "office", name: "Internal office", kind: "office", address: null };
const a = { id: "a", name: "Physical Object A", kind: "point", address: null };
const b = { id: "b", name: "Physical Object B", kind: "point", address: null };

function render(
  buildings = [office, a],
  value: string[] = [],
  locale: "ru" | "en" | "uz" = "en",
  extra: { managedValue?: string[]; withOffice?: boolean } = {},
) {
  const messages = JSON.parse(readFileSync(`src/i18n/messages/${locale}.json`, "utf8"));
  const props = {
    buildings,
    value,
    onChange: () => {},
    ...(extra.withOffice ? { managedValue: extra.managedValue ?? [], onManagedChange: () => {} } : {}),
  };
  return renderToStaticMarkup(
    // The provider's props type requires `children`; a .ts test has no JSX.
    // eslint-disable-next-line react/no-children-prop
    createElement(NextIntlClientProvider, { locale, messages, timeZone: "UTC", children: createElement(BuildingChips, props) }),
  );
}

function messagesOf(locale: "ru" | "en" | "uz") {
  return JSON.parse(readFileSync(`src/i18n/messages/${locale}.json`, "utf8")).staffManagement.buildings;
}

test("staff dialogs show a separate «Office» tile above the objects in every maintained locale", () => {
  for (const locale of ["ru", "en", "uz"] as const) {
    const html = render([office, a], [], locale, { withOffice: true });
    const t = messagesOf(locale);
    assert.match(html, /data-office-tile=""/);
    assert.ok(html.includes(t.officeSub), locale);
    assert.ok(html.indexOf("data-office-tile") < html.indexOf('data-building-chip="a"'), "office tile comes first");
    // The office is a tile, not one more object chip; its real name is not shown.
    assert.doesNotMatch(html, /data-building-chip="office"|Internal office/);
    assert.match(html, /data-building-chips-section="objects"/);
  }
});

test("in the office the chips are the objects they manage; empty means all objects", () => {
  const t = messagesOf("en");
  const all = render([office, a, b], ["office"], "en", { withOffice: true });
  assert.match(all, /data-office-tile="" aria-pressed="true"|aria-pressed="true"[^>]*data-office-tile/);
  assert.match(all, /data-building-chips-section="managed"/);
  assert.ok(all.includes(t.managedHeading));
  assert.match(all, /data-building-chips-managed="all"/);
  assert.doesNotMatch(all, /Administrative assignment preserved/);
  const some = render([office, a, b], ["office"], "en", { withOffice: true, managedValue: ["b"] });
  assert.match(some, /data-building-chips-managed="some"/);
  assert.match(some, /aria-pressed="true"[^>]*data-building-chip="b"|data-building-chip="b"[^>]*aria-pressed="true"/);
  // No primary-object star in the office: notifications follow the managed objects.
  assert.doesNotMatch(some, /data-primary-star/);
});

test("without the office prop (legacy callers) an office id stays an administrative assignment", () => {
  const html = render([office, a], ["office"]);
  assert.match(html, /Administrative assignment preserved/);
  assert.doesNotMatch(html, /data-office-tile/);
});

test("one real object stays selectable; office-only organizations show nothing", () => {
  assert.match(render([office, a], [], "en", { withOffice: true }), /data-building-chip="a"/);
  assert.match(render([a], [], "en", { withOffice: true }), /data-building-chip="a"/);
  assert.doesNotMatch(render([a], [], "en", { withOffice: true }), /data-office-tile/);
  assert.equal(render([office], [], "en", { withOffice: true }), "");
});

test("collapsed choices and hidden count only include real objects", () => {
  const objects = [1, 2, 3, 4].map((n) => ({ ...a, id: `p${n}`, name: `Object ${n}` }));
  const html = render([office, ...objects], [], "en", { withOffice: true });
  assert.equal((html.match(/data-building-chip=/g) ?? []).length, 3);
  assert.doesNotMatch(html, /data-building-chip="p4"|Internal office/);
  const selected = render([office, ...objects], objects.map((object) => object.id));
  assert.equal((selected.match(/data-building-chip=/g) ?? []).length, 4);
  const managed = render([office, ...objects], ["office"], "en", { withOffice: true, managedValue: ["p4"] });
  assert.match(managed, /data-building-chip="p4"/, "a managed object is never hidden behind «more»");
  const zeroMore = messagesOf("en").more.replace(/\{count(?:, number)?\}/, "0");
  assert.ok(!selected.includes(zeroMore), "no empty expand button when all objects are already visible");
});
