# Evidence: «Офис» в «Где работает» и руководители объектов (2026-12-13)

| AC | Статус | Доказательство |
| --- | --- | --- |
| AC1 | PASS | `building-chips.tsx`: плашка «Офис» над объектами, режим «Руководит объектами»; переходы — `toggleStaffOffice` / `toggleManagedObject` (`staff-workplace-options.ts`). Тесты: `building-chips.test.ts` (5), `staff-workplace-options.test.ts` (+2). Рендер: `raw/office-chips-render.html`. Офис руководителю точки не приходит: в окно идут только здания в его пределах (`buildingInScope`), `staffOffice` → null. |
| AC2 | PASS | `managedBuildingIds String[] @default([])`; `POST /api/staff` (`staff-create.ts`, руководителю точки поле стирается) и `PUT /api/users/[id]` (`cleanManagedBuildingIds`, отказы `managedChangeRefusal`, закрытие сессий при смене pointScope). Тесты `users/[id]/route.test.ts`: 9/9 (3 новых). Удаление объекта чистит `managedBuildingIds` и закрывает сессии. |
| AC3 | PASS | `scopeBuildingIds` в `computePointScope` (сессия, токен, бот, печать, приглашения), `loadBuildingContext`, `listPersonBuildings`, `loadManagerPointScope`, «Доступ и права», `account-roles.server.ts`. Тест `office-managed.test.ts`: pointScope = его объекты, «Вся организация» недоступна, работа — офис. |
| AC4 | PASS | `filterRecipientsByPlace` дочитывает `managedBuildingIds` людей офиса; выборки уведомлений (telegram, expiry, journals, температура, tasksflow, weekly-digest, compliance) берут поле. Тест: события своих объектов — да, чужих и сводка компании — нет. |
| AC5 | PASS | «Офис → Руководство»: «Руководит: …»; «Сотрудники»: пилюля «Офис · …», фильтр объекта показывает руководителей из офиса; страница объекта: «Руководят из офиса: …». |
| AC6 | PASS | ru/en/uz + `i18n:types`; `i18n:check` 108/108 (на LF-копии, см. ниже); `typecheck` — 0 ошибок; eslint по изменённым файлам — 0 ошибок (2 старых предупреждения в нетронутых строках). «Что нового» — заметка. |

## Полный прогон (`test:gate`, эскалация из-за schema.prisma)

pass=9149, fail=28 (`raw/test-gate-full.txt`). Разбор:
- 6 — `users/[id]/route.test.ts`: подмена модулей не знала новых импортов → тест обновлён, 9/9.
- остальные 22 — окружение Windows-worktree (CRLF в рабочей копии, регулярки ждут `\n`; i18n-файлы переключались во время прогона). Перезапуск тех же 12 файлов на LF-копии: 62/64, остались `indexnow.test.ts` (сетевой ключ) и `autofill-clips.test.ts` (план публикаций по дате) — не связаны с задачей, файлы не тронуты (`raw/gate-failures-rerun-lf.txt`).

Локальный стенд с БД не поднимался: проверка — тесты чистых функций и маршрута, рендер компонента, типы.
