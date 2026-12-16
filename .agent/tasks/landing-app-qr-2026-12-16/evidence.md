# Evidence: QR-код для скачивания приложения (16.12.2026)

База: `origin/master` 656ae03 (#569). Спека: `spec.md` (AC1–AC7). Снимки (`raw/web/*.png`) в git не попадают (`.gitignore`: `.agent/**/*.png`); рядом лежат скрипты, которые их снимают, и итоговые JSON.

## Что сделано

- `src/components/public/app-stores-teaser.tsx` — под кнопками «RuStore» и «Скачать APK» анкор «QR-код для скачивания» (значок QR, `DialogTrigger`), по нажатию — фирменное окно сайта: заголовок, одна фраза «что будет после сканирования», переключатель «RuStore / Файл APK» (вид как в окне «Записаться на демо»), фирменный QR WeSetup, под ним тот же адрес ссылкой.
- `src/app/api/app-qr/[target]/route.ts` — `GET /api/app-qr/<rustore|apk>?locale=…` отдаёт SVG из `brandQrSvg` (знак WeSetup по центру, полоса «Отсканировать» на языке страницы). Только два постоянных адреса; другой — 404, неизвестный язык — русский.
- `src/lib/app-links.ts` — `APP_DOWNLOAD_QR_TARGETS`, `isAppDownloadQrTarget`, `appDownloadQrPayload` (APK — абсолютная ссылка сайта), `appDownloadQrImagePath`.
- `next.config.ts` — `api/app-qr/` добавлен к исключениям из общего `no-store` для `/api/*` (как `api/kp/qr/`): иначе маршрутный `public, max-age=86400` затирался.
- Тексты: `publicUi.appStores.{qr, qrTitle, qrLeadRustore, qrLeadApk, qrSource, qrApkTab, qrAltRustore, qrAltApk}` в ru/en/uz и в переведённых de/fr/tg/hy (ky — запасной ru, как и весь его `publicUi`); `npm run i18n:types`, `npm run i18n:locales`.
- Тесты: `src/app/api/app-qr/[target]/route.test.ts` (новый), `src/lib/app-links.test.ts`, `src/i18n/public-ui-localization.test.ts`.

## Критерии

| AC | Статус | Доказательства |
| --- | --- | --- |
| AC1 — анкор | PASS | `raw/web/app-qr-results.json`: во всех 6 прогонах (ПК: ru/en/uz светлая, ru тёмная; телефон: ru светлая и тёмная) анкор есть, текст по языку («QR-код для скачивания» / «QR code to download» / «Yuklab olish uchun QR-kod»), внутри колонки подвала. Это `<button aria-haspopup="dialog">` (тест `public-ui-localization`). В карточке настроек — тот же анкор (`settings-card-{light,dark}.png`). С меткой приложения `WeSetupApp/1.2.0 (android)` блока и анкора нет (`inApp: appLinks 0, qrAnchor 0`). |
| AC2 — фирменное окно | PASS | `dialog-*.png`: белая карточка `rounded-3xl`, заголовок 22 px «Скачайте WeSetup на телефон» (с `text-balance`), серый подзаголовок; на телефоне — лист снизу с ручкой. Esc закрывает (`closed: true`), фокус возвращается на анкор (`focusBack: true`); при открытии фокус — на выбранном варианте («RuStore»), а не кольцом вокруг крестика (`focusOnOpen: radio:RuStore:true`). |
| AC3 — что внутри QR | PASS | Снимки кода распознаны декодером jsQR: «RuStore» → `https://www.rustore.ru/catalog/app/ru.wesetup.app` во всех 6 прогонах и в кабинете (светлая и тёмная), в том числе со снимка всего окна; «Файл APK» → `http://localhost:3000/download/android` (локальный `NEXTAUTH_URL`). Для прода тест маршрута: `NEXTAUTH_URL=https://wesetup.ru/` и без него → `https://wesetup.ru/download/android`. Под кодом — адрес ссылкой: RuStore в новой вкладке, APK — `/download/android`. |
| AC4 — картинка с сервера | PASS | `raw/route-headers.txt`: 200 `image/svg+xml`, `cache-control: public, max-age=86400`, `content-security-policy: default-src 'none'`, `nosniff`; `/api/app-qr/ios` → 404 `no-store`; `?locale=xx` → русская подпись; прочие `/api` по-прежнему `no-store`. В HTML страниц кода нет (`htmlQr: false`), до открытия окна запросов к `/api/app-qr/` 0 (`before: 0`), после — ровно два (RuStore и APK). `qrcode` в клиент не импортируется. |
| AC5 — тексты | PASS | ru/en/uz + de/fr/tg/hy; `i18n-seed-locales --check` exit 0; тест: в en/uz во всех строках `publicUi.appStores` нет кириллицы. |
| AC6 — вид | PASS | `footer-*.png`, `dialog-*.png`, `settings-*.png`: ПК и телефон, светлая и тёмная тема, ru/en/uz; окно помещается в экран (`fits: true`), ничего не вылезает из колонки. QR — ч/б плитка (знак по центру), в тёмной теме белое окно кода остаётся белым. В кабинете правило «без рамок» само заменяет контур переключателя мягкой заливкой (`trackBorder: transparent`, `trackBg: --app-veil`). Градиентов, цветных теней и «прыгающих» значков нет. |
| AC7 — проверки | PASS | `raw/checks.log`: `npm run typecheck` exit 0; `npm run test:changed` — 75 файлов, 337/337 (в том числе новый `route.test.ts`, `extra-locales`, `public-ui-localization`, `app-links`); новые тесты по отдельности 14/14; eslint — единственная ошибка `react/no-children-prop` в строке 15 `public-ui-localization.test.ts` есть в master без изменений. |

## Прод (после влития #570, сборка `e444ffc`)

- Выкат 49731237062 — успешно; `/api/build-info` на wesetup.ru → `e444ffc`.
- HTML главной (`curl`): в блоке подвала `data-app-links` — `<button … data-app-qr-open aria-haspopup="dialog" data-slot="dialog-trigger">` с текстом «QR-код для скачивания».
- `raw/prod/prod-route-headers.txt`: `/api/app-qr/rustore?locale=ru` и `/api/app-qr/apk?locale=en` → 200 `image/svg+xml`, `public, max-age=86400`, CSP `default-src 'none'`, `nosniff`; `/api/app-qr/ios` → 404 `no-store`.
- `raw/prod/prod-svg-decode.jsonl` (скрипт `raw/prod/decode-svgs.js`: SVG, скачанные с прода, отрисованы в Chromium без сети и распознаны jsQR): RuStore (ru, uz) → `https://www.rustore.ru/catalog/app/ru.wesetup.app`; «Файл APK» (ru, en) → `https://wesetup.ru/download/android`; подписи «Отсканировать» / «Scan me» / «Skanerlang».
- Прощёлкать окно в браузере на самом проде из облачной сессии не удалось: соединения с wesetup.ru через зарубежный прокси обрывались (`ws_closed_mid_exchange`, к концу 0 из 7 запросов; Chromium получал `502 upstream request failed`, стили не загрузились и за 10 попыток) — та же известная беда, что в `deploy-ssh-wait-2026-11-21`. Окно в браузере проверено локально на том же коде (таблица выше).

## Найдено по ходу

- **Общий `no-store` для `/api/*`** (`next.config.ts`) перекрывал `Cache-Control` маршрута — первая запись `route-headers.txt` показала `no-store`. Исправлено исключением `app-qr/` рядом с `kp/qr/`; проверено после перезапуска сервера.
- **Фокус после закрытия терялся**: окно открывалось обычной кнопкой, и Radix не знал, куда вернуть фокус. Анкор стал `DialogTrigger` — фокус возвращается.
- **Кольцо фокуса вокруг крестика** при открытии мышью: первый фокусируемый элемент окна — крестик. Теперь `onOpenAutoFocus` ставит фокус на выбранный вариант.
- **Тесты маршрута с `[target]` в пути** `node --test` молча не находит (читает `[...]` как шаблон) — запускать с `[[]target]`, как делает `scripts/test-changed.mjs` (`nodeTestPathArg`).
- Локальная база отставала от схемы (`ColumnNotFound` при входе) — `npx prisma db push` на локальной `wesetup_dev`.
