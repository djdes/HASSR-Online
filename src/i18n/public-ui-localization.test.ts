import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { AppStoresTeaser } from "@/components/public/app-stores-teaser";
import { PricingCalculator } from "@/components/public/pricing-calculator";
import { ANDROID_APK_PAGE, ANDROID_RUSTORE_URL } from "@/lib/app-links";
import { iphoneInstallHref } from "@/lib/iphone-install";
import { loadMessages } from "./messages";

test("public store teaser and pricing calculator render real localized catalogs", async () => {
  for (const locale of ["ru", "en", "uz"] as const) {
    const messages = await loadMessages(locale);
    const failures: string[] = [];
    const html = renderToStaticMarkup(createElement(NextIntlClientProvider, {
      locale,
      messages,
      timeZone: "Europe/Moscow",
      onError: error => failures.push(error.message),
      children: createElement(Fragment, null,
        createElement(AppStoresTeaser),
        createElement(PricingCalculator, { subscriptionMonthly: 12900 }),
      ),
    }));

    assert.deepEqual(failures, [], locale);
    assert.ok(html.includes(messages.publicUi.appStores.title));
    assert.ok(html.includes(messages.publicUi.appStores.description));
    // Android: основное приложение в RuStore и APK с сайта — настоящие ссылки, не «скоро».
    assert.ok(html.includes(`href="${ANDROID_RUSTORE_URL}"`), `${locale}: ссылка на RuStore`);
    assert.ok(html.includes(`href="${ANDROID_APK_PAGE}"`), `${locale}: ссылка на APK`);
    assert.ok(html.includes(messages.publicUi.appStores.apk));
    // iPhone: приложения в App Store нет — ссылка на инструкцию установки с сайта
    // на языке страницы, и описание больше не обещает его «скоро».
    const iphone = html.match(/<a[^>]*data-app-iphone[^>]*>/)?.[0] ?? "";
    assert.match(iphone, new RegExp(`href="${iphoneInstallHref(locale)}"`), `${locale}: ссылка на /iphone`);
    assert.match(iphone, /aria-label="[^"]+"/, `${locale}: подпись ссылки iPhone`);
    assert.doesNotMatch(messages.publicUi.appStores.description, /iPhone (и|and|va) Google Play/, `${locale}: iPhone не «скоро»`);
    // «QR-код для скачивания» — анкор, открывающий окно; сам код в HTML страницы
    // не попадает: картинку окно грузит с `/api/app-qr/…`, только когда его открыли.
    assert.ok(html.includes(messages.publicUi.appStores.qr), `${locale}: анкор QR`);
    const anchor = html.match(/<button[^>]*data-app-qr-open[^>]*>/)?.[0] ?? "";
    assert.match(anchor, /aria-haspopup="dialog"/, `${locale}: анкор — кнопка окна`);
    assert.doesNotMatch(html, /\/api\/app-qr\/|data-app-qr-dialog|<svg[^>]*aria-label="QR/, `${locale}: QR не в HTML страницы`);
    // Тексты окна тоже переведены: в en/uz — без кириллицы.
    if (locale !== "ru") {
      for (const [key, value] of Object.entries(messages.publicUi.appStores)) {
        assert.doesNotMatch(String(value), /\p{Script=Cyrillic}/u, `${locale}: publicUi.appStores.${key}`);
      }
    }
    // Прошедшая дата запуска («1 октября») на витрине больше не показывается.
    assert.doesNotMatch(html, /1 октября|1 October|1-oktabr/);
    assert.ok(html.includes(messages.publicUi.pricing.title));
    assert.ok(html.includes(messages.publicUi.pricing.bundles.standard.name));
    assert.ok(html.includes("₽"), "pricing remains in RUB");
    if (locale !== "ru") assert.doesNotMatch(html, /\p{Script=Cyrillic}/u);
  }
});
