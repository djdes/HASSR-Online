/* eslint-disable react/no-children-prop -- React 19 provider typings require children in props. */
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";

import { loadMessages } from "@/i18n/messages";
import { resolvePrintBrand, type PrintBrand } from "@/lib/print-brand";
import type { QrPoster } from "@/lib/qr-fill-types";
import type { QrPrintPage } from "@/lib/qr-print-layout";

import { QrPrintTree } from "./qr-print-sheets";

/**
 * Печать QR-кодов в стиле каждого объекта (2026-12-14): в одном задании
 * карточки разных объектов — у каждой своя шапка (логотип или название, сайт)
 * и свои цвета, во всех форматах.
 */

const ORG = resolvePrintBrand({
  name: "ООО «Ромашка»",
  logoUrl: null,
  qrIconUrl: null,
  brandColor: "#9a3412",
  brandColor2: null,
  brandColor3: null,
  website: "romashka.ru",
  qrBrandFrame: true,
  qrCenterLogo: true,
});
const KAFE_A = resolvePrintBrand({
  name: "ООО «Ромашка»",
  logoUrl: "https://cdn.example/kafe-a.png",
  qrIconUrl: null,
  brandColor: "#0e7c66",
  brandColor2: null,
  brandColor3: null,
  website: "kafe-a.ru",
  qrBrandFrame: true,
  qrCenterLogo: true,
});

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="12" viewBox="0 0 10 12"></svg>';

function poster(id: string, title: string, extra: Partial<QrPoster> = {}): QrPoster {
  return { id, kind: "equipment", title, orgName: "ООО «Ромашка»", subtitle: "", norms: ["2…6 °C"], url: `https://wesetup.ru/equipment-fill/${id}`, svg: SVG, ...extra };
}

const PLATE = { word: "ХОЛОД", regime: "+2…+6 °C", number: 1, area: "Кухня" };
const POSTERS = new Map<string, QrPoster>([
  ["eq-a", poster("eq-a", "Холодильник кухни", { plate: PLATE as QrPoster["plate"] })],
  ["eq-b", poster("eq-b", "Морозильник склада", { plate: { ...PLATE, word: "МОРОЗ", number: 2 } as QrPoster["plate"] })],
]);
const BRANDS = new Map<string, PrintBrand>([
  ["eq-a", KAFE_A],
  ["eq-b", ORG],
]);

async function render(pages: QrPrintPage[]): Promise<string> {
  const messages = await loadMessages("ru");
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale: "ru",
      messages,
      timeZone: "Europe/Moscow",
      children: createElement(QrPrintTree, { pages, posters: POSTERS, brands: BRANDS, brand: ORG }),
    }),
  );
}

/** Разметка одной карточки — от её корня до следующей карточки. */
function cards(html: string): Array<{ id: string; html: string }> {
  const marks = [...html.matchAll(/<div[^>]*data-qr-print-card="([^"]+)"/g)];
  return marks.map((mark, index) => ({ id: mark[1], html: html.slice(mark.index, marks[index + 1]?.index ?? html.length) }));
}

function assertKafeA(card: string, format: string) {
  assert.ok(card.includes('src="https://cdn.example/kafe-a.png"'), `${format}: логотип объекта`);
  assert.ok(card.includes("kafe-a.ru"), `${format}: сайт объекта`);
  assert.ok(card.includes("--pb-primary:#0e7c66"), `${format}: цвет объекта`);
  assert.ok(!card.includes("romashka.ru"), `${format}: сайт организации у карточки объекта`);
}

function assertOrg(card: string, format: string) {
  assert.ok(!card.includes("<img"), `${format}: логотипа у организации нет — название`);
  assert.ok(card.includes("ООО «Ромашка»"), `${format}: название организации`);
  assert.ok(card.includes("romashka.ru"), `${format}: сайт организации`);
  assert.ok(card.includes("--pb-primary:#9a3412"), `${format}: цвет организации`);
  assert.ok(!card.includes("kafe-a.ru"), `${format}: сайт объекта у общей карточки`);
}

test("одно задание печати: у каждой карточки своя шапка и свои цвета во всех форматах", async () => {
  for (const format of ["a4", "a5", "sticker", "plate"] as const) {
    const html = await render([{ format, keys: ["eq-a", "eq-b"] }]);
    const found = cards(html);
    assert.deepEqual(found.map((card) => card.id), ["eq-a", "eq-b"], format);
    assertKafeA(found[0].html, format);
    assertOrg(found[1].html, format);
  }
});

test("карточка без своего стиля — стиль экрана", async () => {
  const messages = await loadMessages("ru");
  const html = renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale: "ru",
      messages,
      timeZone: "Europe/Moscow",
      children: createElement(QrPrintTree, { pages: [{ format: "a4", keys: ["eq-b"] }], posters: POSTERS, brands: new Map(), brand: KAFE_A }),
    }),
  );
  const [card] = cards(html);
  assert.equal(card.id, "eq-b");
  assertKafeA(card.html, "a4");
});
