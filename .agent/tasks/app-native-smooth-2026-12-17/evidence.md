# Evidence — app-native-smooth-2026-12-17

Ветка `claude/app-native-smooth-179753656830129` от `origin/master` 0b7d63e78. Проверено 2026-12-18 на текущем коде.
Снимки (PNG) лежат рядом в `raw/` локально (в git не попадают по `.gitignore`), логи и замеры — в `raw/` в git.

## Итог по критериям

| AC | Статус | Коротко |
|----|--------|---------|
| AC1 | PASS | Плагин `QrScanner` (CameraX 1.7.0 + ML Kit 17.3.0 со встроенной моделью), слой сканера, логика повторов; 21 тест, снимки телефон/планшет во всех трёх состояниях |
| AC2 | PASS | `native-qr.ts` + `use-native-qr-scan.ts`; QR-лист, поле журнала (все форматы), экран без связи, чек-листы; без плагина — прежний сканер сайта (снимок) |
| AC3 | PASS | `OfflineShell`: копия `/mini-offline` и статики в памяти приложения, атомарная замена, не чаще раза в 30 мин; 11 тестов; `offline.html` в APK |
| AC4 | PASS | 502/503/504 и обрыв → копия экрана без связи (`#u=`), 4xx → страница сайта; `mini-sw.js` — то же для навигации, `/mini-offline/sync` не трогает |
| AC5 | PASS | `OfflineAgent.setQueue` → WorkManager (сеть, рост паузы) → скрытый WebView `/mini-offline/sync` ≤ 90 с; тост во всех языках (снимок) |
| AC6 | PASS | `WebViewGate`: Chromium < 111 → родной экран «Обновите Android System WebView»; 7 тестов, снимки телефон/планшет |
| AC7 | PASS | Заставка до 4 с, страница закрывает её по `DOMContentLoaded`; полоса загрузки (снимок); перезапуск экрана при гибели рендерера; приоритет рендерера |
| AC8 | PASS | `data-lite` до первой отрисовки (приложение — по ОЗУ/ядрам/low-RAM, браузер — `deviceMemory`/ядра); без размытий, каскадов, мерцания и переходов |
| AC9 | PASS | View Transitions 200 мс, шапка/меню/панель — именованные и стоят на месте; замер CPU×6 с `data-lite` и без |
| AC10 | PASS | 1.3.0 / сборка 7, «Что нового», `test:release` 14/14; APK выпуска 18,8 МБ, только arm64-v8a/armeabi-v7a/x86_64, библиотеки сжаты |
| AC11 | PASS | Gradle 77/77 + assembleDebug; typecheck; eslint 38 файлов; полный прогон тестов сайта 9764/0; i18n 109/109; все снимки |
| AC12 | PENDING | PR, слияние, деплой и «APK на сайт» — после этого отчёта (дополняется после выкатки) |

## AC1 — родной сканер в APK

- Регистрация: `mobile/android/app/src/main/java/ru/wesetup/app/MainActivity.java:42` `registerPlugin(QrScannerPlugin.class)`.
- Зависимости: `mobile/android/variables.gradle:12` `cameraxVersion = '1.7.0'`; `app/build.gradle` — `camera-camera2`, `camera-lifecycle`, `camera-view`, `com.google.mlkit:barcode-scanning:17.3.0` (встроенная модель — в APK `assets/mlkit_barcode_models/*.tflite`, см. `raw/android/apk-release.txt`).
- Методы `QrScannerPlugin.java`: `isAvailable` (:71), `start` (:78; ошибки `no-camera` :80, `denied` :95, `unavailable` :134), `accept` (:140), `reject` (:154), `stop` (:164); события `code` (:179) и `closed` (:224); системная «Назад» закрывает (:204).
- Слой `QrScannerOverlay.java` / `ScannerFrameView.java`: затемнение `0xA30B1024` (`ScannerFrameView.java:31`), уголки со скруглением, бегущая линия (`lineAnimator`), плашка отказа `CHIP_MS = 2500` (`QrScannerOverlay.java:30`), «принято» `showAccepted` (:198), отступы под системные полосы и вырез (:95–99), фонарик по наличию вспышки.
- Повторы `QrScanSession.java:21–23`: тот же код не чаще 1,5 с, отклонённый молчит 2,5 с, пока сайт не ответил — новые коды не шлются (ожидание ответа ≤ 3 с).
- Тесты: `QrScanSessionTest` 7/7, `QrScannerOverlayTest` 14/14.
- Снимки (Robolectric, native graphics): `raw/android/qr-phone.png`, `qr-phone-wrong-code.png`, `qr-phone-accepted.png` (360×640 dp), `qr-tablet-portrait.png`, `qr-tablet-wrong-code.png`, `qr-tablet-accepted.png` (800×1280 dp), `qr-tablet-landscape.png` (1280×800 dp).

