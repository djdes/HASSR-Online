import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { BuildingChips } from "./building-chips";

const office = { id: "office", name: "Internal office", kind: "office", address: null };
const a = { id: "a", name: "Physical Object A", kind: "point", address: null };
function render(buildings = [office, a], value: string[] = [], locale: "ru" | "en" | "uz" = "en") {
  const messages = JSON.parse(readFileSync(`src/i18n/messages/${locale}.json`, "utf8"));
  return renderToStaticMarkup(createElement(NextIntlClientProvider, { locale, messages, timeZone: "UTC", children:
    createElement(BuildingChips, { buildings, value, onChange: () => {} }) }));
}

test("one real object stays selectable and office is not offered in any maintained locale", () => {
  for (const locale of ["ru", "en", "uz"] as const) {
    const html = render([office, a], [], locale);
    assert.match(html, /data-building-chip="a"/);
    assert.doesNotMatch(html, /data-building-chip="office"|Internal office/);
  }
  assert.match(render([a]), /data-building-chip="a"/);
});
test("legacy office selection is explicitly administrative, with no silent All objects selection", () => {
  const html = render([office, a], ["office"]);
  assert.match(html, /Administrative assignment preserved/);
  assert.doesNotMatch(html, /aria-pressed="true"/);
});
test("office-only organizations do not show a false object selector", () => {
  assert.equal(render([office]), "");
});
test("collapsed choices and hidden count only include real objects", () => {
  const objects = [1, 2, 3, 4].map(n => ({ ...a, id: `p${n}`, name: `Object ${n}` }));
  const html = render([office, ...objects]);
  assert.equal((html.match(/data-building-chip=/g) ?? []).length, 3);
  assert.doesNotMatch(html, /data-building-chip="p4"|Internal office/);
  const selected = render([office, ...objects], objects.map((object) => object.id));
  assert.equal((selected.match(/data-building-chip=/g) ?? []).length, 4);
  const messages = JSON.parse(readFileSync("src/i18n/messages/en.json", "utf8"));
  const zeroMore = messages.staffManagement.buildings.more.replace(/\{count(?:, number)?\}/, "0");
  assert.ok(!selected.includes(zeroMore), "no empty expand button when all objects are already visible");
});
