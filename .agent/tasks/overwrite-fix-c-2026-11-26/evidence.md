# Evidence — группа C (устаревшая копия страницы)

Ветка `fix/overwrite-c-stale-copies` от `origin/master` 50f35a89.

## Проверка находок перед правкой

* **C1 — подтверждено.** `PATCH /api/journal-documents/:id`: бракераж и генуборки
  сливаются под `withDocumentConfigLock`, остальные журналы — `db.journalDocument.update`
  присланным конфигом. Метка внутри `config` до сервера не доходит:
  `normalizeAcceptanceDocumentConfig` / `createAcceptanceRow` пересобирают конфиг и
  строки из известных полей (страница отдаёт клиенту уже нормализованный конфиг).
  Общего слоя запросов нет (85 файлов шлют `fetch` сами) — поэтому база передаётся
  отдельно (регистратор страницы + надстройка над `fetch`).
* **C2 — подтверждено и шире, чем в находке.** Холодильники собирают `data` из
  `createEmptyColdEquipmentEntryData` (все холодильники с `null`) поверх
  `existingRow.data`: показание B, добавленное по QR, в копии клиента не «отсутствует»,
  а равно `null`. Правило «сохранять ключи, которых нет у клиента» его бы не спасло —
  нужна база. Кроме `PUT` и `bulk` то же в `PATCH /entries` (мульти-запись).
* **C3 — подтверждено.** `brakerage-signatures.ts` пишет `organoleptic`, `releaseAllowed`,
  `rejectionTime`, `releasePermissionTime`, `portionWeight`, `note` (готовая продукция) и
  `organolepticResult`, `note` (скоропорт); `mergeBrakerageRows` защищал только
  `signatures`, `sourceRowKey`. Строка без подписей в копии клиента — без ключа
  `signatures` (`createFinishedProductRow` его не пишет при пустом списке).
* **C4 — подтверждено.** `usePpkRecords.update` шлёт `{ data }` из списка страницы,
  маршрут пишет `data` целиком; Telegram-отметка (`src/lib/bot/handlers/ppk.ts`,
  `markPlanDone`) ставит `lastDate`/`nextDate`.

## Что сделано (по AC)

| AC | Где | Доказательство |
|----|-----|----------------|
| AC1 | `stale-copy-merge.ts` (`mergeStaleCopy`), `route.ts` PATCH (ветка `staleBase` под `withDocumentConfigLock`) | тесты «строка, добавленная сервером…», «строку, которую страница видела…», «удалить все строки…», «новая строка клиента…», «в пустой документ…» |
| AC2 | то же + 409 `DOCUMENT_CHANGED` (`journal-api-errors.ts`), тост `journal-stale-copy-guard.tsx` | тесты «поле строки, изменённое сервером (ТО…)», «одно и то же поле…», «строка, не тронутая клиентом…», «ячейка матрицы уборки…», «пользователь стирает ячейку…», «ключ конфига…», «нормализатор клиента…», три теста на 409; клиент: «409 DOCUMENT_CHANGED показывается обработчиком» |
| AC3 | без `baseDigest` — прежний `update`; ответ несёт `baseDigest`; очередь сохранений одного документа (`journal-stale-copy.client.ts`); `syncTodayMatrixChanges` берёт `updated.config`; `baseDigest` не считается правкой для `configOnly` | тесты «одиночное сохранение без чужих изменений даёт ровно присланный конфиг», «второе сохранение ждёт ответа на первое…», «рендер старее базы…», «чужие документы, другие адреса, keepalive…» |
| AC4 | `journal-entry-stale.server.ts` (`FOR UPDATE` + слияние), `entries/route.ts` PUT/PATCH, `entries/bulk/route.ts`; `use-offline-submit.ts` кладёт базу в очередь | тесты «запись: показание холодильника B и фото…», «явная очистка…», «запись создана по QR после загрузки…», клиент: «запись: база — как её загрузила страница…», «штрих по сетке…», «удалённая с этой страницы запись…» |
| AC5 | `brakerage-row-merge.ts` (`SIGNING_OWNED_ROW_KEYS`, `signedSinceClientCopy`) | 4 новых теста в `brakerage-row-merge.test.ts` |
| AC6 | `ppk/record-merge.ts`, `production-control/records/[id]/route.ts` (`base`, `updateMany … updatedAt`), `use-ppk-records.ts` (`base`, 409 → тост + перечитать) | 5 тестов `ppk/record-merge.test.ts` |
| AC7 | словари ru/en/uz + `translated/{tg,hy,ky,de,fr}` → `i18n-seed-locales`, `i18n:types` | `raw/i18n-check.txt`, `raw/targeted-tests.txt`, `raw/tsc.txt`, `raw/eslint.txt` |

## Попутные правки тестов

* `brakerage-assessment.test.ts`: в проверке «сменил оценку без комментария» копия
  строки теперь несёт подпись, которую ведущий видел. Копия без подписи по новому
  правилу означает «подписали после загрузки» — оценку сервер берёт из базы.
* `journal-entry-source.test.ts`: тест «прошлые дни источника…» падал на master
  с 2026-11-26 (замок автоматики сверяет день с настоящими часами, а в тесте
  `TODAY = 2026-11-25`). Часы теста закреплены на `TODAY` (`t.mock.timers`). Тест
  попадает в `test:changed` из-за правки `entries/route.ts`.

## Команды

* `node --import tsx --test <18 файлов из raw/test-files.txt> src/lib/journal-entry-source.test.ts` — 171/171.
* `npm run i18n:check` — 106/106 (в рабочей копии с CRLF сначала `npm run i18n:types`:
  генератор пишет LF, проверка сравнивает побайтно).
* `tsc --noEmit --skipLibCheck -p tsconfig.tmp-c.json` (изменённые файлы + типы next/next-intl) — 0 ошибок.
* `npx eslint` по изменённым файлам — 0 ошибок, 0 предупреждений.

## Ограничения

* Защита конфига и записей работает со страницы документа (`/journals/<code>/documents/<id>`
  и Mini App, который вызывает ту же страницу). Прочие страницы и старые вкладки,
  открытые до выкладки, сохраняют как раньше.
* Отпечаток ограничен 4000 узлов: в огромном документе он грубеет до «строка целиком»,
  и правка строки, которую одновременно изменил сервер, получает 409 вместо слияния.
* Списки подсказок (`products`, `suppliers` у приёмки), изменённые и накладной, и
  клиентом, — побеждает список клиента (как раньше).