## AC2 — сайт пользуется родным сканером

- `src/lib/native-qr.ts`: `hasNativeQrScanner` (:59, по наличию метода), `nativeQrFailure` (:64), `startNativeQrScan` (:96 — подписка на `code`/`closed` до `start`, ответ `accept`/`reject` по результату обработчика). Тесты `src/lib/native-qr.test.ts` 10/10.
- `src/lib/use-native-qr-scan.ts` — общий хук; вызывающие: `src/app/mini/_components/qr-camera-sheet.tsx` (по умолчанию `formats = "qr"`), `src/components/journals/scan-to-field.tsx:54` (`formats="all"`), `src/components/offline/app/offline-app.tsx`, `src/components/checklists/checklist-evidence-form.tsx`.
- Без плагина (браузер, iPhone, старый APK) или при `unavailable`/ошибке старта — прежний сканер `html5-qrcode`: `raw/web/web-scanner-fallback.png`, `raw/web/web-evidence.json#webScanner` (`nativeBridge: false`, окно «Сканирование QR-кода», видео 640×480).

## AC3 — копия экрана без связи в APK

- `OfflineShell.java`: экран `/mini-offline` (:53), `?shell=app` (:54–55), обновление не чаще `REFRESH_EVERY_MS = 30 мин` (:57), предел 40 МБ / 600 файлов (:58–59), разбор статики из HTML и CSS `url()` (:61–63, :347), подмена `/_next/static/*` из копии (:189), переход без сети `#u=<путь>` (:131), запись через временный файл и `renameTo` (:414), смена текущей копии только целиком (:271).
- Обновление копии по просьбе сайта: `OfflineShellUpdater.java`, `src/lib/offline/native-agent.ts:31` `refreshNativeOfflineShell`.
- Тесты `OfflineShellTest` 11/11. В APK выпуска есть `assets/public/offline.html`.

## AC4 — ошибки в приложении и в service worker

- `WeSetupWebViewClient.java`: главная страница — обрыв сети (`onReceivedError` :77–89) или 502/503/504 (`isServerDown` :120, `onReceivedHttpError` :93–97) → копия экрана без связи, иначе `offline.html`; 4xx не перехватываются (показывается страница сайта). Тесты `WeSetupWebViewClientTest` 6/6.
- `mobile/www/offline.html`: закрывает заставку (:20), кнопка «Работать без связи» (:90) → `https://wesetup.ru/mini-offline?shell=app` (:102).
- `public/mini-sw.js`: `isServerDown` (:155), навигация 502/503/504 → экран без связи (:403–406), `/mini-offline/sync` (:163) не перенаправляется.

## AC5 — отправка очереди в фоне

- Сайт → приложение: `src/lib/offline/native-agent.ts` (`reportNativeQueue` :36, `pendingForNative` :25, `consumeNativeReport` :42), `src/components/offline/native-offline-queue-reporter.tsx`, `src/components/offline/offline-sync-agent.tsx`.
- Приложение: `OfflineDelivery.java` — `onAppHidden` ставит уникальную задачу (:54–59, `ExistingWorkPolicy.REPLACE`), сеть обязательна (:67), растущая пауза (:69); `onAppShown` снимает (:44–47). `OfflineDeliveryWorker.java`: экран открыт или очередь пуста — ничего не делает (:43–44), скрытый WebView ≤ 90 с (:22, :45), повтор при `pending > 0`, предел попыток (:62). `BackgroundSyncPage.java` — скрытый WebView, гибель рендерера не роняет приложение (:124).
- Страница `/mini-offline/sync`: `src/app/mini-offline/sync/page.tsx`, `src/components/offline/background-sync-runner.tsx`, `src/lib/offline/background-sync.ts` (`runBackgroundSync` :33; без мостика `WeSetupBackgroundSync` ничего не отправляет). `raw/web/web-evidence.json#syncPage`: статус 200, итог `{"sent":0,"pending":0,"stuck":0}`, страница невидима.
- Тост при следующем открытии: `offlineApp.toast.backgroundSent` в `ru/en/uz.json` (:36416); снимок `raw/web/background-sent-toast.png` («Пока приложение было закрыто, отправлено записей: 3»).
- Тесты: `OfflineDeliveryTest` 8/8, `OfflineQueueStateTest` 5/5, `src/lib/offline/background-sync.test.ts`, `src/lib/offline/native-agent.test.ts`.

