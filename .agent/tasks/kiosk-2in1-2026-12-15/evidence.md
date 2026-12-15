# Evidence: общий планшет 2-в-1 — «Помощник СЕТАП», новый главный экран, док, работа без интернета (15.12.2026)

Ветка `claude/zen-shannon-0thvjr` от master `e0ef5551`, PR #566, в ветку влит master `23a05bf0`. Проверка — на текущем коде:

- веб: `next dev` на локальном стенде (PostgreSQL 16, база `wesetup_dev`, демо-организация «Демо-кухня WESETUP» из `prisma/seed-demo-screenshots.ts`, два объекта «Кафе на Ленина» и «Кафе на Мира», сотрудники разнесены по объектам). Браузер — Playwright (Chromium): планшет 1280×800 и 800×1280, телефон 412×915; тема мини-приложения — как выпало по часам (светлая и тёмная);
- Android: `mobile/android` (Gradle, Robolectric 4.17, NATIVE-графика для снимков экранов помощника), пробная подпись выпуска одноразовым ключом (ключ удалён, в git ничего не попало);
- свежая независимая проверка по AC (отдельный агент, только чтение) — её находки и исправления ниже.

Итог: **AC1–AC13 — PASS** (AC12: публикация APK на сайте — после слияния в master, раздел «После слияния»; номер сборки поднят ещё раз, 4 → 5, — `problems.md`, P1).

