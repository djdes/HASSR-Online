# Evidence — фирменный стиль: для всех объектов и свой у отдельных объектов

Спецификация: `spec.md` (AC1–AC7). Живая проверка в браузере: `raw/live-check.md`, скриншоты
`raw/screens/*.png` (в git не попадают по `.gitignore`).

## AC1. Модель и наложение — PASS

- Схема: `prisma/schema.prisma` — у `Building` 9 nullable-колонок (`logoUrl`, `qrIconUrl`,
  `brandColor`, `brandColor2`, `brandColor3`, `website`, `qrBrandFrame`, `qrCenterLogo`,
  `brandCabinet`) и связь `brandFiles`; новая модель `BuildingBrandFile` (`@@id([buildingId, kind])`,
  FK с `onDelete: Cascade`). Только добавления: `apply-safe-schema.cjs --dry-run` на базе со схемой
  `master` даёт 3 оператора — `ALTER TABLE "Building" ADD COLUMN` ×9, `CREATE TABLE
  "BuildingBrandFile"`, FK (`raw/safe-schema-dry-run.txt`).
- Чистый модуль `src/lib/point-brand.ts`: `readPointBrand`, `pointBrandParts`, `hasOwnPointBrand`,
  `mergePointBrand` (таблица правил спецификации), `withPointBrand` (офис и «без объекта» —
  организация), `inheritedPointBrand`, `parsePointBrandPatch`, `pointBrandCopyFields`.
- Адреса файлов и разбор: `src/lib/org-logo-file.ts` — `pointLogoUrl`, `pointQrIconUrl`,
  `parseBrandAssetUrl` (организация/объект × логотип/значок), `isUploadedLogoPath`.
- Тесты: `src/lib/point-brand.test.ts` — каждое правило таблицы (логотип, значок при своём
  логотипе, основной/доп./фон при своём основном, сайт и флаги), части стиля, разбор PATCH,
  адреса и разбор адресов, `withPointBrand` (офис), `isOwnUploadedLogo` с логотипом объекта.

## AC2. API объекта — PASS

- `src/app/api/settings/buildings/[id]/brand/route.ts`: PATCH (поля; `null`/`""` — как у всех;
  ошибки 400 с текстами формы организации), DELETE (поля и файлы). `admin.full` иначе 403; объект
  ищется только в своей организации (иначе 404); офис — 400; журнал действий
  `building.brand.update|reset`.
- `src/app/api/settings/buildings/[id]/brand/[kind]/route.ts`: `logo|icon` (иначе 404), POST
  multipart — нет файла 400, больше 500 КБ 413, `prepareOrgLogo` 415 (живая проверка: PNG
  480×160 → 415); DELETE; журнал `building.brand.logo|icon.upload|remove`.
- Раздача: `src/app/api/org-assets/[organizationId]/point-logo|point-icon/[buildingId]/route.ts` —
  те же заголовки, что у логотипа организации; чужая организация и объект без файла — 404
  (живая проверка).
- Тесты обработчиков: `[id]/brand/route.test.ts` (5: права, чужой объект, офис, проверка полей,
  сброс), `[id]/brand/[kind]/route.test.ts` (4).

## AC3. Применить к другим и сбросить — PASS

- `src/app/api/settings/organization/brand-objects/route.ts`: zod `copy {from, to[1..500]}` |
  `reset {ids[1..500]}`; `copyPointBrand` / `resetPointBrands` (`src/lib/point-brand.server.ts`)
  работают только с объектами этой организации и не офисом; копия файлов — новые строки
  `BuildingBrandFile` у каждого объекта с его собственным адресом.
- Тесты: `brand-objects/route.test.ts` (4). Живая проверка: копия «Кафе на Ленина» → «Кафе на
  Мира» дала у Мира `point-logo/demo-pt-mira?v=1`; сброс снял поля и удалил файлы объекта.

## AC4. Кабинет — PASS

- `src/app/(dashboard)/layout.tsx`: `loadPointBrand(activeOrgId, viewedPointId(...))` +
  `mergePointBrand` → `brandedOrg` (логотип слева сверху, `--brand-color`, «Кабинет в цветах
  компании»); Mini App — `miniLogoUrl` по объекту из шапки.
- Живая проверка (`raw/live-check.md`, скриншоты 06/07/08/11): Ленина — свой логотип и
  оранжевый кабинет; Пекарня — свой логотип и фиолетовый; Мира (своего нет) и «Вся организация» —
  логотип и зелёный цвет организации; лист меню на телефоне при «Пекарне» — её логотип.

## AC5. Печать, QR, документы — PASS

- `loadPrintBrand(org, { buildingId })` (`print-brand.server.ts`) — QR-коды и плакаты объекта
  (`qr-posters-view.ts`, объект печати), плакаты ППК (`production-control/documents/posters`,
  обе страницы), картинка QR (`api/qr-fill/[kind]/[id]`: объект документа/строки, иначе из шапки),
  бейдж (`badge-sign`), лист проверяющего (`inspector-sheet/[id]`).
