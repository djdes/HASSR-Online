# Evidence: ссылки на приложение в подвале лендинга — RuStore и APK (15.12.2026)

Ветка от master `f8990ef0`. Проверка на текущем коде: `next dev` на локальном стенде (PostgreSQL 16, `wesetup_dev`), браузер — Playwright (Chromium): ПК 1280×900 и телефон 412×915, светлая и тёмная тема сайта (`wesetup-theme-mode`).

Снимки `raw/web/*.png` в git не кладутся (`.gitignore`: `.agent/**/*.png`), в репозитории — их результаты (`*.json`, `*.txt`) и скрипты съёмки.

Итог: **AC1–AC6 — PASS.**

| AC | Статус | Доказательство |
| --- | --- | --- |
| AC1 RuStore | PASS | `ANDROID_RUSTORE_URL` в `src/lib/app-links.ts` (из `APP_BUNDLE_ID`), тест `app-links.test.ts` («RuStore — основное приложение»). В DOM лендинга — `https://www.rustore.ru/catalog/app/ru.wesetup.app`, `target="_blank"`, `rel="noopener noreferrer"`, `aria-label` «WeSetup в RuStore» — на ПК и телефоне, в обеих темах, ru/en/uz (`raw/web/after-results.json`). Страница RuStore открывается: «WeSetup: журналы ХАССП» (ответ 200). «Настройки → Общий планшет» берёт ту же константу |
| AC2 APK | PASS | `ANDROID_APK_PAGE = "/download/android"`; в DOM — без префикса языка и в en/uz (`after-results.json`). Локально `/download/android` → 302 на `…/releases/download/wesetup-app-latest/wesetup.apk`; на проде так же, в выпуске — 1.2.0 (сборка 5) |
| AC3 Тексты | PASS | ru/en/uz: описание «Сканируйте QR-наклейки и ведите журналы с телефона. Android — в RuStore или файлом APK, iPhone и Google Play — скоро.», `rustoreLabel`, `apk`; `comingSoon` убран; `npm run i18n:types`. Тест `public-ui-localization.test.ts` проверяет ссылки и отсутствие кириллицы в en/uz. Дополнительные языки (`translated/`): de, fr, tg, hy — перевод нового описания и подписей; ky — описание убрано (раздел `publicUi` у ky — русские копии), показывается актуальный ru. `scripts/i18n-seed-locales.ts --check` — exit 0; рендер блока на этих языках — `raw/extra-locales-check.txt` |
| AC4 Где не показывается | PASS | `raw/web/inapp-check.txt`: с User-Agent приложения (`WeSetupApp/1.2.0 (android)`) блока нет ни на `/`, ни на `/about` (подвал на месте); из браузера — есть. Кнопок-пустышек «App Store / Google Play · скоро» больше нет |
| AC5 Вид | PASS | Снимки «до/после»: `raw/web/before-*.png`, `after-desktop-{light,dark}-ru`, `after-phone-{light,dark}-ru`, `after-desktop-light-{en,uz}` — две кнопки в строку, ничего не вылезает (`overflow: false`). Наведение в тёмной теме — светлый текст на полупрозрачном индиго (`hover-results.json`, `hover-dark-RuStore.png`). В кабинете (настройки уведомлений) — мягкая заливка `--app-veil` без рамки, как у соседней карточки SMS (`settings-card-{light,dark}.png`, `settings-card-results.json`) |
| AC6 Проверки | PASS | `raw/checks.log`: `npm run typecheck` — exit 0 (первый прогон убит по памяти рядом с dev-сервером, повтор после его остановки); `npm run test:changed` — 74 файла, 333/333; `i18n-seed-locales --check` — exit 0; eslint изменённых файлов — одна ошибка `react/no-children-prop` в `public-ui-localization.test.ts`, она есть и в master (строка 14, тот же вывод в `checks.log`), задача её не трогает; CI eslint не запускает |

После слияния master `7a6879a5` (#567) в ветку — без конфликтов: `i18n:types` без изменений, `prisma generate`, typecheck — exit 0, `i18n-seed-locales --check` — exit 0, `npm run test:gate` — 74 файла, 333/333 (`raw/checks.log`).

## Что нашла проверка по ходу

- Первый прогон `test:changed` упал на `extra-locales.test.ts` («translated/ sources are normalized»): из ru удалён `comingSoon`, а каталоги дополнительных языков его держали. Исправлено штатно (`npm run i18n:locales`), заодно обновлены устаревшие описания этих языков.
- Карточка в настройках уведомлений на демо-стенде закрыта окном «Мы обновили условия» — для снимка условия приняты у локального демо-пользователя (`wesetup_dev`); к задаче не относится.

## Изменения при выкладке

- Схема БД и API не меняются. Подвал всех публичных страниц: блок «Мобильное приложение» — ссылки «RuStore» и «Скачать APK» вместо «скоро».

## Вне рамок

- JSON-LD лендинга (`operatingSystem: "Web"`) — SEO-правка по `docs/seo/`, отдельно.
