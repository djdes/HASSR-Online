# Audit: same action, different windows (AC5)

Scope: the staff, journals, rooms/workshops, equipment and objects pages. A finding is a
place where one action on one entity opens a different (usually poorer) window than the
canonical one.

Canonical windows:
- commission → `CommissionDialog` (`src/components/journals/commission-dialog.tsx`)
- room / workshop → `RoomEditorDialog` (`src/components/cleaning/room-editor-dialog.tsx`)
- equipment, UV lamps included → `EquipmentDialog` (`src/components/settings/equipment-dialog.tsx`)
- employee → `StaffAddFlowDialog` / `StaffEditEmployeeDialog`
- object header → `PointHeadDialog` (new, `src/components/settings/point-head-dialog.tsx`)

## Fixed in this change

| # | Entity, action | Before | After |
|---|---|---|---|
| F1 | Commission, add a member from `/settings/users` | Generic «Добавить сотрудника» flow: no PIN, member not in the journal composition; «+ Должность» button in the column | `CommissionDialog`, the same window as in the brakerage journal (from staff / new person with PIN, a switch between the two commission journals when both are on). No «+ Должность», no rename pencil for the system position. Commission positions are removed from the generic add-employee flow (AC1). |
| F2 | Workshop, edit on `/settings/areas` | Short name/object/description window (`AreaDialog`) | The full room card `RoomEditorDialog` (same as «Настроить» on the object page) for every workshop that has its room. Creating a workshop opens this card for the new room. Workshops without an object keep `AreaDialog`, because they have no room to configure (AC2). |
| F3 | Room, add on the object page | Created only a name; the user then had to find «Настроить» | Opens `RoomEditorDialog` for the new room straight away, like the «Объекты» list card already did. |
| F4 | Object header (name, address, KPP, phone, journal name, sphere) | Inline form in the «Объекты» list card; a dialog on the object page | One `PointHeadDialog` in both places. Sphere is hidden for the office, as before. |
| F5 | UV lamps on the object page | A separate block 6 «УФ-лампы и установки» with its own list | One «Оборудование» list (a lamp row shows its model and remaining resource); the QR block is now number 6 (AC3). |
| F6 | Room and equipment while creating an object | No detailed setup: only names, quantities and the room | Settings icons in the wizard open `RoomEditorDialog` and `EquipmentDialog` in draft mode; drafts are applied when the object is created (AC4). |

## Recorded, not changed (exceptions and follow-ups)

| # | Place | Difference | Decision and reason |
|---|---|---|---|
| E1 | Cold-equipment journal, its own `EquipmentDialog` (`components/journals/cold-equipment-*`) | Edits the journal document's equipment list (columns, norms in the document config), not the `Equipment` record | Kept. Different entity: a document setting. A shared window would rewrite the reference record from a journal page. Follow-up: a «Изменить в справочнике» link. |
| E2 | `EquipmentDirectoryField` inline add (journal dialogs) | Adds a unit by name in place | Kept. Quick capture inside a journal entry; the full card stays on the object page. |
| E3 | UV journal `UvSpecEditDialog` / `UvRuntimeSettingsDialog` | Edit the journal's lamp spec and runtime settings | Kept. They edit document config, not `Equipment`; lamp resource is in `EquipmentDialog`. |
| E4 | `QuickAddEmployee` in health / hygiene journals | Name + position only | Kept. Adds a journal-roster person in seconds; the full staff card is in «Сотрудники». Follow-up candidate. |
| E5 | Climate journal legacy `RoomDialog` | Name + norms only | Kept for now: documents created before the room directory. New rooms already go through `RoomEditorDialog` (focus «climate»). Follow-up: migrate. |
| E6 | `RoomDirectoryPickerDialog` | Picks rooms from the directory | Not a duplicate: selection, not editing. |
| E7 | Onboarding `SetupEquipmentStep` creates an `Area`; the object wizard creates `Room`s | Two creation paths | Kept: both end in the same Room ↔ Area mirror. Follow-up: one path. |
| E8 | Deleting or renaming an `Area` | Does not sync to its `Room` (the reverse does) | Kept: out of scope (data sync, not a window). Follow-up. |
| E9 | Workshops with a room on `/settings/areas` | The full card has no description field and no «move to another object» | Accepted trade-off of F2: the object of a room is changed on the object page; description is rarely used. Loose workshops keep `AreaDialog`. |
| E10 | `sensorConnected` | Computed differently on the object page and on `/settings/equipment` | Display only; follow-up. |
| E11 | «Объекты» list card staff checkboxes | Inline staff assignment in the card; the object page shows staff tiles | Kept: bulk assignment in the list is a separate task. Follow-up: open the employee card (`StaffEditEmployeeDialog`) from a staff tile on the object page. |
| E12 | Dead code: `settings/edit-user-dialog.tsx`, `invite-user-dialog.tsx`, `bulk-staff-import.tsx`, `onboarding-wizard.tsx` | Old windows, not rendered anywhere | Not touched in this change (no behaviour); listed for a cleanup PR. |
| E13 | `StaffEditPositionDialog` | Has no «Комиссия» category | Avoided instead of changed: the commission position has no pencil, and the selection bar's «Изменить» opens the employee card for it. |
