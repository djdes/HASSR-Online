# Evidence — iphone-install-2026-12-18

Ветка `claude/iphone-install-179762397318950` от `origin/master` `0156043e2`; затем в неё влит свежий `origin/master` `05c93d09b` (#614) — коммит `13dbd2399`, без конфликтов.
Проверено 2026-12-18 на текущем коде: dev-сервер (`next dev`, localhost:3000) и прогоны команд ниже. Свежая проверка (`verdict.json`) — PASS с замечаниями F1–F4; они разобраны в `problems.md`, после правок всё проверено заново (раздел «Повторная проверка после замечаний»).
Снимки (PNG) лежат в `raw/web/dev/` локально (в git не попадают по `.gitignore`), JSON, SVG и логи — в `raw/` в git.

## Итог по критериям

| AC | Статус | Коротко |
|----|--------|---------|
| AC1 | PASS | `/iphone`, `/en/iphone`, `/uz/iphone` → 200, свой язык, 4 шага, советы; `noindex, follow`; в `sitemap.xml` (337 адресов) нет; `/de/iphone` никуда не ведёт — ссылки и QR для прочих языков дают `/iphone` |
| AC2 | PASS | Манифест на языке страницы, `apple-mobile-web-app-capable`, `mobile-web-app-capable`, заголовок «WeSetup», `black-translucent`, `apple-touch-icon`, 13 заставок — общий `pwaInstallMetadata`; теги `/mini/login` на ветке совпадают с продом (49 из 49) |
| AC3 | PASS | `navigator.standalone`, `display-mode: standalone` → `location.replace("/mini?src=pwa")`, приложение WeSetup → `/mini`; юнит-тест прогоняет скрипт в песочнице, браузер — переход на `/mini?src=pwa` |
| AC4 | PASS | Таблица из 22 строк: скрипт и `classifyInstallDevice` совпадают; в браузере Safari 18/26, iPad, Chrome iOS (копирование ссылки), Telegram, Android, компьютер — свой блок, без ошибок на странице |
| AC5 | PASS | `rustore, apk, iphone`; полезная нагрузка по языку; `/api/app-qr/iphone` → SVG 200, код читается в нужный адрес; `IPHONE`/`ios` → 404; в окне вкладка «iPhone», текст, адрес, строка «Как приложение» |
| AC6 | PASS | Ссылка «iPhone» → `/iphone` (на en/uz — свой адрес) с подписью; описание без «iPhone — скоро» — и в частичных словарях de/fr/tg/hy (F1); прежние проверки RuStore/APK/QR зелёные |
| AC7 | PASS | `/download/ios` → 307 `/iphone` (с cookie en → `/en/iphone`, uz → `/uz/iphone`), `no-store`, вне публичного кэша; страж `relative-redirect` без исключений |
| AC8 | PASS | Новые ключи во всех трёх словарях, в en/uz кириллицы нет, `i18n:types` без изменений после правки, `i18n:check` 109/109 |
| AC9 | PASS | Один акцент; карточки — заливка на тонированном фоне без рамок, кнопки без свечения (проверено по вычисленным стилям); тёмная тема; 320 px без горизонтальной прокрутки, значки макета «Домой» квадратные, подпись в одну строку (F3) |
| AC10 | PASS | Локально до и после замечаний: `npm run typecheck` 0, `npm run test:gate` (полный прогон) 9926/0, целевые 103/103, `i18n:check` 109/109. CI на пуше в `master` (`bdbfe52aa`, прогон 50411326852): «Type-check & Targeted tests» и «Full Tests 1/4…4/4» — success |
| AC11 | PASS | Прод отдаёт `bdbfe52aa`; `/iphone`, `/en/iphone`, `/uz/iphone` 200 с тегами установки; QR → `https://wesetup.ru/iphone` (en/uz — свои); `/download/ios` 307; `IPHONE` 404; в sitemap нет; 14 браузерных сценариев и окно QR на лендинге — без замечаний |

## AC1 — особый адрес

- Страница `src/app/iphone/page.tsx`, языковые копии `src/app/en/iphone/page.tsx`, `src/app/uz/iphone/page.tsx` (реэкспорт), маршрут в `TRANSLATED_PUBLIC_ROUTES` (`src/i18n/site-locale.ts:26`).
- `generateMetadata`: `title.absolute`, описание, `robots: { index: false, follow: true }` (`page.tsx:54–65`).
- HTTP: `raw/web/dev-http/http-results.json` — по каждой странице статус 200, `lang` ru/en/uz, заголовки «Установка WeSetup на iPhone» / «Install WeSetup on iPhone» / «WeSetup'ni iPhone'ga o‘rnatish», `robots` `noindex, follow`, 4 шага, в `<main>` en/uz нет кириллицы; `sitemap-mentions-iphone: false`.
- Браузер: `raw/web/dev/results.json` → `iphone-en`, `iphone-uz` (по 4 шага, блок Safari).
- Адрес для остальных языков: `iphoneInstallHref` (`src/lib/iphone-install.ts:33`) → `/iphone`; тест «адрес инструкции: своя страница у ru, en, uz; остальные языки — русская».

## AC2 — ставится как приложение

- `src/lib/pwa-install-metadata.ts` — один набор тегов для кабинета (`src/app/mini/layout.tsx`) и `/iphone` (`page.tsx:63`).
- Тест `src/lib/pwa-install-metadata.test.ts` (2/2): манифест по языку, `appleWebApp` и старый тег Apple; оба файла берут общий набор и своих тегов Apple не ставят.
- HTTP (`http-results.json`): `manifest` `/manifest.json` · `/manifest-en.json` · `/manifest-uz.json`, `apple-mobile-web-app-capable=yes`, `mobile-web-app-capable=yes`, `apple-mobile-web-app-title=WeSetup`, `black-translucent`, `apple-touch-icon`, 13 заставок.
- Кабинет не изменился: `raw/web/mini-head-dev-vs-prod.txt` — `<head>` `/mini/login` на ветке и на проде (`0156043e2`): 49 тегов, совпадают все, кроме `sizes` у favicon (dev-сборка Next описывает его как 64×64, прод — 16×16; к задаче не относится).

## AC3 — с экрана «Домой» открывается кабинет

- Скрипт `iphoneInstallBootstrapCode()` (`src/lib/iphone-install.ts:116`) стоит первым в корне страницы (`page.tsx:94`, `http-results.json` → `script-first-in-root: true`) и до отрисовки уводит запуск с экрана «Домой» на `start_url` манифеста — какой бы адрес iOS ни сохранила.
- Тесты `src/lib/iphone-install.test.ts`: скрипт в `vm`-песочнице для всей таблицы даёт тот же `redirect`, что `classifyInstallDevice`; `PWA_START_URL` равен `start_url` манифеста; скрипт — ES5 (без стрелок, `let`/`const`, шаблонных строк).
- Браузер (`raw/web/dev/results.json`): `standalone-ios` (`navigator.standalone = true`) и `standalone-display-mode` → переход на `/mini?src=pwa` (дальше вход: `/mini/login?next=%2Fmini%3Fsrc%3Dpwa`); `wesetup-app` (UA приложения) → `/mini`.
- Без скрипта (переход внутри сайта) то же делает `IphoneInstallDeviceSync` (`src/app/iphone/iphone-install-client.tsx`).

## AC4 — свой блок для устройства

- `classifyInstallDevice` (`src/lib/iphone-install.ts:92`): iPhone/iPod/iPad и Mac с сенсором (iPad в режиме компьютера), Safari по `Version/… Safari/` без меток других браузеров и окон приложений, iOS 26 — по `Version/26+`.
- Тест: таблица из 22 UA (Safari 18/26, iPad, Chrome/Firefox/Edge/Яндекс/DuckDuckGo на iOS, Telegram/Instagram/VK/Facebook/Google, Android Chrome, приложение WeSetup на Android и iOS, Chrome и Safari на компьютере, запуск с экрана «Домой», пустой UA); скрипт и функция совпадают по всей таблице.
- Браузер (`results.json`): `iphone-safari18` — только шаги, шаг 1 «классический»; `iphone-safari26` — шаг 1 про «•••» (`iphone-safari26-step1.png`); `ipad-desktop-ua` → `ios-safari`; `iphone-chrome` → плашка «Откройте эту страницу в Safari», кнопка → «Ссылка скопирована», в буфере `…/iphone`; `iphone-telegram` → та же плашка; `android` → карточка RuStore + APK (`https://www.rustore.ru/catalog/app/ru.wesetup.app`, `/download/android`); `desktop` → QR этой страницы (`/api/app-qr/iphone?locale=ru`, картинка загружена) и ссылка «Скачать QR для печати». Ошибок на странице нет ни в одном прогоне.

## AC5 — окно QR

- `APP_DOWNLOAD_QR_TARGETS = ["rustore", "apk", "iphone"]`, `appDownloadQrPayload` (`src/lib/app-links.ts:155,168`); тест `src/lib/app-links.test.ts`: iphone → `/iphone`, `/en/iphone`, `/uz/iphone`, de → `/iphone`; `IPHONE` не цель.
- Маршрут `src/app/api/app-qr/[target]/route.ts`; тест `route.test.ts` декодирует SVG по пикселям (`jsqr`) для undefined/ru/en/uz/de и проверяет 404 `no-store` для `ios`, `IPHONE`, мусора и `%2e%2e`.
- HTTP: `raw/web/dev-http/qr-iphone-{ru,en,uz}.svg` → `image/svg+xml`, декодируются в `http://localhost:3000/iphone`, `/en/iphone`, `/uz/iphone` (на проде origin — `https://wesetup.ru`); `/api/app-qr/IPHONE` → 404.
- Браузер (`results.json#landing`): вкладки «RuStore», «Файл APK», «iPhone»; на «iPhone» — картинка `/api/app-qr/iphone?locale=ru`, адрес `localhost:3000/iphone` со ссылкой `/iphone`, строка `data-app-qr-iphone`, строки APK нет; на «Файл APK» строка про автообновление на месте (`landing-qr-iphone.png`).

## AC6 — подвал и карточка в кабинете

- `src/components/public/app-stores-teaser.tsx:94` — третья ссылка `data-app-iphone` на `iphoneInstallHref(locale)` с `aria-label`.
- Тест `src/i18n/public-ui-localization.test.ts` (ru/en/uz): ссылка и подпись, описание без «iPhone и/and/va Google Play», RuStore/APK/QR-анкор, QR не в HTML страницы, в en/uz без кириллицы.
- Браузер: ссылка `href="/iphone"`, текст «iPhone» (`landing-footer-apps.png`).

## AC7 — `/download/ios`

- `src/app/download/ios/route.ts`: `relativeRedirect(iphoneInstallHref(resolveRequestLocale(request)))` + `Cache-Control: no-store`; `/download/ios` в `NON_CACHEABLE_PUBLIC_PREFIXES` (`src/lib/robots-txt.ts:174`) — адрес зависит от cookie, общий кэш его не держит.
- Тест `src/app/download/ios/route.test.ts` (3/3); `src/lib/relative-redirect.test.ts` зелёный без новых исключений.
- HTTP (`http-results.json#redirects`): без cookie → 307 `/iphone`, en → `/en/iphone`, uz → `/uz/iphone`, везде `no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0`.

## AC8 — тексты

- Ключи `publicUi.appStores.{description,iphoneLabel,qrLeadIphone,qrIphoneTitle,qrIphone,qrAltIphone}` и пространство `iphoneInstall` во всех `src/i18n/messages/{ru,en,uz}.json`; `src/i18n/message-contract.d.ts` пересобран `npm run i18n:types` (после последней правки текста не меняется).
- `npm run i18n:check` → 109/109 (`raw/i18n-check.tail.log`); `namespace-bindings` зелёный.
- Узбекское описание переписано без апострофа («App Store kerak emas»): React выводит `'` как `&#x27;`, и проверка текста на странице его не находила.

## AC9 — оформление

- Цвета — переменные темы приложения (`mini-theme.css`); на `/iphone` (`src/app/iphone/iphone-install.css`): фон `#f3f4f9` (как фон кабинета), карточки и вторичная кнопка без рамок, `--mini-btn-shadow: none`, `--mini-card-shadow: none`.
- Браузер (`results.json`): светлая тема — фон `rgb(243, 244, 249)`, карточки `rgb(255, 255, 255)`, рамки `rgba(0, 0, 0, 0)`, тени кнопок `none`; тёмная — фон `rgb(43, 40, 65)`, карточки `rgb(58, 55, 87)`, рамок и теней нет; `iphone-320` — `scrollWidth` не больше `clientWidth`.
- `one-accent`, `borderless`, `neutral-palette`, `single-column-grids` — зелёные.

## AC10 — проверки

- `npm run typecheck` → 0 (`raw/typecheck-npm.log`, 15 с с кэшем). Первый прогон с лимитом 8 ГБ упал по памяти рядом с dev-сервером (`raw/typecheck-npm-oom-before-cache.log`); полный прогон с лимитом CI (12 ГБ) — 0 ошибок (`raw/typecheck-full-12gb.log`).
- `npm run test:gate` → сам расширился до полного прогона (93 связанных тестовых файла > 80): 9882 / 0 (`raw/test-gate.log`).
- Целевые тесты (23 файла: новые и сканирующие маршруты, `relative-redirect`, `seo-metadata-hygiene`, `route-slug-collisions`, `namespace-bindings`, `robots-txt`, `site-locale`, `public-ui-localization`, `manifest`, …) → 132/132 (`raw/tests-targeted.log`).
- `npx eslint` по 18 новым и изменённым файлам: единственная ошибка (`react/no-children-prop`) — в `public-ui-localization.test.ts:16`, она же есть в `master` без этих правок (`raw/eslint.log`).
- CI PR — после пуша.

## Повторная проверка после замечаний

Код: `8ed7ed855` (правки F1–F3 из `problems.md`) поверх слияния `13dbd2399` со свежим `origin/master` `05c93d09b`.

| Проверка | Результат | Где |
|---|---|---|
| `npm run i18n:types` после слияния | изменений нет | — |
| `npm run i18n:check` | 109/109 | `raw/i18n-check-after-merge.tail.log` |
| `npx tsx scripts/i18n-seed-locales.ts --check` | 0 | `raw/i18n-seed-locales-check-after-merge.log` |
| `npm run typecheck` | 0 (4 мин) | `raw/typecheck-after-merge.log` |
| `npm run test:gate` | сам расширился до полного прогона (93 связанных файла > 80): 9926 / 0 | `raw/test-gate-after-merge.log` |
| Целевые тесты (24 файла, список рядом) | 103/103 | `raw/tests-targeted-after-merge.log`, `raw/tests-targeted-after-merge.files.txt` |
| Браузер `raw/web/iphone-browser.js` (dev) | `problems: []`; все сценарии AC3, AC4, AC9 и окно QR на лендинге — как раньше | `raw/web/dev-after-merge/results.json`, `raw/web/browser-dev-after-merge.log` |
| HTTP `raw/web/http-check.py` (dev) | `problems: []`; QR → `/iphone`, `/en/iphone`, `/uz/iphone`; `/download/ios` → 307 по cookie | `raw/web/dev-http-after-merge/http-results.json` |
| F2: текст шага 4 на страницах | ru «Если WeSetup попросит войти…», en «If WeSetup asks you to sign in…», uz «WeSetup kirishni so‘rasa…»; старой фразы нет | `curl` по `/iphone`, `/en/iphone`, `/uz/iphone` |
| F3: макет «Домой» 320/360/390 px | 320 — значок и слоты 47,1×47,1, подпись в одну строку по центру, `scrollWidth` 320; 360/390 — 52×52 | `raw/web/f3-measure.json` (`raw/web/f3-measure.js`) |

## AC11 — прод

PR djdes/HASSR-Online#615 влит в `master` сквошем (`bdbfe52aa`); выкатка — прогон `deploy.yml` 50411326852, все задания success (`raw/prod/extra-checks.md`). `https://wesetup.ru/api/build-info` → `fullBuildId` `bdbfe52aa27b6ada258a1226b9c586dfbb02e1de`.

Проверено 2026-12-19 на `https://wesetup.ru` теми же скриптами, что и на dev (через curl с повторами: прокси сессии рвёт соединения):

- **HTTP** — `python3 raw/web/http-check.py https://wesetup.ru raw/prod/http` → `problems: []` (`raw/prod/http/http-results.json`):
  - `/iphone`, `/en/iphone`, `/uz/iphone` → 200, `lang` ru/en/uz, `noindex, follow`, `public, max-age=0, s-maxage=60`, манифест на языке страницы, `apple-mobile-web-app-capable=yes`, заголовок «WeSetup», `black-translucent`, `apple-touch-icon`, 13 заставок, скрипт первым в корне;
  - `/api/app-qr/iphone?locale=ru|en|uz` → SVG 200, декодируется в `https://wesetup.ru/iphone`, `https://wesetup.ru/en/iphone`, `https://wesetup.ru/uz/iphone`; `/api/app-qr/IPHONE` → 404;
  - `/download/ios` → 307 `/iphone` (cookie en → `/en/iphone`, uz → `/uz/iphone`), `no-store`;
  - `sitemap.xml` без `iphone`.
- **Браузер** — `VIA_CURL=1 node raw/web/iphone-browser.js https://wesetup.ru raw/prod/browser` → `problems: []` (`raw/prod/browser/results.json`): Safari 18 и 26, iPad, Chrome iOS и Telegram (плашка «Откройте в Safari»), Android, компьютер (QR), тёмная тема, 320 px, en, uz; запуск с экрана «Домой» → `/mini?src=pwa`, приложение WeSetup → `/mini`; на лендинге ссылка «iPhone» и вкладка «iPhone» в окне QR (адрес `wesetup.ru/iphone`, строка «Как приложение»), на вкладке APK строка про автообновление на месте. Через прокси дважды не дошли `/apple-icon.png` и предзагрузка `/privacy` — сам значок проверен отдельно: 200, PNG 180×180 без прозрачности (`raw/prod/extra-checks.md`).
- **QR в окне на лендинге** — код со снимка прода распознан `jsqr`: `https://wesetup.ru/iphone` (`raw/prod/extra-checks.md`).
- **F3 на проде** — `VIA_CURL=1 node raw/web/f3-measure.js https://wesetup.ru` (`raw/prod/f3-measure.json`): 320 px — значок и слоты 47,1×47,1, подпись в одну строку, прокрутки нет; 360/390 px — 52×52.

Правки проверочных скриптов при проверке прода: `http-check.py` пропускает строку прокси `HTTP/1.1 200 Connection Established` перед ответом сайта (без этого 307 читался как 200, а обрыв — как ответ); `f3-measure.js` получил режим `VIA_CURL` и ждёт применения CSS страницы (первый замер без него попал на недогруженный файл стилей и показал чужую раскладку).