| AC | Статус | Доказательство |
| --- | --- | --- |
| AC1 Шапка | PASS | `mini-shell.tsx`, ветка планшета: `KioskBrand` (ссылка `/mini/kiosk`), `KioskStatus`, шестерёнка; `NetworkBadge` и «На связи» убраны. Браузер `raw/web/results.json`: ссылка знака — `/mini/kiosk`, надписи «На связи» нет. Снимки `20-kiosk-home`, `24-kiosk-home-portrait`. На экране уже 480px (телефон) — только плитка-знак, как в шапке самого кабинета (`layout/header.tsx`: начертание `hidden sm:inline-flex`), иначе «Готова к работе» обрезалась бы: `25-kiosk-home-phone`, `raw/web/results4.json` (ничего не обрезано на 1280, 800 и 412px) |
| AC2 «Готова к работе» | PASS | `kioskSyncStatus` (`src/lib/kiosk-status.ts`, тест `kiosk-status.test.ts`). Со связью: «Готова к работе / ↻ Обновлено сегодня в 17:11» (`results4.json`); ↻ — `refreshOfflineData(force)` + `flushOfflineQueue` (`use-kiosk-sync.ts`). Без связи: «Готова к работе без интернета», зелёная галочка, «☁ Ждёт интернет, чтобы обновить данные» (мигает; при записях — «Ждёт интернет: N записей к отправке») — `raw/web/results3.json`, `41-offline-kiosk`. Тексты ru/en/uz |
| AC3 Главная без блоков синхронизации | PASS | `results.json`: на `/mini/kiosk` нет `kiosk-sync` и счётчиков. Карточка «Что есть на планшете для работы без интернета» (журналы, оборудование, сотрудники, объекты, «Обновить») — в «Настройках планшета»: `22-kiosk-settings` |
| AC4 Порядок плиток | PASS | DOM: helper → inspection → scan (`results.json`, `results3.json`). «Помощник СЕТАП» — во всю ширину, тёмная `#0b1024`; «Пришла проверка» — светлая с «Инструкцией»; «Сканировать QR» — `#5566f6` с «Инструкцией»: `20-kiosk-home`, `41-offline-kiosk` |
| AC5 «Помощник СЕТАП» | PASS | `kiosk-helper.tsx` → `openSetupHelper()` (`native-bridge.ts`) → плагин `SetupHelper.open` (`SetupHelperPlugin.java`) → `ru.wesetup.helper.MainActivity`. Без плагина — лист с объяснением и `/download/android`: `21-kiosk-helper-sheet`. Robolectric `KioskHelperFrameTest` 5/5 (`raw/android/app-unit-tests.log`): экран помощника получает шапку и панель планшета, кнопки панели и знак возвращают в WebView, загружаются только адреса планшета. Нажатие на живом устройстве не проверено — в окружении нет эмулятора (нет KVM) |
| AC6 Плавающая панель | PASS | `kiosk-dock.tsx`: на `/mini/kiosk*` (`KioskFrame`), на экране без связи, на `/equipment-fill`, `/room-fill`, `/task-fill`, `/q` (`KioskDockGate`, только с кукой планшета), на `/journal-fill` (`withKioskDock`, тест `journal-fill-html.test.ts`), в нативных экранах помощника (`KioskHelperFrame`, снимки `raw/android/helper-*.png`). `results.json`: на странице журнала у планшета ссылки панели `/mini/kiosk`, `/mini/kiosk/inspection`, `/mini/kiosk?scan=1`; у обычного телефона панели нет. Панель лежит под всплывающими окнами страниц (`z-30`): `results5.json` — `dockZ: 30`, сканер закрывает панель |
| AC7 Без интернета тот же экран | PASS | `results3.json`: `data-kiosk="true"`, знак, три плитки, панель «Домой / Проверка / Сканировать QR», выбора объекта нет; «Проверка» без связи — объяснение (`42-offline-inspection`), «Домой» — назад на главный; связь вернулась — сам перешёл на `/mini/kiosk`. Шапка объектов — как со связью: `43-one-object-offline`, `44-two-objects-offline`, `results5.json` |
| AC8 Объект без связи | PASS | `/api/offline/pack` по куке планшета → `kioskOfflinePack` → `restrictOfflinePackToPoints` (тест `kiosk-pack.test.ts`, 5/5). Сводка в настройках: планшет «Кафе на Мира» — 3 сотрудника, 1 объект; планшет всей организации — 6 сотрудников, 2 объекта (`raw/web/results6.json`). Экран без связи — только объект планшета (`results3.json`: «Кафе на Мира», выбора нет) |
| AC9 Выбор объекта в настройках | PASS | Планшет всей организации, журналы разделены по объектам: «Все объекты организации», «Кафе на Ленина», «Кафе на Мира» — без офиса (`results6.json`, `22-kiosk-settings`); выбор действует на главную («Кафе на Мира», `results2.json`) и на экран без связи (`results3.json`). Журналы не разделены — выбора нет, текст «Журналы не разделены по объектам — планшет работает со всей организацией.» (`results2.json`). Планшет одного объекта — объект зафиксирован (`26-kiosk-settings-one-object`). `kioskWorkingPoint` — тесты |
| AC10 Привязка на сайте | PASS | «Настройки → Общий планшет»: «Вся организация» или объекты (`10-settings-binding`); `/api/kiosk/enroll` с `buildingIds: []` и с объектами — 200 (`results.json`, `results5.json`); в списке — «Вся организация» / «Объекты: …» (`11-settings-devices`). `kioskEnrollBuildingIds`, `kioskBindingNames` — тест `kiosk-points.test.ts` |
| AC11 Android-сборка | PASS | `raw/android/debug-apk-build.log` — BUILD SUCCESSFUL. `raw/android/merged-manifest.txt`: пять экранов помощника (`exported=false`), один LAUNCHER, Bluetooth (`neverForLocation`), старые BT/геолокация до API 30, `bluetooth`/`bluetooth_le`/`location` не обязательны, нет `REQUEST_INSTALL_PACKAGES`. Тесты приложения `:app:testDebugUnitTest` (`app-unit-tests.log`). Отдельный «Сетап помощник»: `:core:test` 72/72, `testSiteDebugUnitTest` 48/48, `testPlayDebugUnitTest` 48 + 2 пропущены (`setup-helper-tests.log`). Пробный выпуск `bundleRelease assembleRelease -PversionCode=4` — успешно, `apksigner verify` — OK, `versionName='1.2.0'` (`release-dry-run.log`) |
| AC12 APK на сайте | PASS (публикация — после слияния) | `mobile/site-apk.json` build 3 → 4, после слияния — 4 → 5 (номер 4 уже был у 1.1.0, `problems.md` P1); `mobile/package.json` 1.1.0 → 1.2.0; «Что нового в 1.2.0» в `docs/mobile/store-listing.md` + `listing-values.json`; `mobile-check.yml` запускается и при изменениях `mobile/setup-helper/**`, гоняет `:app:testDebugUnitTest assembleDebug` и выкладывает снимки экранов помощника. `npm run test:release` (mobile) — 14/14 (`raw/mobile-test-release.log`) |
| AC13 Переводы и проверки | PASS | Тексты ru/en/uz, `npm run i18n:types`. `npm run typecheck` — exit 0 (`raw/typecheck.log`). Связанные тесты `scripts/test-changed.mjs` — 93 файла, 500/500 (`raw/test-changed-related.log`; план сам поднимается до полного набора — 93 > 80 связанных файлов, полный набор идёт в pre-commit). Правила дизайна, планшет, работа без связи, маршруты — 30 файлов, 177/177 (`raw/design-kiosk-offline-tests.log`). i18n — `raw/i18n-tests.log`. eslint 51 изменённого файла — чисто (`raw/eslint.log`) |