- Центр QR и PDF: `brand-qr-center.server.ts`, `pdf-logo.server.ts` читают файл через
  `readBrandAssetFile` — только файлы организации или её объектов; `isOwnUploadedLogo`
  (`pdf-logo.ts`) принимает логотип объекта той же организации, чужие и внешние — нет.
- Страницы по QR: `room-fill/[roomId]`, `equipment-fill/[equipmentId]` — `withPointBrand` по
  зданию помещения/цеха (тест `qr-header-brand.test.ts`).
- Документы: PDF журнала (`document-pdf.ts`, объект документа), `loadDocumentOrgBlock`
  (`document-org-block*.ts`, объект → `block.brand`), портал проверяющего
  (`inspector-access.ts`), политика по ссылке (`policy/[token]`), памятка журналов
  (`journals-memo`).
- Живая проверка: QR-коды «Кафе на Ленина» — оранжевая рамка и его значок в центре (скриншот 10).

## AC6. Экран — PASS

- `settings/organization/branding/page.tsx`: «Для каких объектов» (чипы, `?object=all|<id>`,
  у своего стиля — точка цвета и «свой стиль»); без параметра — объект из шапки со своим стилем,
  иначе «Все объекты» (решение: первый загруженный логотип не ложится случайно на один объект;
  чип объекта — одно нажатие).
- `organization-branding-form.tsx`: у объекта — «Пустое поле — как у всех объектов…», «Как у
  всех объектов: #…», «Как у всех», общий логотип/значок бледно с подписью, сводка «Своё у
  объекта: …», «Применить к другим объектам» (галочки, «Выбрать все»), «Сделать как у всех»; у
  «Все объекты» — «Свой стиль у объектов: …» и «Сделать у всех как здесь»; предпросмотр —
  итоговый стиль.
- Страница объекта (`settings/buildings/[id]` → `PointHeadBlock` в
  `components/settings/point-page-client.tsx`): строка «Фирменный стиль объекта» в блоке 1
  «Название и адрес», под «Значком объекта» — сводка («Как у всех объектов» / «Своё у объекта:
  …»), свой логотип объекта и «Настроить» → `?object=<id>` (одно нажатие). Только тем, кто правит
  стиль (`admin.full`, не партнёр «только просмотр»).
  - Отклонение от буквы спецификации: там «блок … и кнопка «Настроить стиль объекта»». Отдельный
    блок 7 нарушил правило владельца от 2026-12-09 «блоков не 7, а 6» (тест
    `src/lib/unified-edit-dialogs.test.ts` «блоков шесть» упал в полном прогоне перед коммитом).
    Тест не трогали; содержание критерия (сводка + переход к стилю объекта) осталось, форма —
    строка в блоке 1, кнопка «Настроить» (как «Сменить» у значка рядом, короче на телефоне).
- Скриншоты: 01 (все объекты), 02 (объект без своего), 03 (объект со своим), 04 (окно
  «Применить»), 09 (после копии), 12 (окно сброса), 13–15 (тёмная тема), 16–19 (строка стиля
  на странице объекта: свой стиль, как у всех, телефон, тёмная тема). 05 — первая версия
  (блок 7), заменена.

## AC7. Качество и выпуск — В РАБОТЕ (ждёт проверок после слияния с master и CI)

- Тексты: все новые ключи в `ru/en/uz` (`brandingPage.objects.*`, `guide.objectsTitle/objectsBody`),
  `npm run i18n:types`; после слияния с `master` повторная генерация — без изменений.
- Дизайн: один акцент, без рамок-коробок — строка стиля на странице объекта на заливке
  `--app-veil`, как «Значок объекта»; тесты `one-accent`, `borderless` в полном прогоне зелёные.
- `npm run typecheck` до слияния: 0 ошибок (`raw/typecheck.txt`). ESLint по изменённым файлам: 0
  ошибок (`raw/eslint.txt`; 7 старых предупреждений в нетронутых строках `document-pdf.ts`).
- Полный прогон в pre-commit (130 связанных тестов > порога 80): 9232 pass, 0 fail
  (`raw/precommit-full-suite.txt`).
- Слияние `origin/master` (57119227e) — без конфликтов; на странице объекта у `master` теперь свой
  блок 7 «Дни, когда объект не работал» (тест «седьмой блок … нет восьмого»), строка стиля в блоке
  1 с ним совместима. Безопасная схема на базе со схемой нового `master` — те же 3 аддитивных
  оператора (`raw/safe-schema-dry-run-after-merge.txt`).
- PR #540 в `master`, описание деплоя (9 nullable-колонок `Building`, таблица
  `BuildingBrandFile`).
- Ждут: `npm run typecheck` и `npm run test:gate` после слияния, CI PR.
