# Spec — iPhone: QR, special URL and «add to Home Screen» guide

Task ID: `iphone-install-2026-12-18`
Status: FROZEN (2026-12-18, before implementation)

## Request (owner, verbatim)

> сделай QR для айфона с ссылкой на сайт в спец URL откуда загружается приложение и инструкцией
> добавить на рабочий стол как приложение чтобы всё сработало, придумай как лучше всё сделать

The owner delegated the design («придумай как лучше»). There is no App Store app; on iPhone
WeSetup is installed as a home-screen web app (PWA) from the site.

## What exists today (facts this design builds on)

- PWA manifest `public/manifest.json` (+ `/manifest-en.json`, `/manifest-uz.json`):
  `id` `/mini`, `start_url` `/mini?src=pwa`, `scope` `/`, `display` `standalone`, name «WeSetup».
  It is linked only from `src/app/mini/layout.tsx`, together with `appleWebApp`
  (title «WeSetup», `black-translucent`, splash images from `iosStartupImages()`) and the legacy
  `apple-mobile-web-app-capable` tag. The iPhone icon is `src/app/apple-icon.png` (root layout).
- Footer / notification settings block «Мобильное приложение» (`AppStoresTeaser`): RuStore,
  APK and the «QR-код для скачивания» dialog with two targets `rustore | apk`
  (`APP_DOWNLOAD_QR_TARGETS`), SVG from `/api/app-qr/<target>?locale=`. Text says
  «iPhone и Google Play — скоро».
- Web push does not exist (only the native app has push) → the guide must not promise
  notifications.
- A home-screen web app on iOS keeps its own cookies: a Safari login does not carry over.
- Localised public pages are real folders `src/app/{en,uz}/<route>` + `TRANSLATED_PUBLIC_ROUTES`;
  other locale prefixes (`/de/…`, `/tg/…`) are 404 on prod.
- Route handlers must not send an absolute `Location` built from the request
  (`relative-redirect.test.ts`) → use `relativeRedirect`.

## iOS facts used by the guide (researched 2026-12-18)

- iOS ≤ 18, Safari: «Поделиться» (square with an up arrow) → scroll → «На экран «Домой»» →
  «Добавить».
- iOS 26, Safari: «•••» right of the address bar → «Поделиться» → scroll → «На экран «Домой»»
  (missing → «Редактировать действия») → keep «Открыть как веб‑приложение» on → «Добавить».
- Safari 26 UA contains `Version/26`. In-app browsers (Telegram, Instagram, VK, Facebook, …)
  cannot add to the Home Screen; Chrome/Firefox/Edge/Yandex on iOS have other menus.
- Unknown whether iOS saves the manifest `start_url` or the current URL → handle both.

## Design

1. **Special URL `/iphone`** (`/en/iphone`, `/uz/iphone`): a public page styled like the app
   (mini theme, like `/delete-account`). Hero with the app icon «WeSetup для iPhone» and three
   facts (icon on the Home Screen and full screen; updates itself; no App Store / Apple ID).
   Four illustrated steps (drawn with CSS/SVG + Lucide icons, no Apple images):
   1. «Поделиться» (iOS 26: first «•••»); 2. scroll → «На экран «Домой»» (or «Редактировать
   действия»); 3. «Открыть как веб‑приложение» on → «Добавить»; 4. open WeSetup from the Home
   Screen and sign in inside it (phone or email + password, as on the site).
   Then «Если что-то не так» tips (no «На экран «Домой»» → open the page in Safari; opened as a
   Safari tab → delete the icon and add again with «Открыть как веб‑приложение» on; allow the
   camera for QR login / stickers). No promise of notifications.
2. **Install metadata on `/iphone`**: the same manifest (`pwaManifestHref(locale)`), `appleWebApp`
   and legacy `apple-mobile-web-app-capable` as `/mini`, from one shared helper used by both
   (mini values unchanged). `robots: noindex, follow`; not in the sitemap. The HTML does not
   depend on User-Agent or cookies (locale comes from the URL), so the public cache stays valid.
3. **Early inline script** (hand-written ES5 string, like `deviceLiteBootstrapCode`), first in
   the page body:
   - standalone (`navigator.standalone === true` or `display-mode: standalone`) or the WeSetup
     native app UA → mark `<html data-iphone-install="standalone">` (page shows «Открываем
     WeSetup…» only) and `location.replace("/mini?src=pwa")` — works whichever URL iOS saved;
   - otherwise classify `ios-safari | ios-other | android | desktop` (iPad = Macintosh with
     `maxTouchPoints > 1`) and set `data-iphone-install`, plus `data-iphone-ios26` for Safari ≥ 26.
   A client component repeats the classification when the attribute is missing (client-side
   navigation), from the same TS function the string is tested against.
   CSS shows by attribute: `ios-other` → banner «Откройте в Safari» + «Скопировать ссылку»;
   `android` → card with RuStore and APK; `desktop` → card with the QR code of this page to scan
   with the iPhone camera and a link to the SVG for printing. Without JS: the Safari steps.