## AC6 — проверка версии WebView

- `WebViewGate.java`: `MIN_MAJOR = 111` (:31), версия Chromium из User-Agent по `Chrome/NN`, «Продолжить» запоминает версию (:64, :92), «Обновить» — `market://` (:106), иначе страница магазина в браузере (:112–115). Тексты `values/app_shell.xml` + `values-en`, `values-uz`; планшет — `values-sw600dp/app_shell.xml`.
- Тесты `WebViewGateTest` 7/7; снимки `raw/android/webview-gate-phone.png`, `raw/android/webview-gate-tablet.png`.

## AC7 — плавный запуск и загрузка

- Заставка: `mobile/capacitor.config.ts:52–54` (`launchShowDuration: 4000`, `launchFadeOutDuration: 200`); страница закрывает её по `DOMContentLoaded` — `src/lib/device-lite.ts` (`deviceLiteBootstrapCode`, в `<head>` корневого layout `src/app/layout.tsx`), `mobile/www/offline.html:20`, заглушка 503 в `public/mini-sw.js`.
- Полоса загрузки `PageLoadBar.java` (через 150 мс, растёт, тает за 200 мс, не висит дольше 20 с): `PageLoadBarTest` 6/6, снимок `raw/android/page-load-bar-phone.png` (9 px, 60 %, цвет акцента над шапкой).
- Гибель рендерера → `MainActivity.java:160` `recreate()` через `WeSetupWebViewClient.java:113–115`; рендерер `RENDERER_PRIORITY_IMPORTANT` (`MainActivity.java:69`).

## AC8 — лёгкий режим

- Решение: `src/lib/device-lite.ts:77` `isLiteDevice` (приложение — флаг из `window.__wesetupDevice`; браузер — `deviceMemory ≤ 2` или Android с ≤ 4 ядрами), тот же расчёт в `deviceLiteBootstrapCode` до первой отрисовки. Приложение: `DeviceClass.java:40–44` (low-RAM, ОЗУ < 3,5 ГБ, ≤ 4 ядер), скрипт `window.__wesetupDevice` (:62) ставит `DevicePlugin.java` до первой страницы. `DeviceClassTest` 4/4.
- Правила: `src/app/lite-mode.css` (без `backdrop-filter`, без размытия у motion-классов, без каскадов и мерцания, без переходов), `src/components/motion/motion-model.ts` `panelEnterFrames(lite)`. Тесты `src/lib/device-lite.test.ts` 41/41, `src/app/lite-mode.test.ts` 16/16, `motion-model.test.ts` 27/27.
- Замер (`raw/web/perf-results.json#lite.flags`): `data-lite` → у панели `backdrop-filter: none`, имён переходов нет.

## AC9 — плавные переходы между страницами

- `src/app/lite-mode.css`: `@view-transition { navigation: auto }` только при `prefers-reduced-motion: no-preference`; имена `wesetup-topbar` / `wesetup-nav` / `wesetup-dock` только без `data-lite` и «Без анимации»; корень — растворение + подъём на 8 px за 200 мс, `mix-blend-mode: plus-lighter` против провала яркости. QR-страницы без React — тот же CSS в `src/lib/qr-motion-css.ts` (`QR_PAGE_TRANSITION_CSS`), проверено тестом на равенство с `lite-mode.css`.
- Чтобы панель планшета попала в снимок перехода: `<link rel="expect" href="#kiosk-dock" blocking="render">` (`src/components/kiosk/kiosk-dock.tsx` `KioskDockExpect`, `src/app/mini/kiosk/kiosk-frame.tsx`, `src/lib/journal-fill-html.ts` `withKioskDock`) и раскрытие отложенных блоков React на `pagereveal` (`REACT_REVEAL_GLOBALS` в `device-lite.ts`; тест сверяет имена `$RB`/`$RV` с react-dom, который поставляет Next).
- Без двойного проявления: `src/app/mini/kiosk/template.tsx` (первый экран после загрузки проявляет только переход), `offline-app.tsx` (`viewChanged`).
- Замер Chromium 158, 1280×800, User-Agent приложения, CPU ×6 (`raw/web/perf.js`, `raw/web/perf-results.json`; dev-сервер, поэтому JS тяжелее боевого):

