# Evidence: печать QR-плакатов в стиле каждого объекта

Спецификация — `spec.md` (AC1–AC7). Основа — master `e2159752f`, ветка `claude/stoic-mccarthy-rfnew4`.
Живая проверка — `raw/live-check.md` (данные `raw/live-check.json`, вывод `raw/live-check-run.txt`, скриншоты
`raw/screens/*.png` локально, в git не попадают).

## Что сделано

- `src/lib/qr-poster-style.server.ts` (новый) — `loadQrPosterStyles(org, { pointId, mono })`: организация и все
  здания одним `Promise.all` (два запроса на страницу), объекты со своим стилем (`hasOwnPointBrand`, офис — нет).
  `of(buildingId)` — стиль карточки: объект кода со своим стилем → его итоговый стиль (`withPointBrand`), иначе
  (`null`, объект без своего стиля, офис) — стиль объекта экрана, то есть организации в «Вся организация». Стиль —
  `{ key, brand: PrintBrand, qr: BrandQrOptions }`, кэш по ключу: центр QR (`brandQrOptionsFor`) — один раз на стиль.
  `page` — стиль экрана (как прежний `loadPrintBrand(org, { buildingId: pointId })`).
- `src/lib/qr-fill-poster.ts` — `QrStyle = BrandQrOptions | (buildingId) => Promise<BrandQrOptions>`; каждый
  плакат знает объект своего кода (`QrPoster.buildingId`, `qr-fill-types.ts`): оборудование — объект цеха
  (`area.buildingId`), помещение — здание (`loadQrPosters` передаёт `building.id`), документ — объект документа
  (`documentBuildingId`, и в `buildJournalPosterById` для старых ссылок), основной QR — его точка. SVG кода
  собирается стилем этого объекта. С фиксированным `BrandQrOptions` (отдельный QR, `/api/qr-fill`) — как раньше.
- `src/lib/qr-posters-view.ts` — вместо одного `loadPrintBrand` + `brandQrOptionsFor` — `loadQrPosterStyles`;
  `ctx.qr` — функция по объекту кода; документам передаётся `documentBuildingId`. В конце каждой карточке —
  `brandKey` (ключ стиля: id объекта или `""`), в `QrPostersView` — `brands` (стили по ключу) и прежний `brand`
  (стиль экрана; «Ч/б», корень печати).
- `qr-print-sheets.tsx` — `QrPrintTree` (корень печати с листами; `QrPrintSheets` кладёт его порталом в `<body>`).
  У каждой карточки (`.qrp-a4`, `.qrp-a5`, `.qrp-sticker`, `.qrp-plate`) — `data-qr-print-card` и свои
  переменные `--pb-*` (`printBrandCssVars`), шапка — из её стиля (`brands.get(key) ?? brand`). CSS не менялся:
  все цвета печати и так берутся из `--pb-*`, переменные карточки перекрывают переменные корня.
- `qr-posters-client.tsx` — карта `brands` по ключу карточки из `view.brands[item.brandKey]`.
- Новых текстов в интерфейсе нет.

## Критерии

| AC | Статус | Доказательство |
| --- | --- | --- |
| AC1 | PASS | Тесты: `qr-posters-view.test.ts` «Вся организация»: наклейка объекта…» (карточка `pt-a`: `brandKey`, логотип, сайт, цвет, рамка кода); `qr-fill-poster.test.ts` (рамки кодов по объекту цеха, здания, документа); `qr-print-sheets.test.ts` «одно задание печати…» (шапка, сайт, `--pb-primary` карточки). Живая: наклейки, таблички, A4, A5 — Ленина `#c2410c` со своими логотипом, сайтом и значком «Л», Пекарня `#7c3aed` со своим логотипом (сайт и значок — общие, своих нет); превью на экране — в тех же цветах. |
| AC2 | PASS | Тесты: те же (`eq-b` объекта без стиля, `eq-loose` цеха без объекта → `brandKey ""`, стиль организации; основной QR и общий документ — общий); `qr-poster-style.server.test.ts` (офис — общий стиль). Живая: Кафе на Мира, склад без объекта, основной QR журнала, общий документ, «Все журналы» и «Допуск» — `#1f7a4d`, общий логотип. |
| AC3 | PASS | Тесты: `qr-poster-style.server.test.ts` «экран объекта…» (обе), `qr-posters-view.test.ts` «экран объекта: всё в его стиле…» (все карточки `pt-a`, `brands` — только `pt-a`). Код: стиль экрана = `withPointBrand(org, объект)` — то же, что `loadPrintBrand` (`mergePointBrand(org, readPointBrand(row))`, офис — null). Живая: экран Ленина — обе наклейки (и склад без объекта) и все три карточки журнала в стиле Ленина; экран Мира — общий стиль. |
| AC4 | PASS | Тесты: `qr-poster-style.server.test.ts` «Ч/б»…», `qr-posters-view.test.ts` «Ч/б»: и карточки объектов чёрные» (`#000000`, в SVG цветов нет). Живая: `bw=1` — у всех карточек `--pb-primary #000000`, в кодах цветов нет. Загруженные картинки (логотипы, свой значок) печатаются как загружены — как и раньше при «Ч/б». |
| AC5 | PASS | Тест `qr-print-sheets.test.ts` «одно задание печати…»: на одном листе карточки двух стилей в A4, A5, наклейке и табличке; «карточка без своего стиля — стиль экрана». Живая: четыре наклейки разных объектов на одном листе (01), четыре таблички на одном листе (02), A4 (03), A5 (04). |
| AC6 | PASS | Тест `qr-poster-style.server.test.ts` «стили объектов — одним запросом, центр QR — один раз на каждый стиль» (по одному `findUnique`/`findMany`, `brandQrOptionsFor` — по разу на стиль при многих карточках). `git diff origin/master -- src/app/api/qr-fill` пуст (`raw/qr-fill-route-diff.txt`); тест «один стиль на все карточки (отдельный QR объекта, /api/qr-fill) — как раньше». Примечание: JSON `/api/qr-fill` получает необязательное поле `poster.buildingId` (id объекта кода), картинка и остальные поля — те же. |
| AC7 | PASS | `npm run typecheck` — exit 0 (`raw/typecheck.txt`); ESLint изменённых файлов — exit 0 (`raw/eslint.txt`); новые тесты 17/17; QR-тесты вместе со связанными — 254/254 (`raw/related-tests.txt`); `npm run test:changed` — 12 файлов, 77/77 (`raw/test-changed.txt`); живая проверка со скриншотами — `raw/live-check.md`. |

## Порядок TDD

Тесты написаны до кода и падали по нужной причине: билдеры — `buildingId` undefined вместо `'pt-a'`; загрузчик
стилей и сборка страницы — модуля нет; печать — `QrPrintTree` undefined («Element type is invalid»). Тест
обратной совместимости билдеров с одним стилем проходил и до изменения — так и задумано.
