# One window per action: commission, rooms/workshops, equipment, objects

Frozen 2026-12-09, before implementation. Base: `origin/master` 61f04d186.

Original request (owner, with three screenshots: «Сторонняя бракеражная комиссия»,
`/settings/users` column «Комиссия», object page with block 6 «УФ-лампы и установки»):

> Если из сотрудников нажать создать комиссию то окно одно, а если из бракеражного то
> другое, должно быть и там и там как в бракеражном с возможностью добавить из
> сотрудников или нового человека. А так же в сотрудниках в колонке Комиссия не должно
> быть возможность добавить должность. Поищи детально и глубоко ещё похожие проблемы,
> где один и тот же функционал отображается в всплывашках по-разному, нужно чтобы
> вызывались одни и те же всплывашки с правильным по логике функционалом.
> В объектах можно настроить цеха и помещения, а в помещениях (`/settings/areas`) нет —
> нужно чтобы вызывалась сразу настройка полная. При создании объекта — иконку
> редактирования или настройки, чтобы можно было вносить подробнее сразу цеха,
> помещения и оборудование. Вкладки сотрудники, журналы, цеха и помещения, оборудование
> должны вызывать одинаковые всплывашки. «УФ-лампы и установки» в объекте — скрыть,
> лампы — в оборудовании: блоков не 7, а 6.

Interpretation: reuse the existing canonical dialogs instead of second, poorer copies.
Canonical windows: `CommissionDialog` (commission), `RoomEditorDialog` (a room / workshop:
name, kind, cleaning, responsibles, climate), `EquipmentDialog` (equipment, incl. UV lamps).
No schema changes, no API contract break; data stays where it is (`Room` ↔ `Area`
name mirror is kept).

## Acceptance criteria

- AC1 Commission from staff. On `/settings/users`, column «Комиссия»: there is no
  «+ Должность» button; «Добавить» (in a position and the quick «+» in its header)
  opens `CommissionDialog` — the same window as in the brakerage journal, with
  «Добавить из сотрудников» and «Новый человек» (PIN). When both commission journals
  are on, the window lets the manager pick which journal's composition to edit. After
  saving or adding a person the staff list refreshes. The system position in this
  column has no rename pencil, and the generic «Добавить сотрудника» flow no longer
  offers commission positions (a member made there would have no PIN and no place in
  the composition).
- AC2 Areas page = full room window. On `/settings/areas` the pencil of a workshop that
  has its room (same object, same name — the existing mirror) opens `RoomEditorDialog`,
  the same window as «Настроить» on the object page. Creating a workshop opens that full
  window for the new room right after creation. A workshop without an object (no room
  to mirror) keeps the short name/object window.
- AC3 Object page: 6 blocks. The block «УФ-лампы и установки» is gone; UV lamps are
  listed in «Оборудование» (with model and remaining resource), are added through
  «Добавить оборудование» (type «УФ-лампа»), and block «QR-наклейки и плакаты» is
  number 6. The page guide no longer says lamps are a separate block (ru/en/uz).
- AC4 Detailed setup while creating an object. In the object wizard
  (`/settings/buildings/new`) every selected room (typical or own) has a settings icon
  that opens the same `RoomEditorDialog`; in the summary every planned unit of
  equipment has a settings icon that opens the same `EquipmentDialog` (name, type,
  norms, serial number, lamp data; the room is the one chosen in the wizard). Settings
  entered there are applied when the object is created. Copying rooms from another
  object has no per-room icon (rooms are copied with their settings).
- AC5 Audit of other «same action, different window» places. Record every finding in
  `audit.md` (entity, windows, where opened, difference, decision). Fix the ones that
  are the same action with a poorer duplicate window by routing to the canonical
  window, within the staff / journals / rooms / equipment / objects surfaces; record
  deliberate exceptions with a reason.
- AC6 Quality. All visible text through translations in ru/en/uz in the same change,
  `npm run i18n:types` regenerated; classic design unchanged in spirit (no new
  borders on cards, one accent); `npm run typecheck` and `npm run test:changed` pass;
  new pure helpers have unit tests; evidence (`evidence.md`, `evidence.json`, raw
  outputs) recorded; a fresh verification pass on current files.
- AC7 Delivery. Branch `claude/sweet-meitner-hkbq4x` merged with fresh `origin/master`,
  PR green and mergeable, squash-merged per repo rules; PR text says what the deploy
  changes (no schema change).

## Verification

Read the current code paths for each AC, run typecheck/test:changed, unit tests for
the new helpers, render-level checks where a test harness exists, inspect the diff for
untranslated strings. Record verdict per AC in `evidence.json`.
