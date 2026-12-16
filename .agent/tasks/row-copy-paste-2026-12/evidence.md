# Evidence — row-copy-paste-2026-12

Проверка: текущий код ветки, команды перезапущены после последних правок.

| AC | Итог | Доказательство |
|----|------|----------------|
| AC1 | PASS | `src/lib/journal-row-clipboard.ts` + 11 тестов (`journal-row-clipboard.test.ts`): round-trip, чужой журнал, мусор/версия/пустой список, отброс негодных строк, лимит 200, переполнение хранилища, «забыть», порядок таблицы, горячие клавиши. |
| AC2 | PASS | `SelectionCopyButton` (`selection-edit-button.tsx`), `PasteRowsButton` (`paste-rows-dialog.tsx`), `useRowClipboard` / `useRowClipboardShortcuts` (`use-row-clipboard.ts`, события `storage` + своё событие вкладки). Живой прогон (Playwright, локальная БД): Ctrl+C скопировал 2 строки, Ctrl+V открыл окно с 2 строками. |
| AC3 | PASS | `PasteRowsDialog`: общая дата, поля по строкам, × убирает строку, Enter переводит к тому же полю следующей строки (живой прогон: фокус 011011 → Enter → 012710), пустой обязательный номер — «Заполните поле», «Забыть скопированное». Скриншоты на компьютере и телефоне (iPhone 13 — нижний лист). |
| AC4 | PASS | `buildPastedTraceabilityRows` + 6 тестов. Живой прогон: 4 строки ноябрьского документа скопированы, вставлены в декабрьский (1 строка убрана, 2 номера изменены) — в БД 3 новые строки с новыми id, датой 2026-12-16, новыми номерами, тем же сырьём/кол-вом/ПФ/ответственным. Отмена: `undoStack.push` с прежним конфигом. |
| AC5 | PASS | `buildPastedAcceptanceRows` + 6 тестов (ссылки Меркурий/партия/ЭДО не копируются, batchInfo пересобирается, «Годен до» ↔ срок, сырьё — только срок). Живой прогон: 2 поставки скопированы и вставлены, в БД дата 2026-12-16, время текущее, партия A-18, «20 л, партия A-18, дата пр-ва 09.12.2026». |
| AC6 | PASS | Закрытый документ: кнопки копирования/вставки стоят внутри веток `!isClosed`, окно `open={pasteOpen && !isClosed}`, `useRowClipboardShortcuts({ enabled: !isClosed })`. |
| AC7 | PASS | Ключи `journalControls.rowClipboard.*` в ru/en/uz, `i18n:types --check` = 0; `npm run typecheck` = 0; `npm run test:changed` 75 файлов pass=346 fail=0; i18n/дизайн-тесты pass=140 fail=0; eslint — 0 ошибок (8 старых предупреждений в чужих строках). |

Сырые логи: `raw/typecheck.log`, `raw/test-changed.log`, `raw/extra-tests.log`, `raw/eslint.log`, `raw/i18n-check.log`.
