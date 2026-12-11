# Evidence — directory-cleanup-2026-12-11

Проверено заново 2026-12-11 на текущем коде ветки `claude/loving-lamport-fwppf7`
(локальная PostgreSQL 16 + `prisma db push` + `prisma/seed.ts`, dev-сервер Next.js).

| AC | Вердикт | Доказательство |
|----|---------|----------------|
| AC1 | PASS | `prisma/schema.prisma`: `Product.deletedAt`, `NameSuggestion.deletedAt`, `NameSuggestion.purgedAt` (nullable) + индекс `[organizationId, deletedAt]`. `trashProducts` ставит `isActive=false, deletedAt` — live: «active product reads skip the bin». |
| AC2 | PASS | `src/app/api/directory/trash/route.ts` (руководство/ROOT, `getActiveOrgId`), `src/lib/directory-trash.server.ts`. Live: trash/restore/purge/empty, «restore … skips a taken name», «purge name → tombstone», «typing the name again revives it», «foreign product untouched». `DELETE /api/products` → `trashProducts`. Разбор запроса — `directory-trash.test.ts`. |
| AC3 | PASS | `TRASH_RETENTION_DAYS = 30`; cron `purge-audit-log` вызывает `purgeExpiredDirectoryTrashEverywhere`; `loadDirectoryTrash` чистит просроченное своей организации. Live: «daily sweep purges items older than 30 days». Колонка «Осталось» — shots/08-trash.png. |
| AC4 | PASS | `products-directory-client.tsx`: поиск, фильтр использования (shots/02), чекбоксы и «выбрать все найденные» + панель «Выбрано 5 из 5 · Снять выделение · В корзину» (shots/03), подтверждение (shots/04), результат (shots/05). `matchesUsageFilter` — unit-тест. |
| AC5 | PASS | Вид «Поставщики и производители» с типом, датой, числом вводов, поиском, фильтрами, чекбоксами (shots/06, 07). Live: «partner directory lists the memory». |
| AC6 | PASS | Вид «Корзина» с типом, датой удаления, сроком, восстановлением, удалением навсегда, «Очистить корзину» (shots/08, 09). Удалённое не подсказывается: live «trashed product is not suggested», «trashed names leave the suggestions»; в журнале на «крах» подсказан только восстановленный «Крахмал EXP-Pulpiz» (shots/12). |
| AC7 | PASS | `name-suggestions.ts` (scopes supplier/manufacturer), `partner-names.ts` + `ensurePartnerNamesBackfilled`. Live: «manufacturers from every earlier journal», «suppliers from journals and products», «backfill runs once», «other organization sees none of it». `partner-names.test.ts`. Запоминание при сохранении строки в приёмке/входном контроле/бракераже скоропорта; QR-ввод → manufacturer/supplier (`journal-fill-hints.ts`); `api/products` POST/PUT запоминает поставщика. |
| AC8 | PASS | `suggest-rank.ts` + `suggest-rank.test.ts` (начало → начало слова → вхождение, ё/е, лимит 50). `SuggestInput` использует ранжирование. Окно строки входного контроля: три поля «Начните вводить — подскажем из справочника», список при наборе (shots/12). Live: «product suggestions include the whole product directory». |
| AC9 | PASS | `npm run typecheck` exit 0 (raw/typecheck.txt); `npm run i18n:types` без изменений в git; unit 25/25 (raw/unit-tests.txt, вкл. poster.test.ts); полный набор при коммите кода: 8989 pass / 0 fail. ESLint: ошибок в новых/изменённых файлах нет (5 ошибок — в нетронутых `smartlife-connect.test.ts`, `tasksflow-audit-feed.tsx`). Экраны без рамок у карточек, один акцент (shots). Консоль браузера без ошибок (shots/console-errors.txt пуст). |
| AC10 | PASS | `org-directory-dialog.tsx` — вкладки Сырьё/Полуфабрикаты/Готовая продукция/Все со счётчиками, `productKind` по журналу (приёмка/входной контроль/скоропорт → raw, готовая продукция → finished); `/api/org-directory?kind=product` отдаёт `kinds` (`loadOrgProductKinds`); подсказки `product` берут справочник с `kind != finished`; поставщики/производители окна — из общей памяти; подсказка `lists.sharedHint` в «Редактировать списки». На странице справочника вкладки вида — shots/01. |

Скриншоты `raw/shots/*.png` сняты локально; по `.gitignore` (`.agent/**/*.png`) в git не попадают.

Итог: все AC — PASS.