## Что нашла проверка и что исправлено до слияния

Своя проверка в браузере:

- **«Обновлено сегодня в 1…»** — строка состояния обрезалась: отрицательные поля кнопки ↻ при `max-w-full`. Кнопке дан предел на эти поля шире колонки; на телефоне строки переносятся (до двух), начертание «сетап» уже 480px скрыто (`kiosk-status.tsx`, `kiosk-brand.tsx`).
- **Выбор объекта показывал офис** и предлагался организациям без разделения журналов по объектам (сводка «1 объект»). `/api/kiosk/roster` → `kioskOrgPoints`: объекты для выбора — только при `buildingTargets` (как в пакете без связи), без офиса; без разделения — текст `pointNone`.

Свежая независимая проверка (агент, только чтение) — все AC PASS, дефекты:

1. Панель закрывала листы подтверждения задачи (`z-40`) и окно подсказки (`z-50`) — **исправлено**: панель `z-30`, под всплывающими окнами.
2. Сканер без связи лежал под панелью — **исправлено** тем же (`results5.json`: сканер закрывает панель).
3. Без связи планшет нескольких объектов показывал «Все объекты организации», а планшет одного объекта в организации без разделения журналов — тоже (точек в пакете нет) — **исправлено**: названия объектов планшета в метке пакета `kiosk.pointNames` (сервер, как `/api/kiosk/roster`); шапка без связи — как со связью (`43-…`, `44-…`). Тест `kiosk-pack.test.ts`.
4. «Не удалось обновить» не уходило само — **исправлено**: ошибка привязана к данным, при которых случилась (`savedAt`), обновились фоном — ошибки нет.
5. Без связи «Сканировать QR» со страницы наклейки (`/mini-offline#u=/mini/kiosk?scan=1`) открывал главный экран без сканера — **исправлено**: сразу сканер (`results5.json`, `44-two-objects-scan-entry`).
6. Возврат на экран со связью уводил из-под открытого листа «Помощник СЕТАП» — **исправлено**: ждёт, пока лист закрыт.
7. Вход по ПИН на планшете под тем, кто его привязал, подменял пакет планшета пакетом человека (все объекты, без метки) — **исправлено**: `/api/offline/pack` при сессии планшета (`kioskDeviceId`) отдаёт пакет устройства.
8. Панель на страницах наклеек смотрит только на наличие куки: отвязанный на сайте планшет видит панель, пока кука жива; кнопки ведут на «Планшет не привязан». Косметика, данных не открывает — **не меняли**.
9. Контур-тень (`shadow-[0_0_0_1px…]`) у «Назад» и карточки очереди без связи — **исправлено**: белая поверхность без контура.
10. «Объекты: » без названий, если все объекты планшета удалены, — редкий случай, **не меняли** (запись в планшете сохраняет привязку; перепривязать — отвязать и добавить заново).
11. `mobile/android/.kotlin/` не в `.gitignore` — **добавлено**.

