import test from "node:test";
import assert from "node:assert/strict";

import {
  appColdStartRedirect,
  appLoginHref,
  appStoreUrl,
  appUpdateRequirement,
  appViewportCover,
  compareAppVersion,
  isMobileAppUserAgent,
  needsIosStatusBarBackdrop,
  needsTelegramSdk,
  parseMobileAppUserAgent,
} from "./mobile-app";

test("распознаёт приписку приложения в User-Agent", () => {
  const ua =
    "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/128 Mobile WeSetupApp/1.2.3 (android)";
  assert.deepEqual(parseMobileAppUserAgent(ua), { platform: "android", version: "1.2.3" });
  assert.deepEqual(
    parseMobileAppUserAgent("Mozilla/5.0 (iPhone) Mobile/15E148 WeSetupApp/1.0.0 (ios)"),
    { platform: "ios", version: "1.0.0" }
  );
  assert.equal(isMobileAppUserAgent(ua), true);
});

test("чужие User-Agent приложением не считаются", () => {
  assert.equal(isMobileAppUserAgent("Mozilla/5.0 Telegram-iOS/11.2"), false);
  assert.equal(isMobileAppUserAgent("Mozilla/5.0 (Windows NT 10.0) Chrome/128"), false);
  assert.equal(parseMobileAppUserAgent(null), null);
  assert.equal(parseMobileAppUserAgent(undefined), null);
  assert.equal(parseMobileAppUserAgent(""), null);
  assert.equal(parseMobileAppUserAgent("WeSetupApp/1.0.0 (windows)"), null);
  assert.equal(parseMobileAppUserAgent("NotWeSetupApp/1.0.0 (ios)"), null);
});

test("сравнивает версии по числам, а не строкой", () => {
  assert.equal(compareAppVersion("1.10.0", "1.9.9"), 1);
  assert.equal(compareAppVersion("1.2.0", "1.2"), 0);
  assert.equal(compareAppVersion("0.9.0", "1.0.0"), -1);
  assert.equal(compareAppVersion("1.0.0", "1.0.0"), 0);
  assert.equal(compareAppVersion(" 2.0 ", "1.99.99"), 1);
});

test("просьба обновиться — только приложению старше минимальной версии", () => {
  const old = "Mozilla/5.0 Mobile WeSetupApp/0.9.0 (android)";
  const fresh = "Mozilla/5.0 Mobile WeSetupApp/1.0.0 (ios)";
  assert.deepEqual(appUpdateRequirement(old, "1.0.0"), { platform: "android", version: "0.9.0" });
  assert.equal(appUpdateRequirement(fresh, "1.0.0"), null);
  // Без переменной окружения ничего не проверяем.
  assert.equal(appUpdateRequirement(old, ""), null);
  assert.equal(appUpdateRequirement(old, undefined), null);
  assert.equal(appUpdateRequirement(old, "  "), null);
  // Мусор в переменной не запирает всех в экране обновления.
  assert.equal(appUpdateRequirement(old, "latest"), null);
  // Сайт в браузере и Telegram не трогаем.
  assert.equal(appUpdateRequirement("Mozilla/5.0 Chrome/128", "9.9.9"), null);
});

test("ссылка на магазин по платформе", () => {
  assert.equal(
    appStoreUrl("android", "123"),
    "https://play.google.com/store/apps/details?id=ru.wesetup.app"
  );
  assert.equal(appStoreUrl("ios", "6412345678"), "https://apps.apple.com/app/id6412345678");
  assert.equal(appStoreUrl("ios", ""), "https://apps.apple.com/ru/search?term=WeSetup");
  assert.equal(appStoreUrl("ios", undefined), "https://apps.apple.com/ru/search?term=WeSetup");
  assert.equal(appStoreUrl("ios", "id64/../x"), "https://apps.apple.com/ru/search?term=WeSetup");
});

test("вход сайта в приложении ведёт на вход приложения с тем же возвратом", () => {
  assert.equal(appLoginHref(null), "/mini/login");
  assert.equal(appLoginHref(""), "/mini/login");
  assert.equal(
    appLoginHref("/room-fill/r1?token=room%3Ar1.1.sig"),
    "/mini/login?next=%2Froom-fill%2Fr1%3Ftoken%3Droom%253Ar1.1.sig"
  );
  assert.equal(appLoginHref("/mini"), "/mini/login");
  // Чужой адрес и API в возврат не попадают.
  assert.equal(appLoginHref("//evil.example/x"), "/mini/login");
  assert.equal(appLoginHref("https://evil.example"), "/mini/login");
  assert.equal(appLoginHref("/api/auth/session"), "/mini/login");
});

