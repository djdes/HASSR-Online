import { BASE_LOCALES, type Locale } from "@/i18n/locales";
import { localizedHref } from "@/i18n/site-locale";

/**
 * Установка WeSetup на iPhone (спека `.agent/tasks/iphone-install-2026-12-18`).
 *
 * Приложения в App Store нет: на iPhone WeSetup ставится с сайта на экран
 * «Домой» и открывается как приложение — во весь экран, со своим значком
 * (манифест и теги Apple — `lib/pwa-install-metadata.ts`). Постоянный адрес
 * инструкции — `/iphone`: его кодирует QR «iPhone» в окне «QR-код для
 * скачивания» и подвал сайта.
 *
 * Скрипт страницы (`iphoneInstallBootstrapCode`) до первой отрисовки:
 *   • запуск с экрана «Домой» (`navigator.standalone`, `display-mode:
 *     standalone`) — сразу в кабинет. Сохранит ли iOS адрес `start_url` из
 *     манифеста или адрес самой страницы, неизвестно; так кабинет откроется
 *     в обоих случаях;
 *   • иначе помечает `<html>`, чем открыта страница: Safari на iPhone —
 *     только шаги; другой браузер или окно мессенджера — «Откройте в
 *     Safari»; Android — приложение из RuStore и APK; компьютер — QR этой
 *     страницы для камеры iPhone.
 * HTML страницы одинаков для всех (её можно держать в публичном кэше), блоки
 * под устройство показывают стили по этой пометке.
 */

/** Адрес инструкции (русская версия). */
export const IPHONE_INSTALL_PATH = "/iphone";

/**
 * Языки, у которых есть своя страница (`src/app/{en,uz}/iphone`). Остальные
 * префиксы (`/de/…`, `/tg/…`) на сайте не существуют — для них русская.
 */
export function iphoneInstallHref(locale: Locale): string {
  return (BASE_LOCALES as readonly string[]).includes(locale)
    ? localizedHref(IPHONE_INSTALL_PATH, locale)
    : IPHONE_INSTALL_PATH;
}

/** Куда ведёт значок на экране «Домой» — `start_url` из `public/manifest.json`. */
export const PWA_START_URL = "/mini?src=pwa";

/** Приложение WeSetup (Android, iOS) уже открыто — инструкция ему не нужна. */
export const APP_HOME_URL = "/mini";

/** Пометка на `<html>`: чем открыта страница. */
export const IPHONE_INSTALL_ATTR = "data-iphone-install";
/** Пометка на `<html>`: Safari 26 и новее — «Поделиться» спрятано в меню «•••». */
export const IPHONE_IOS26_ATTR = "data-iphone-ios26";
/** Корень страницы: скрипт ставит ему тему устройства (`data-theme`). */
export const IPHONE_INSTALL_ROOT_ID = "iphone-install";

export type InstallDevice = "standalone" | "ios-safari" | "ios-other" | "android" | "desktop";

export type InstallDeviceHints = {
  userAgent?: string | null;
  /** `navigator.standalone` — iOS, открыто с экрана «Домой». */
  standalone?: unknown;
  /** `matchMedia("(display-mode: standalone)").matches`. */
  displayStandalone?: boolean;
  /** `navigator.maxTouchPoints`: iPad в Safari по умолчанию называет себя Mac. */
  maxTouchPoints?: unknown;
};

/** Приписка приложения WeSetup к User-Agent (`lib/mobile-app.ts`). */
const APP_MARKER = String.raw`(?:^|[\s;(])WeSetupApp\/\d`;

/**
 * Браузеры iOS, кроме Safari, и окна приложений (Telegram, Instagram, VK…):
 * в них нет «На экран «Домой»» или меню устроено иначе. Окна приложений на
 * WKWebView ещё и не пишут «Safari/» — их ловит вторая проверка.
 */
