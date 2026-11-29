# Evidence — перезапись чужих отметок, группа B (2026-11-26)

Все находки аудита подтвердились по коду на origin/master 50f35a89; ни одну не пропускали.

- AC1–AC3: `src/lib/health-entry.ts` `healthTaskAnswerEntry`; адаптер `tasksflow-adapters/health-check.ts`.
  Тесты `src/lib/health-entry.test.ts`: «задача: …» (6 тестов, включая «без значений не трогает» и «первая запись — как раньше»).
- AC4: `healthDeclarationEntry`, `healthKeeperDecision` (явное `verification` в записи здоровья, для старых записей — по
  `editedById`/`signed`/«Отстранён: …»); `health-qr-flow.ts` health-submit (`keptHealthDecision` только без парной
  гигиены) и вкладка допуска (пишет `verification` и в запись здоровья). Тесты «QR: …», «решение ответственного записано явно».
- AC5: `normalizeHealthEntryData` пропускает `HYGIENE_QR_KEYS`; клиент `health-document-client.tsx` отправляет `...nextData`,
  меню — `...current`. Тесты «сетка сайта получает и возвращает…», «…отправляет запись вместе с полями QR».
- AC6: `src/lib/hygiene-cell-edit.ts`; клиент гигиены — 3 вызова `hygieneStatusCell` и 3 `hygieneTemperatureCell`.
  Тесты `src/lib/hygiene-cell-edit.test.ts`.
- AC7–AC8: `hygieneV1TaskEntry` в `tasksflow-adapters/hygiene.ts`. Тесты `hygiene.test.ts` «v1: …» (6 тестов).
- AC9–AC11: `src/lib/journal-cell-fill.ts` `planCellFill`; `ai-assistant/actions.ts` (схема `overwrite`, предпросмотр
  `overwriteDetail`, загрузка записей, счёт `kept`, отказ `cellsAlreadyFilled`); `job-text.ts`. Тексты — ru/en/uz вручную,
  tg/hy/ky/de/fr собраны `npm run i18n:locales` (подстраховка ru/en, как весь раздел assistantActions), `npm run i18n:types`.
  Тесты `journal-cell-fill.test.ts`, `ai-assistant/localization.test.ts` (новый тест: заполненная ячейка → отказ;
  `overwrite` → значения заменены, подписи и допуск целы).
- AC12–AC14: `tasksflow-adapters/event-rows.ts` (`appendEventEntry`, `freeEventDate`, `isSameEvent`,
  `mergeChecklistProcedures`); адаптеры equipment-cleaning, pest-control, cleaning-ventilation-checklist.
  Тесты `event-rows.test.ts` (7 тестов).
- AC15: тесты «первая отметка / первая запись — как раньше» в каждом наборе.
- AC16: `raw/related-tests.txt` — после слияния origin/master (917452d7): 19 файлов, 232/232; `raw/tsc.txt` — tsc по
  изменённым файлам, exit 0; `raw/eslint.txt` — 0 ошибок (1 старое предупреждение `CATEGORY` в hygiene.ts);
  `npm run i18n:check` — 107/107.

## Слияние с master (#362)

#362 убрал полные каталоги tg/hy/ky/de/fr (непереведённое берётся из ru/en при загрузке): конфликт modify/delete решён
удалением, как в master. Новые строки — в ru/en/uz; `i18n:types` и `i18n:locales` содержимое не меняют.
`extra-locales.test.ts` 4/4, когда каталоги записаны генератором (LF); с CRLF рабочей копии Windows падает и на чистом
master. #360 (withDocumentConfigLock) мои файлы не затрагивает.

## Полный прогон (test:changed → эскалация до полного, 85 связанных файлов)

`raw/test-changed.txt`: pass 7614, fail 41. Все упавшие — среда Windows-машины (IMAP/TLS, deploy-скрипты, CRLF в проверках
каталогов i18n, borderless/neutral-palette, дата в journal-entry-source и т.п.). Те же тесты на чистом origin/master в этой
среде падают так же: `raw/master-baseline-same-tests.txt` (27 из 109; IMAP-файлы падают целиком).

## Проверка независимым верификатором

Вердикт PASS, замечания D1–D5. Исправлены: D1 (решение ответственного в записи здоровья теперь явное — `verification`),
D2 (ответственный строки чек-листа не подменяется), D3 (ответ v1 не остаётся «от имени ответственного» после его отметки
отсутствия), D4 (очищенная ячейка `{signed:null, measures:null}` для ИИ — пустая). D5 не регрессия: пустой опрос статуса и
раньше создавал строку, если строка сотрудника за день ушла другому сотруднику (приёмка).
