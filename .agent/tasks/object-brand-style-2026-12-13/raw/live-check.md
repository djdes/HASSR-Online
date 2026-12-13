# Живая проверка (локально, `next dev`, 2026-12-13)

Стенд: локальный PostgreSQL 16, `prisma db push` текущей схемы ветки, `prisma/seed.ts` и
`prisma/seed-demo-screenshots.ts` (организация `demo-screenshots`, пользователь-руководитель),
три объекта: «Кафе на Ленина» (`demo-pt-lenina`), «Кафе на Мира» (`demo-pt-mira`), «Пекарня»
(`demo-pt-bakery`); `perLocationJournals = true`. Браузер — Chromium через Playwright, вход через
NextAuth credentials. Скриншоты — `raw/screens/*.png` (в git не попадают: `.agent/**/*.png` в
`.gitignore`).

## Данные — через настоящий API

| Запрос | Ответ |
| --- | --- |
| `POST /api/settings/organization/logo` (PNG 480×128) | 200 `{"logoUrl":"/api/org-assets/demo-screenshots/logo?v=2"}` |
| `PATCH /api/settings/organization` `{brandColor:#1f7a4d, brandColor2:#f4b400, website, brandCabinet:true}` | 200 |
| `POST /api/settings/organization/brand-objects` `{action:"reset", ids:[3 объекта]}` | 200 `{"changed":3}` |
| `POST /api/settings/buildings/demo-pt-lenina/brand/logo` | 200 `{"logoUrl":"/api/org-assets/demo-screenshots/point-logo/demo-pt-lenina?v=1"}` |
| `POST /api/settings/buildings/demo-pt-lenina/brand/icon` (PNG 128×128) | 200 `{"qrIconUrl":"/api/org-assets/demo-screenshots/point-icon/demo-pt-lenina?v=1"}` |
| `PATCH /api/settings/buildings/demo-pt-lenina/brand` `{brandColor:#c2410c, website}` | 200 `{"brand":{…}}` |
| `POST /api/settings/buildings/demo-pt-bakery/brand/logo` | 200 |
| `PATCH /api/settings/buildings/demo-pt-bakery/brand` `{brandColor:#7c3aed}` | 200 |
| PNG 480×160 | 415 «PNG должен быть не больше 480×128 px» — та же проверка, что у логотипа организации |

## Кабинет (AC4) — логотип слева сверху по объекту в шапке

`POST /api/me/active-building` → `/dashboard`, адрес `<img>` в `aside`/`header`:

| Объект в шапке | Логотип | Цвет кабинета (скриншот) |
| --- | --- | --- |
| Кафе на Ленина | `/api/org-assets/demo-screenshots/point-logo/demo-pt-lenina?v=1` | оранжевый `#c2410c` (06) |
| Пекарня | `/api/org-assets/demo-screenshots/point-logo/demo-pt-bakery?v=1` | фиолетовый `#7c3aed` (07) |
| Кафе на Мира (своего нет) | `/api/org-assets/demo-screenshots/logo?v=2` | зелёный организации (08) |
| Вся организация | `/api/org-assets/demo-screenshots/logo?v=2` | зелёный организации |

Телефон 390×844: лист меню при «Пекарне» — логотип `point-logo/demo-pt-bakery?v=1` (11).

## Экран (AC6) — через интерфейс

- Страница объекта: стиль объекта — строка в блоке 1 «Название и адрес», под «Значком объекта»
  (блоков на странице объекта шесть — правило владельца 2026-12-09, тест
  `unified-edit-dialogs.test.ts`). Первая версия была отдельным блоком 7 — полный прогон тестов
  перед коммитом её не пропустил, строка заменила блок. Проверено заново (`shots3`):
  - «Кафе на Ленина»: `data-point-brand="logo,colors,site"`, «Фирменный стиль объекта · Своё у
    объекта: логотип, цвета, сайт · Настроить», под строкой логотип объекта
    `point-logo/demo-pt-lenina?v=1` (16); «Кафе на Мира»: `data-point-brand=""`, «Как у всех
    объектов», без логотипа (17);
  - блоки страницы: `head, staff, journals, rooms, equipment, qr` + `delete` (без номера);
  - «Настроить» открывает `/settings/organization/branding?object=demo-pt-lenina` с выбранным
    объектом — одно нажатие;
  - телефон 390×844: строка 316×155, кнопка «Настроить» справа, как «Сменить» у значка (18);
    тёмная тема — читается (19).
- «Применить к другим объектам» у «Кафе на Ленина» → галочка «Кафе на Мира» → «Применить»:
  чипы после — `all` (нет), `lenina` (свой), `mira` (свой), `bakery` (свой) (09); у «Кафе на
  Мира» в кабинете — своя копия файла `point-logo/demo-pt-mira?v=1`.
- «Сделать как у всех» у «Кафе на Мира» → окно (12) → подтвердить: сводка
  `data-brand-object-parts` «logo,colors,site» → «» за ~1 с, `DELETE …/demo-pt-mira/brand` 200,
  в базе поля объекта пустые и строк `BuildingBrandFile` объекта нет; логотип в кабинете —
  снова организации `logo?v=2`.
- Тёмная тема: 13, 14, 15.

## После свежей проверки (problems.md P3, P4) — `p3p4`, после слияния с master

- «Кафе на Мира» получила стиль «Кафе на Ленина» (`copy` 200), в шапке — Мира, открыт
  `/settings/organization/branding` без параметра → адрес стал `?object=demo-pt-mira`
  (`history.replaceState`), логотип Миры `point-logo/demo-pt-mira?v=29972822` — версия от времени.
- «Сделать как у всех» → подтвердить → после обновления адрес по-прежнему
  `?object=demo-pt-mira`, форма — объект Мира (`data-brand-object`), сводка пуста, выбран чип
  Миры (20). До правки страница переходила на «Все объекты».
- Снова `copy` Ленина → Мира: адрес логотипа `?v=29973133` — новый (до правки оба раза `?v=1`
  и 5 минут кэша показывали старую картинку). Затем Мира снова сброшена.

## Печать и QR (AC5)

`/settings/qr-posters` при «Кафе на Ленина»: рамка QR оранжевая, в центре значок объекта «Л» (10).

## Раздача файлов

| Запрос (без входа) | Ответ |
| --- | --- |
| `/api/org-assets/demo-screenshots/point-logo/demo-pt-lenina?v=1` | 200 `image/png`, `nosniff`, `CSP sandbox` — те же заголовки, что у `/logo` организации |
| `/api/org-assets/other-org/point-logo/demo-pt-lenina?v=1` (чужая организация) | 404 |
| `/api/org-assets/demo-screenshots/point-logo/demo-pt-mira?v=1` (файла нет) | 404 |

## Замечено, но не относится к задаче

- Лист меню на телефоне и окна (порталы вне `.app-shell`) остаются в акценте `#5566f6` при
  «Кабинете в цветах компании» — так же и для стиля организации до этой задачи: правила
  перекраски в `app-theme.css` привязаны к `.app-shell[data-partner-accent]`.
