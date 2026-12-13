# Evidence

- Прод (read-only): у ООО МОНТАНА `journalPeriods.hygiene = monthly`; документ из окна создавался со стандартным полумесяцем, автосоздание — помесячно («— декабрь 2026»).
- AC1: `create-document-dialog.tsx` — `useJournalPeriodOverrides()` → `resolveCreatePeriodBounds(code, overrides)` и `periodOverrides` во всех вызовах `buildDocumentAutoTitle`; страница журнала передаёт `periodOverride` в `CurrentJournalProvider`.
- AC2: `use-auto-document-title.ts`, `cleaning-documents-client.tsx` (`cleaningCreatePeriod`).
- AC3: `src/lib/journal-created-period.ts` + вызов в `POST /api/journal-documents` до проверки дублей; тесты `journal-created-period.test.ts` (полумесяц→месяц, суффикс (2), годовой→текущий месяц, бессрочный→окна по 4 дня, своё название, ручной период, без настройки).
- AC4: `journal-auto-create.ts` — `autoDocumentTitle(..., overrides)`.
- AC5: тесты «без настройки — без изменений», старые тесты названий 34/34.
- Проверки: typecheck 0 ошибок (raw/typecheck.log); test:changed 31 файл, 226/226 (raw/test-changed.log); eslint изменённых файлов — 0 ошибок (7 старых предупреждений).