| | полный режим | `data-lite` |
|--|--|--|
| Переход планшет → «Пришла проверка» | переход 200 мс, шапка и панель — старый+новый слой | перехода нет |
| Планшет → QR-страница журнала | переход, панель `[old, new]`, FCP 388 мс, LoAF 2 (макс. 82 мс) | без перехода, FCP 296 мс, LoAF 1 (макс. 54 мс) |
| QR-страница → планшет | переход, панель `[old, new]`, FCP 448 мс | без перехода, FCP 452 мс |
| Прокрутка (129 / 127 кадров) | p50 16,7 / p95 16,8 / макс. 16,8 мс, LoAF 0 | p50 16,7 / p95 16,7 / макс. 16,8 мс, LoAF 0 |
| Переход внутри SPA | p95 16,8 мс, макс. 233 мс, LoAF 2 | p95 33,3 мс, макс. 233 мс, LoAF 3 |

- Кадры посреди перехода (переход замедлен до 3 с): `raw/web/vt-to-qr-0400/1500/2600.png`, `raw/web/vt-home-0400/1500/2600.png` — плавное растворение, панель стоит на месте.

## AC10 — версия и выпуск

- `mobile/package.json` 1.3.0, `mobile/site-apk.json` `"build": 7`, «Что нового в версии 1.3.0» в `docs/mobile/store-listing.md` и `docs/mobile/listing-values.json`; `npm --prefix mobile run test:release` 14/14 (`raw/mobile-test-release.log`).
- APK выпуска (локальный пробный выпуск с одноразовым ключом, как в «Проверке приложений»; ключ удалён): `raw/android/apk-release.txt` — `versionCode='7' versionName='1.3.0'`, `native-code: 'arm64-v8a' 'armeabi-v7a' 'x86_64'`, все `lib/*.so` — `Defl:N`, размер 18 786 175 байт (≈ 17,9 МиБ ≤ 20 МБ), `apksigner verify` OK.

## AC11 — проверки

- `./gradlew :app:testDebugUnitTest assembleDebug` — успешно, 77 тестов, 0 ошибок (DeviceClass 4, KioskHelperFrame 8, OfflineDelivery 8, OfflineQueueState 5, OfflineShell 11, PageLoadBar 6, QrScanSession 7, QrScannerOverlay 14, WeSetupWebViewClient 6, WebViewGate 7, Example 1). Снимки «Помощника СЕТАП»: `raw/android/kiosk-helper-phone.png`, `raw/android/kiosk-helper-tablet-10.png`.
- `npm run typecheck` — 0 (`raw/typecheck.log`); `npx eslint` 38 изменённых файлов `src/` и `public/` — 0 (`raw/eslint.log`).
- `npm run test:gate` — сам перешёл на полный прогон (34 файла кода > 25): pass 9764, fail 0 (`raw/test-gate-full.log`).
- `npm run i18n:types` — сгенерированные файлы не меняются; `npm run i18n:check` 109/109 (`raw/i18n-checks.log`).
- Снимки: родной сканер, экран WebView, полоса загрузки (`raw/android/`), запасной сканер сайта, тост фоновой отправки, `/mini-offline/sync` (`raw/web/`).

## AC12 — в прод

PENDING: PR → «Проверка приложений» (Android и iOS) → squash в `master` → деплой (`/api/build-info`) → «APK на сайт» 1.3.0 сборка 7.

## Проверка на планшете владельцем (5 минут)

Здесь нет устройства и эмулятора Android (нет KVM), поэтому родные экраны проверены Robolectric-снимками и сборкой. После выкатки:

1. Поставить APK с https://wesetup.ru/download/android (1.3.0, сборка 7) поверх текущего — данные и привязка сохраняются.
2. Запуск: заставка уходит, как только страница готова; на медленной сети сверху тонкая синяя полоса.
3. «Сканировать QR»: открывается камера во весь экран с уголками и бегущей линией. Наклейка WeSetup → зелёная галочка и переход. Чужой QR (упаковка) → красная плашка, сканер остаётся открытым. «Назад» закрывает сканер. Если есть вспышка — кнопка фонарика.
4. Поле журнала со значком сканирования → читается штрихкод товара.
5. Главная → «Пришла проверка» → назад: страница плавно сменяется, шапка и нижняя панель стоят на месте.
6. Без связи: режим полёта → закрыть и открыть приложение → экран работы без связи → сделать запись → закрыть приложение (смахнуть) → выключить режим полёта → 1–2 минуты → открыть: тост «Пока приложение было закрыто, отправлено записей: N».
7. Если на планшете Android System WebView старше 111 — при запуске экран «Обновите Android System WebView» с «Обновить» и «Продолжить».
8. На слабом планшете (2–3 ГБ ОЗУ) нижнее меню без размытия и без анимации переходов — это облегчённый режим, так и задумано.
