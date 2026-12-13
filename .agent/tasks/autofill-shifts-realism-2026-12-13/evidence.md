# Evidence
- AC1: `prisma/schema.prisma` — `StaffShift`, `BuildingClosedDay` (+ связи у User/Building), только добавления (коммит базы 80489197).
- AC2: `src/lib/staff-shifts.ts` + `staff-shifts.test.ts` (табель/закрыт/график/неизвестно, табель по последний день месяца).
- AC3/AC4: `journal-autofill.ts` — `loadEngineShifts`, `signerFor`, `titleFor`, пропуск `point-closed`; тест «смены: подпись того, кто на смене; день без смены пропускается».
- AC5: `applyStaffCapability` → `extraDaysOff` в `staff-journal-autofill.ts`.
- AC6: `src/lib/autofill-values.ts` + тесты (полоса нормы, никогда на границе, плавность, детерминизм); подключено в cold/climate.
- AC7: `fryer-oil-document.ts` — цикл закладки, контролёр дня; тест обновлён.
- AC8: `api/settings/buildings/[id]/closed-days`, `point-closed-days.tsx`, блок 7 на странице объекта, i18n ru/en/uz.
- AC9: fallback без таблиц смен — старые тесты движка проходят.
- Проверки: typecheck 0 ошибок (raw/typecheck.log). Полный прогон (эскалация из-за schema): 9187 pass / 23 fail; мои 2 (тест смен, «блоков шесть») исправлены; остальные — CRLF-шум рабочей копии и сеть (borderless, neutral-palette, run.sh, deploy.yml, translated stale = только EOL, IndexNow и др.), файлы не затронуты.