test("скрипт Telegram не грузится в приложении WeSetup, но нужен в браузере и Telegram", () => {
  assert.equal(needsTelegramSdk("Mozilla/5.0 (iPhone) Mobile/15E148 WeSetupApp/1.0.0 (ios)"), false);
  assert.equal(
    needsTelegramSdk("Mozilla/5.0 (Linux; Android 14) Chrome/128 Mobile WeSetupApp/1.0.0 (android)"),
    false
  );
  assert.equal(needsTelegramSdk("Mozilla/5.0 (iPhone) Mobile/15E148 Safari/604.1"), true);
  assert.equal(needsTelegramSdk(null), true);
});

test("первый запуск приложения без входа — сразу на экран входа, без промежуточной страницы", () => {
  const app = "Mozilla/5.0 (iPhone) AppleWebKit/605 WeSetupApp/1.0.0 (ios)";
  assert.equal(appColdStartRedirect({ userAgent: app, pathname: "/mini", search: "?src=app", hasSession: false }), "/mini/login?next=%2Fmini%3Fsrc%3Dapp");
  // Со входом, в браузере, с next или опросом — как раньше.
  assert.equal(appColdStartRedirect({ userAgent: app, pathname: "/mini", search: "?src=app", hasSession: true }), null);
  assert.equal(appColdStartRedirect({ userAgent: "Mozilla/5.0 (iPhone) Safari", pathname: "/mini", search: "", hasSession: false }), null);
  assert.equal(appColdStartRedirect({ userAgent: app, pathname: "/mini", search: "?next=%2Fjournals", hasSession: false }), null);
  assert.equal(appColdStartRedirect({ userAgent: app, pathname: "/mini", search: "?nps=1", hasSession: false }), null);
  assert.equal(appColdStartRedirect({ userAgent: app, pathname: "/mini/today", search: "", hasSession: false }), null);
  // Общий планшет — сразу на свой главный экран, без входа.
  assert.equal(appColdStartRedirect({ userAgent: app, pathname: "/mini", search: "?src=app", hasSession: false, kioskDevice: true }), "/mini/kiosk");
});

test("подложка под строкой состояния — только iPhone в приложении или на экране «Домой»", () => {
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_5 like Mac OS X) AppleWebKit/605.1.15 WeSetupApp/1.0.0 (ios)";
  assert.equal(needsIosStatusBarBackdrop({ userAgent: iphone, inApp: true, standalone: false, maxTouchPoints: 5 }), true);
  assert.equal(needsIosStatusBarBackdrop({ userAgent: "Mozilla/5.0 (iPhone) Safari", inApp: false, standalone: true, maxTouchPoints: 5 }), true);
  // Safari во вкладке и Telegram: строку состояния рисует не страница.
  assert.equal(needsIosStatusBarBackdrop({ userAgent: "Mozilla/5.0 (iPhone) Safari", inApp: false, standalone: false, maxTouchPoints: 5 }), false);
  // Android — своя системная подложка.
  assert.equal(needsIosStatusBarBackdrop({ userAgent: "Mozilla/5.0 (Linux; Android 15) WeSetupApp/1.0.0 (android)", inApp: true, standalone: false, maxTouchPoints: 5 }), false);
  // iPad с десктопным User-Agent (Macintosh + касания) — тоже iOS.
  assert.equal(needsIosStatusBarBackdrop({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", inApp: false, standalone: true, maxTouchPoints: 5 }), true);
});

test("во весь экран (viewport-fit=cover) — только приложение на iPhone, на Android страница между системными панелями", () => {
  assert.equal(appViewportCover("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 WeSetupApp/1.2.1 (ios)"), true);
  assert.equal(appViewportCover("Mozilla/5.0 (Linux; Android 15; SM-X200) AppleWebKit/537.36 Chrome/141.0 Mobile Safari/537.36 WeSetupApp/1.2.1 (android)"), false);
  // Браузер и Telegram — как раньше, без тега.
  assert.equal(appViewportCover("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1"), false);
  assert.equal(appViewportCover(null), false);
});