После исправлений: typecheck — exit 0, eslint — чисто, связанные тесты 500/500, правила дизайна и тесты планшета/без связи 177/177, браузер — `results5.json`, `results6.json`.

Полный набор в pre-commit (`raw/pre-commit-full-suite-1.log`: 9362 прошли, 1 новый провал) нашёл `body:has([data-kiosk-dock])` в `globals.css` — правило `shell-flags.test.ts`: `:has()` на корне документа пересчитывает стили всей страницы. **Исправлено**: флаг оболочки `data-s-kiosk-dock` (`lib/shell-flags.ts`, скрипт в `<head>`), CSS — `html[data-s-kiosk-dock]`. Проверка настоящим скриптом в браузере (`raw/web/flag-check.json`): без панели отступ липкой полосы 8px, панель появилась (после загрузки или сразу в HTML) — флаг есть, 120px, панель убрана — флага нет.

## Итоговые проверки (после слияния master в ветку)

- Полный набор в pre-commit коммита задачи — 9363/9363 (`raw/pre-commit-full-suite-2.log`).
- В ветку влит master `23a05bf0` (#563–#565: iiko, явки, ИИ-ассистенты, резервные копии) — без конфликтов, `npm run i18n:types` без изменений, `npx prisma generate`. `npm run typecheck` — exit 0 (`raw/typecheck-merged.log`), `npm run test:gate` (полный набор) — 9384/9384 (`raw/test-gate-merged.log`).
- CI PR #566 на `c8923e26` — все 8 проверок зелёные: «Проверка приложений» (Android: `test:release`, `:app:testDebugUnitTest assembleDebug`, пробный выпуск с одноразовым ключом; iOS: сборка для симулятора), «Сетап помощник — проверка» («Тесты и APK»), «Staff access verification» (1–4/4 и types). Артефакты: `wesetup-debug-apk-46`, `wesetup-helper-screens-46` (снимки экранов помощника из CI).

## Изменения при выкладке

- Схема БД не меняется (миграций нет).
- Формат пакета данных без связи: `OFFLINE_PACK_VERSION` 2 → 3 (метка `kiosk`, у планшета с объектами — `pointNames`); устройства перекачают данные сами при первой связи.
- Новые/изменённые API: `/api/kiosk/roster` (+`orgPoints`), `/api/offline/pack` (пакет планшета, в том числе при входе по ПИН).
- APK: версия 1.2.0, сборка для сайта 5 (сначала вышла как 4 — см. «После слияния») — workflow «APK на сайт» публикует `https://wesetup.ru/download/android`.

## После слияния

- PR #566 слит в master (`5ffdf636`). «APK на сайт» (запуск 49610348450) — успешно: выпуск `wesetup-app-latest` — «WeSetup для Android 1.2.0 (сборка 4)», подписанный, `wesetup.apk` 8 000 170 байт, SHA-256 `8c1dc37a…389399f`, цель — `5ffdf636` (`raw/apk-build-number-check.txt`).
- Найдено (`problems.md`, P1): versionCode 4 уже был у 1.1.0 — магазинный выпуск 02.12 (`wesetup-android-4`) и файл по ссылке, заменённый вручную в 06:31. Исправление: `mobile/site-apk.json` build 4 → 5; после его слияния «APK на сайт» публикует 1.2.0 (сборка 5). Проверка: название выпуска «… 1.2.0 (сборка 5)» и `versionCode='5' versionName='1.2.0'` в шаге «Подписанный APK».
- Перед коммитом исправления: `npm run typecheck`, `npm run test:changed`, `node --import tsx --test src/lib/app-links.test.ts`, `npm run test:release` (mobile) — `raw/build5-checks.log`.

## Вне рамок и известные ограничения

- iOS-печать этикеток — нет (кнопка объясняет).
- Нажатие «Помощник СЕТАП» и печать на живом Android-планшете с Bluetooth-принтером не проверены — в окружении нет эмулятора; проверено Robolectric-тестами, манифестом APK и пробным выпуском.
- Пункты 8 и 10 проверки — не меняли (см. выше).
