import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

import { isMobileAppUserAgent } from "@/lib/mobile-app";
import {
  APP_HOME_URL,
  IPHONE_INSTALL_ATTR,
  IPHONE_INSTALL_PATH,
  IPHONE_INSTALL_ROOT_ID,
  IPHONE_IOS26_ATTR,
  PWA_START_URL,
  classifyInstallDevice,
  iphoneInstallBootstrapCode,
  iphoneInstallHref,
  type InstallDevice,
  type InstallDeviceHints,
} from "@/lib/iphone-install";

const UA = {
  iphoneSafari18:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  // Safari 26: версия ОС в строке заморожена на 18_x, номер Safari — настоящий.
  iphoneSafari26:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
  ipadDesktopSafari:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
  chromeIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/122.0.6261.89 Mobile/15E148 Safari/604.1",
  firefoxIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/124.0 Mobile/15E148 Safari/605.1.15",
  edgeIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/122.0.2365.86 Mobile/15E148 Safari/605.1.15",
  yandexIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 YaBrowser/24.4.0.604.10 Mobile/15E148 Safari/604.1",
  duckIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1 Ddg/17.4",
  // Окна мессенджеров на WKWebView: ни «Version/», ни «Safari/».
  telegramIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
  instagramIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 323.0.3.23.54 (iPhone15,2; iOS 17_4; ru_RU; ru; scale=3.00; 1179x2556; 577210397)",
  vkIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 VKClient/8.70",
  facebookIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/456.0.0.38.109;FBBV/582226592;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/17.4]",
  googleAppIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/309.0.616685607 Mobile/15E148 Safari/604.1",
  androidChrome:
    "Mozilla/5.0 (Linux; Android 14; SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.6367.82 Mobile Safari/537.36",
  androidApp:
    "Mozilla/5.0 (Linux; Android 14; SM-A546B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36 WeSetupApp/1.3.1 (android)",
  iosApp:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WeSetupApp/1.0.0 (ios)",
  desktopChrome:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  macSafari:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
};

type Case = { name: string; hints: InstallDeviceHints; device: InstallDevice; ios26?: boolean; redirect?: string };

const CASES: Case[] = [
  { name: "iPhone, Safari 18", hints: { userAgent: UA.iphoneSafari18, maxTouchPoints: 5 }, device: "ios-safari" },
  { name: "iPhone, Safari 26", hints: { userAgent: UA.iphoneSafari26, maxTouchPoints: 5 }, device: "ios-safari", ios26: true },
  { name: "iPad: Safari называет себя Mac", hints: { userAgent: UA.ipadDesktopSafari, maxTouchPoints: 5 }, device: "ios-safari" },
  { name: "Chrome на iPhone", hints: { userAgent: UA.chromeIos, maxTouchPoints: 5 }, device: "ios-other" },
  { name: "Firefox на iPhone", hints: { userAgent: UA.firefoxIos, maxTouchPoints: 5 }, device: "ios-other" },
  { name: "Edge на iPhone", hints: { userAgent: UA.edgeIos, maxTouchPoints: 5 }, device: "ios-other" },
  { name: "Яндекс Браузер на iPhone", hints: { userAgent: UA.yandexIos, maxTouchPoints: 5 }, device: "ios-other" },
  { name: "DuckDuckGo на iPhone", hints: { userAgent: UA.duckIos, maxTouchPoints: 5 }, device: "ios-other" },
  { name: "окно Telegram", hints: { userAgent: UA.telegramIos, maxTouchPoints: 5 }, device: "ios-other" },
  { name: "окно Instagram", hints: { userAgent: UA.instagramIos, maxTouchPoints: 5 }, device: "ios-other" },
  { name: "окно VK", hints: { userAgent: UA.vkIos, maxTouchPoints: 5 }, device: "ios-other" },
  { name: "окно Facebook", hints: { userAgent: UA.facebookIos, maxTouchPoints: 5 }, device: "ios-other" },
  { name: "приложение Google", hints: { userAgent: UA.googleAppIos, maxTouchPoints: 5 }, device: "ios-other" },
  { name: "Android, Chrome", hints: { userAgent: UA.androidChrome, maxTouchPoints: 5 }, device: "android" },
  { name: "компьютер, Chrome", hints: { userAgent: UA.desktopChrome, maxTouchPoints: 0 }, device: "desktop" },
  { name: "Mac, Safari (без касаний — не iPad)", hints: { userAgent: UA.macSafari, maxTouchPoints: 0 }, device: "desktop" },
  { name: "Mac без сведений о касаниях", hints: { userAgent: UA.macSafari }, device: "desktop" },
  // С экрана «Домой» — сразу в кабинет, где бы iOS ни сохранила адрес.
  {
    name: "iPhone, запуск с экрана «Домой»",
    hints: { userAgent: UA.iphoneSafari18, standalone: true, maxTouchPoints: 5 },
    device: "standalone",
    redirect: PWA_START_URL,
  },
  {
    name: "Android, установленное веб-приложение",
    hints: { userAgent: UA.androidChrome, displayStandalone: true },
    device: "standalone",
    redirect: PWA_START_URL,
  },
  { name: "приложение WeSetup для Android", hints: { userAgent: UA.androidApp }, device: "standalone", redirect: APP_HOME_URL },
  { name: "приложение WeSetup для iPhone", hints: { userAgent: UA.iosApp, maxTouchPoints: 5 }, device: "standalone", redirect: APP_HOME_URL },
  { name: "без User-Agent", hints: {}, device: "desktop" },
];