4. **QR dialog**: third target `iphone` → payload `<origin>/iphone` (`/en/iphone`, `/uz/iphone` for
   en/uz; other locales → `/iphone`); tab «iPhone» (radiogroup of three), lead text for iPhone,
   address `wesetup.ru/iphone` under the code, info strip «Как приложение · …». `/api/app-qr/iphone`
   serves it (locale-aware payload).
5. **Footer block**: third link «iPhone» → `/iphone` (localised); description: Android — RuStore or
   APK, iPhone — from the site, without the App Store; Google Play — soon. Doc comment updated.
6. **`/download/ios`** → 307 (relative) to the localised `/iphone` (cookie locale), `no-store` —
   the iOS sibling of `/download/android`.
7. **Texts** in ru/en/uz (`publicUi.appStores.*`, new namespace `iphoneInstall`), en/uz without
   Cyrillic, `npm run i18n:types`.
8. **Docs**: `docs/PWA.md` section «Установка на iPhone (/iphone)»; fix its stale push note.

## Non-goals

- No native iOS app, App Store or TestFlight work; no web push.
- No change to the manifest (`scope`, `start_url`, `id`) or to the native Android app.
- No change to how QR stickers open (Camera → Safari stays as is).

## Acceptance criteria

- **AC1 — special URL.** `GET /iphone`, `/en/iphone`, `/uz/iphone` → 200 with the guide in that
  language (title, 4 steps naming «Поделиться», «На экран «Домой»», «Открыть как веб‑приложение»,
  «Добавить» or their en/uz equivalents, the sign-in note, the tips). `robots` noindex, follow;
  not in `sitemap.xml`. `/de/iphone` is not linked from anywhere.
- **AC2 — installable as the app.** The `/iphone` HTML has `<link rel="manifest">` (localised),
  `apple-mobile-web-app-capable=yes`, `mobile-web-app-capable=yes`,
  `apple-mobile-web-app-title=WeSetup`, the status bar style, `apple-touch-icon` and the startup
  images. `/mini` metadata output is unchanged (same values, via the shared helper).
- **AC3 — opens the app from the Home Screen.** In standalone display mode (`navigator.standalone`
  or `display-mode: standalone`) or in the WeSetup app, `/iphone` replaces itself with
  `/mini?src=pwa` before showing the guide. Unit test runs the inline script with fakes;
  browser check with `navigator.standalone = true`.
- **AC4 — right block for the device.** Script + TS classifier agree on a UA table (iPhone Safari
  18 and 26, iPad desktop-mode Safari, Chrome iOS, Firefox iOS, Telegram/Instagram/VK in-app,
  Android Chrome, desktop Chrome/Safari). Browser check: iPhone Safari → steps only; Telegram iOS →
  «Откройте в Safari» + copy link; Android → RuStore/APK card; desktop → QR card; no page errors.
- **AC5 — QR dialog.** Targets `rustore, apk, iphone` in this order; `appDownloadQrPayload("iphone",
  origin, locale)` → `<origin>/iphone`, `/en/iphone`, `/uz/iphone`, other locales `/iphone`;
  `/api/app-qr/iphone?locale=ru` → 200 SVG; unknown targets still 404. Dialog shows the «iPhone»
  tab with its lead, address and info strip; the decoded QR equals the payload.
- **AC6 — footer.** Footer and notification card have the «iPhone» link to the localised `/iphone`;
  description no longer says iPhone is «скоро»; existing RuStore/APK/QR checks still pass.
- **AC7 — `/download/ios`.** 307 with relative `Location` `/iphone` (`/en/iphone` with the en cookie),
  `Cache-Control: no-store`; allowed by the redirect guard without an exception.
- **AC8 — texts.** ru/en/uz have every new key; en/uz have no Cyrillic; `i18n:types` regenerated;
  `i18n:check` passes; no hard-coded Russian UI strings in components.
- **AC9 — design rules.** One accent `#5566f6`, no box borders on cards (fill surfaces), no
  coloured glow; readable in the dark theme (`prefers-color-scheme`/site theme as other mini-theme
  pages); fits 320 px wide without horizontal scroll.
- **AC10 — checks.** `npm run typecheck` 0 errors; `npm run test:gate` green; route-scanning tests
  (`relative-redirect`, `seo-metadata-hygiene`, `route-slug-collisions`, `namespace-bindings`,
  `robots-txt`, `site-locale`, `public-ui-localization`, `manifest`) green; PR CI green.
- **AC11 — production.** After the master deploy: `/iphone`, `/en/iphone`, `/uz/iphone` 200 with
  install tags; `/api/app-qr/iphone` 200 SVG; `/download/ios` 307 → `/iphone`; landing dialog shows
  the iPhone tab.
