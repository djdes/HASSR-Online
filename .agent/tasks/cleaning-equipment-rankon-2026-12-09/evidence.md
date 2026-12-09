# Evidence — cleaning-equipment-rankon-2026-12-09

База: `9f53574c` (= прод на момент разбора, `.build-sha`).

## Разбор на проде (только чтение)

- `Room` «Склад сырья 2» (`cmwnb8jub00g5x5tsf9r8f6cp`, ООО «Ранкон»): `currentScope` — 4 пункта; «Склад сырья 1» и «Склад готовой продукции» — по 6.
- `JournalChecklistItem` (история каждого сохранения) + access-лог nginx: клиентка добавляла пункты по одному в три склада подряд; сохранения «Склада сырья 2» 09:50:38, 09:53:18 и 10:14:32 МСК — ответ 200, список без нового пункта (пункты «Очистить и при необходимости продезинфицировать входные группы» и «Проверка и чистка светильников…»). Сервер (`parseScopeSteps`) пункты не отбрасывает — текст терялся в окне до отправки.
- МАУ «КП «ДК»: все `POST /api/equipment` — 201; сервер дубли не запрещает. Клиентка назвала холодильник «ШХ-1_Овощи, фрукты», потому что «ШХ-1 Овощи, Фрукты» есть на «д/с № 1». У всех 83 организаций с ≥ 2 объектами `perLocationJournals = true`.

## Проверки

| AC | Статус | Доказательство |
|----|--------|----------------|
| AC1 | PASS | `src/lib/scope-draft.test.ts` (3/3); `ScopeListEditor`: onBlur → `commitDraft`, «+» с `preventDefault` на mousedown, надпись `duplicateStep` |
| AC2 | PASS | 10 редакторов (см. PR), typecheck чист |
| AC3 | PASS | `src/lib/equipment-name-scope.test.ts` (7/7); окно, страницы `/settings/equipment`, `/settings/buildings/[id]`, мастер `/settings/buildings/new`, `onboarding-template`, `uv-lamp-runs` |
| AC4 | PASS | `src/lib/month-day-schedule.test.ts` (7/7), `general-cleaning-schedule.test.ts` (+3), `schedule-matrix.test.ts` (+1) |
| AC5 | PASS | ru/en/uz, `npm run i18n:types`, `i18n-types --check` проходит (при LF), «Что нового» |
| AC6 | PASS | `npm run typecheck` exit 0; полный прогон 8801 pass / 19 fail — те же 18 тестов падают и на чистой `9f53574c` в этом окружении (Windows, CRLF: генераторы borderless/neutral-palette/translated, deploy/run.sh и др.); eslint изменённых файлов — те же 13 ошибок, что на базе, новых нет |