test("чем открыта страница: Safari, другой браузер или окно мессенджера, Android, компьютер, уже приложение", () => {
  for (const c of CASES) {
    assert.deepEqual(
      classifyInstallDevice(c.hints),
      { device: c.device, ios26: c.ios26 ?? false, redirect: c.redirect ?? null },
      c.name,
    );
  }
  // `navigator.standalone` только настоящее true: строка или 1 — не запуск с экрана «Домой».
  assert.equal(classifyInstallDevice({ userAgent: UA.iphoneSafari18, standalone: "true" }).device, "ios-safari");
});

type Run = { attrs: Record<string, string>; replaced: string | null; theme: string | null };

/** Прогнать скрипт страницы в песочнице с поддельными window и document. */
function runBootstrap(hints: InstallDeviceHints & { prefersDark?: boolean; noRoot?: boolean }): Run {
  const attrs: Record<string, string> = {};
  let theme: string | null = null;
  let replaced: string | null = null;
  const root = { setAttribute: (name: string, value: string) => void (name === "data-theme" && (theme = value)) };
  const document = {
    documentElement: { setAttribute: (name: string, value: string) => void (attrs[name] = value) },
    getElementById: (id: string) => (id === IPHONE_INSTALL_ROOT_ID && !hints.noRoot ? root : null),
  };
  const navigator: Record<string, unknown> = { userAgent: hints.userAgent ?? "" };
  if (hints.standalone !== undefined) navigator.standalone = hints.standalone;
  if (hints.maxTouchPoints !== undefined) navigator.maxTouchPoints = hints.maxTouchPoints;
  const window = {
    navigator,
    matchMedia: (query: string) => ({
      matches:
        (query === "(display-mode: standalone)" && hints.displayStandalone === true) ||
        (query === "(prefers-color-scheme: dark)" && hints.prefersDark === true),
    }),
    location: { replace: (url: string) => void (replaced = url) },
  };
  vm.runInNewContext(iphoneInstallBootstrapCode(), { window, document });
  return { attrs, replaced, theme };
}

test("скрипт страницы считает так же, как classifyInstallDevice, — по всей таблице", () => {
  for (const c of CASES) {
    const expected = classifyInstallDevice(c.hints);
    const run = runBootstrap(c.hints);
    assert.equal(run.attrs[IPHONE_INSTALL_ATTR], expected.device, c.name);
    assert.equal(IPHONE_IOS26_ATTR in run.attrs, expected.ios26, `${c.name}: iOS 26`);
    assert.equal(run.replaced, expected.redirect, `${c.name}: переход`);
  }
});

test("скрипт ставит странице тему устройства и не падает без её корня и без matchMedia", () => {
  assert.equal(runBootstrap({ userAgent: UA.iphoneSafari18, prefersDark: true }).theme, "dark");
  assert.equal(runBootstrap({ userAgent: UA.iphoneSafari18 }).theme, "light");
  const withoutRoot = runBootstrap({ userAgent: UA.iphoneSafari18, noRoot: true });
  assert.equal(withoutRoot.attrs[IPHONE_INSTALL_ATTR], "ios-safari");
  // Совсем старый браузер: ни matchMedia, ни navigator — пометка всё равно ставится.
  const attrs: Record<string, string> = {};
  vm.runInNewContext(iphoneInstallBootstrapCode(), {
    window: { location: { replace: () => assert.fail("без признаков приложения переход не нужен") } },
    document: { documentElement: { setAttribute: (n: string, v: string) => void (attrs[n] = v) }, getElementById: () => null },
  });
  assert.equal(attrs[IPHONE_INSTALL_ATTR], "desktop");
});

test("скрипт — ES5 без стрелок, let/const и шаблонных строк: откроется и в старом Safari", () => {
  const code = iphoneInstallBootstrapCode();
  assert.doesNotMatch(code, /=>|\blet\b|\bconst\b|`/);
  assert.doesNotThrow(() => new vm.Script(code));
});

test("приписку приложения скрипт узнаёт так же, как сайт (`isMobileAppUserAgent`)", () => {
  for (const ua of Object.values(UA)) {
    const standaloneByApp = classifyInstallDevice({ userAgent: ua }).redirect === APP_HOME_URL;
    assert.equal(standaloneByApp, isMobileAppUserAgent(ua), ua);
  }
});

test("значок на экране «Домой» ведёт туда же, куда start_url манифеста", () => {
  const manifest = JSON.parse(readFileSync("public/manifest.json", "utf8")) as { start_url: string };
  assert.equal(PWA_START_URL, manifest.start_url);
});

test("адрес инструкции: своя страница у ru, en, uz; остальные языки — русская", () => {
  assert.equal(IPHONE_INSTALL_PATH, "/iphone");
  assert.equal(iphoneInstallHref("ru"), "/iphone");
  assert.equal(iphoneInstallHref("en"), "/en/iphone");
  assert.equal(iphoneInstallHref("uz"), "/uz/iphone");
  for (const locale of ["tg", "hy", "ky", "de", "fr"] as const) assert.equal(iphoneInstallHref(locale), "/iphone", locale);
  for (const locale of ["en", "uz"]) {
    const alias = `src/app/${locale}/iphone/page.tsx`;
    assert.ok(existsSync(alias), `${alias} есть`);
    assert.match(readFileSync(alias, "utf8"), /from "\.\.\/\.\.\/iphone\/page"/, `${alias} — та же страница`);
  }
});