const IOS_NOT_SAFARI = String.raw`CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|YaBrowser|YaApp|YaSearchBrowser|GSA\/|Ddg\/|Instagram|FBAN|FBAV|FBIOS|FB_IAB|Line\/|Telegram|VKClient|vkclient|MailRuApp|Snapchat|Twitter|musical_ly|Bytedance|Pinterest|LinkedInApp|MicroMessenger|WhatsApp`;

/** Safari на iPhone и iPad: «Version/<n> … Safari/» и ни одной чужой приписки. */
const SAFARI_VERSION = String.raw`Version\/(\d+)[^ ]* (?:Mobile\/\S+ )?Safari\/`;

/** Safari 26 и новее: «Поделиться» — в меню «•••» справа от адреса. */
export const SAFARI_MENU_VERSION = 26;

export type InstallDeviceResult = {
  device: InstallDevice;
  /** Safari 26 и новее. */
  ios26: boolean;
  /** Куда сразу уйти со страницы: приложение уже открыто. */
  redirect: string | null;
};

/**
 * Чем открыта страница. Тот же расчёт — в `iphoneInstallBootstrapCode()`;
 * их совпадение по таблице User-Agent проверяет `iphone-install.test.ts`.
 */
export function classifyInstallDevice(hints: InstallDeviceHints): InstallDeviceResult {
  const ua = hints.userAgent ?? "";
  const app = new RegExp(APP_MARKER, "i").test(ua);
  if (app || hints.standalone === true || hints.displayStandalone === true) {
    return { device: "standalone", ios26: false, redirect: app ? APP_HOME_URL : PWA_START_URL };
  }
  const touches = typeof hints.maxTouchPoints === "number" ? hints.maxTouchPoints : 0;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touches > 1)) {
    const version = new RegExp(SAFARI_VERSION).exec(ua);
    const safari = Boolean(version) && !new RegExp(IOS_NOT_SAFARI).test(ua);
    return {
      device: safari ? "ios-safari" : "ios-other",
      ios26: safari && Number(version?.[1]) >= SAFARI_MENU_VERSION,
      redirect: null,
    };
  }
  return { device: /Android/i.test(ua) ? "android" : "desktop", ios26: false, redirect: null };
}

/**
 * Скрипт в начале страницы `/iphone` — до её отрисовки. Без синтаксиса новее
 * ES5: он должен сработать и в старом Safari, где страница хотя бы откроется.
 * Каждая часть под своим try: сбой одной не отменяет остальные.
 */
export function iphoneInstallBootstrapCode(): string {
  return (
    `(function(){try{var w=window,d=document,h=d.documentElement,n=w.navigator||{},u=n.userAgent||"",s=n.standalone===true,k="desktop",z=false,v;` +
    `try{s=s||!!(w.matchMedia&&w.matchMedia("(display-mode: standalone)").matches);}catch(e){}` +
    `var a=new RegExp(${JSON.stringify(APP_MARKER)},"i").test(u);` +
    `if(s||a)k="standalone";` +
    `else if(/iPhone|iPad|iPod/.test(u)||(/Macintosh/.test(u)&&typeof n.maxTouchPoints==="number"&&n.maxTouchPoints>1)){` +
    `v=new RegExp(${JSON.stringify(SAFARI_VERSION)}).exec(u);var f=!!v&&!new RegExp(${JSON.stringify(IOS_NOT_SAFARI)}).test(u);` +
    `k=f?"ios-safari":"ios-other";z=f&&+v[1]>=${SAFARI_MENU_VERSION};}` +
    `else if(/Android/i.test(u))k="android";` +
    `h.setAttribute("${IPHONE_INSTALL_ATTR}",k);if(z)h.setAttribute("${IPHONE_IOS26_ATTR}","");` +
    `try{var r=d.getElementById("${IPHONE_INSTALL_ROOT_ID}");if(r)r.setAttribute("data-theme",w.matchMedia&&w.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");}catch(e){}` +
    `if(k==="standalone")w.location.replace(a?"${APP_HOME_URL}":"${PWA_START_URL}");` +
    `}catch(e){}})();`
  );
}
