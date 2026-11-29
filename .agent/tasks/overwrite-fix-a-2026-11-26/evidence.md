# Evidence — overwrite-fix-a-2026-11-26

База: `origin/master` 50f35a89, затем слит свежий `origin/master` (см. ниже). Ветка `fix/overwrite-a-autofill-cleaning`.

| AC | Где | Проверка | Итог |
|----|-----|----------|------|
| AC1 | `src/lib/journal-autofill-undo.ts` (лог v2: `createdAfter`, `changedEntries[].after`, `matrixCells`; матрица «до» читается из БД; чистый `planAutoFillRevert`; удаление/откат с условием по `updatedAt`; `forgetAutoFillMatrixCell`), `tasksflow-adapters/cleaning.ts` (подтверждение плановой «Т» в TasksFlow убирает клетку из лога), `auto-journals/revert/route.ts` и `journal-documents/[id]/staff/route.ts` (`recordAuditLog` `journal.autofill.revert`, `kept`), `audit-labels.ts` | `journal-autofill-undo.test.ts` (19): QR-декларация, правка на сайте, решение проверяющего, допуск руководителя, правка между прогонами, старые логи, матрица по клеткам, гонка «прочитал → удалил», подтверждение в TasksFlow, двойной учёт старого лога, проводка аудита; `journal-autofill-undo.cleaning.test.ts` (3, настоящий движок): накопление между ночами, отметка после загрузки документов кроном, прогон по устаревшему конфигу | PASS. До исправления: 11/16 падали (`raw/ac1-undo-tests-before-fix.txt`); тесты устаревшего снимка падали без исправления снимка (`raw/ac1-stale-snapshot-before-fix.txt`) |
| AC2 | `cleaning-document.ts` (`autoFillUndo` в типе как JSON и в `normalizeCleaningDocumentConfig`; `stripPeriodSpecificCleaningFields` не переносит его в новый период; `cleaningConfigForClient` не отдаёт его на страницу), `journal-documents/[id]/route.ts` (`carryAutoFillUndo`), `documents/[docId]/page.tsx` | `cleaning-document.overwrite.test.ts`, `journal-autofill-undo.cleaning.test.ts`, `carryAutoFillUndo` и проводка PATCH | PASS (до: падали — `raw/ac2-ac3-tests-before-fix.txt`) |
| AC3 | `mergeCleaningRoomCompletion` | `cleaning-document.overwrite.test.ts` | PASS (до: падал) |
| AC4 | `src/lib/cold-equipment-autofill-apply.ts`, `journal-documents/[id]/cold-equipment/route.ts` | `cold-equipment-autofill-apply.test.ts` (4): `employeeId` не пишется, замер и фото сотрудника на месте, должность документа не попадает в чужую строку, заполненная строка не пишется, строка ответственного получает должность как раньше | PASS (до: модуля не было — `raw/ac4-tests-before-fix.txt`) |
| AC5 | `src/lib/iot-auto-fill.ts` (`mergeIotColdEquipmentReading`, `mergeIotClimateReading`) | `iot-auto-fill.test.ts` (5) | PASS (до: 5/5 падали — `raw/ac5-tests-before-fix.txt`) |
| AC6 | всё выше | новые тесты 37/37; `npm run test:changed` — `raw/test-changed.txt`; доп. файлы по ссылкам на маршруты — 2 падения те же на чистом `origin/master` (`raw/extra-tests.txt`, `raw/baseline-preexisting-failures.txt`); eslint — 0 ошибок (`raw/eslint.txt`, 1 старое предупреждение про неиспользуемый импорт в адаптере); tsc по 50 файлам (все импортёры изменённых модулей) — exit 0 (`raw/tsc.txt`) | PASS |

## Проверка свежим верификатором

Вердикт до исправлений: AC1 FAIL, AC4 FAIL (minor), остальные PASS/UNPROVEN(tsc). Исправлено:
1. Снимок матрицы «до» брался из конфига, загруженного кроном в начале прохода → отметка человека после загрузки попадала в лог и снималась откатом. Теперь снимок читается из БД; два теста на движке.
2. «Заполнить» холодильников писало должность документа в пустую должность строки QR/TasksFlow (и потому писало полностью заполненные строки). Теперь должность — только в строку ответственного.
3. Подтверждение плановой «Т» задачей TasksFlow (pairs) не меняло матрицу, и откат снял бы клетку. Теперь клетка убирается из лога.
4. Мелочи: строка старого лога в обоих списках считалась в `kept` дважды; аудит при 0 документов; лог уезжал на страницу и обратно при каждом сохранении.

Оставлено сознательно (описано в PR): окно длиной в один прогон (запись человека во время самого прогона без служебных меток может попасть в лог); хелпер холодильников по-прежнему нормализует строку целиком (как `sync_entries`; строки холодильников содержат только известные ключи); у изменённой строки откат блокируют только НОВЫЕ человеческие метки — прежние, бывшие в строке до прогона, возвращаются вместе с ней (данные человека не теряются).

Схема БД и env не меняются. Новых строк интерфейса нет (только подписи в `audit-labels.ts`, где подписи журнала действий живут по-русски).

`/api/tuya/collect` по коду не вызывается кроном (в 2026-09 в crontab его не было, см. `.agent/tasks/temperature-deviation-escalation-2026-09/spec.md`); прод не проверялся — по заданию не трогаем.
