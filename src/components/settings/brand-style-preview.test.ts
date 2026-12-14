import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { loadMessages, pickMessages } from "@/i18n/messages";
import { showSportBrandSamples } from "@/lib/brand-samples";
import { resolvePrintBrand } from "@/lib/print-brand";
import { LabelPreview, QrPagePreview } from "./brand-style-preview";

const points = [{ id: "spa", sphere: "sport" }, { id: "cafe", sphere: "food" }];

test("brand samples follow the selected or viewed location, then shared category or company", () => {
  assert.equal(showSportBrandSamples("restaurant", points, "spa"), true);
  assert.equal(showSportBrandSamples("fitness", points, "cafe"), false);
  assert.equal(showSportBrandSamples("restaurant", points), false);
  assert.equal(showSportBrandSamples("restaurant", [points[0]]), true);
  assert.equal(showSportBrandSamples("fitness", [{ id: "pool", sphere: null }], "pool"), true);
  assert.equal(showSportBrandSamples("fitness", []), true);
});

async function previews(sport: boolean, locale: "ru" | "en" | "uz" = "ru") {
  const messages = pickMessages(await loadMessages(locale), ["settingsManagement"]);
  const brand = resolvePrintBrand({
    name: "Demo", logoUrl: null, qrIconUrl: null, website: null, brandColor: null,
    brandColor2: null, brandColor3: null, qrBrandFrame: true, qrCenterLogo: false,
  });
  return renderToStaticMarkup(h(NextIntlClientProvider, {
    locale, messages, timeZone: "UTC", onError: (error) => { throw error; },
    children: h("div", null, h(LabelPreview, { brand, sport }), h(QrPagePreview, { brand: null, orgName: "Demo", sport })),
  }));
}

test("sport and food render different label and phone examples", async () => {
  const spa = await previews(true);
  assert.match(spa, /Дезраствор.*Приготовлен.*Бассейн №1.*Температура воды.*[+]28,0/);
  assert.match(await previews(true, "en"), /Disinfectant solution.*Pool No. 1.*Water temperature.*[+]28[.]0/);
  assert.match(await previews(true, "uz"), /Dezinfeksiya eritmasi.*basseyn.*Suv harorati.*[+]28,0/);
  assert.doesNotMatch(spa, /Цезарь|Холодильник|[+]3,5/);
  assert.match(await previews(false), /Салат Цезарь.*Холодильник №1.*[+]3,5/);
});
