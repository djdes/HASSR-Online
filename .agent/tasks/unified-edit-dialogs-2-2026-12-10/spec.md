# Spec — unified edit dialogs, part 2 (frozen 2026-12-10)

Owner request: «Сделай все и в прод» — the 8 follow-ups proposed after PR #469
(audit `.agent/tasks/unified-edit-dialogs-2026-12-09/audit.md`, rows E1–E13).
Delivery: squash-merge into `master` (deploys).

Canonical windows (unchanged names): `StaffAddFlowDialog` / `StaffEditEmployeeDialog`
(staff), `EquipmentDialog` (settings), `RoomEditorDialog`, `PointHeadDialog`,
`CommissionDialog`.

## AC1 — one employee window everywhere
- AC1.1 Object page, block «Сотрудники объекта»: every staff tile is a link that opens
  the Staff page employee window (`StaffEditEmployeeDialog` via `?edit=<id>`), with the
  header kept on this object (`?place=<pointId>`).
- AC1.2 «Объекты» list card: the inline checkbox editor of object staff is gone. Names
  open the same employee window; «Добавить сотрудника» opens the Staff add window with
  this object preselected (same link as the object page); «Все сотрудники объекта»
  links to Staff filtered by the object.
- AC1.3 Hygiene and health journals: adding a *new* person from «Добавить сотрудника»
  opens `StaffAddFlowDialog` (the Staff window); the created person is added to the
  document. `QuickAddEmployee` is deleted. `StaffAddFlowDialog.onCreated` reports the
  new user id. Journal pages of these two journals receive the `staffManagement`
  messages.

## AC2 — cold-equipment journal edits the unit with the equipment card
- AC2.1 In the cold-equipment journal a row linked to a directory unit
  (`sourceEquipmentId` that exists) has its name and norms edited by the canonical
  `EquipmentDialog`, opened from the journal row window; the journal window keeps only
  document settings (reading mode, delete, add from directory).
- AC2.2 Saving the card updates the unit and every active cold document row linked to
  it — norms *and name* (`applyEquipmentNormToColdConfig` also syncs the name).
- AC2.3 The card in the journal gets its data from one server helper/endpoint
  (`GET /api/equipment/[id]/editor`), scoped to the org and the user's points.

## AC3 — Area ↔ Room stay in sync, one creation path
- AC3.1 `PUT /api/areas/[id]` renaming an area renames its mirror room (same building,
  normalized name) unless the building already has a room with the new name.
- AC3.2 `DELETE /api/areas/[id]` also deletes its mirror room.
- AC3.3 `POST /api/settings/buildings/[id]/copy-rooms` creates mirror areas like
  `POST /api/settings/rooms` (best effort).
- AC3.4 `POST /api/settings/rooms` treats a same-name room with different case as a
  duplicate (409).
- AC3.5 Onboarding «Оборудование» step creates places the way the object wizard does:
  with a point chosen it finds/creates a *room* (`POST /api/settings/rooms`) and posts
  equipment with `roomId`; only without any point it falls back to an area.

## AC4 — climate journal: no legacy room window
- AC4.1 The legacy `RoomDialog` of the climate journal is removed. A legacy row (no
  live `roomId`) is linked to a directory room on open (existing room of the point with
  that name, or a new room created with the row's norms) and then edited in
  `RoomEditorDialog focus="climate"`.
- AC4.2 Removing a room from the climate journal stays possible from the room window
  path (turning climate control off) or the existing row delete action.

## AC5 — room card: move to another object; no workshop description
- AC5.1 `RoomEditorDialog` (saved rooms, not wizard drafts) offers «Перенести в другой
  объект» when the user sees more than one object; `PATCH /api/settings/rooms/[id]`
  accepts `buildingId` (org + point scope checked, 409 on a same-name room there) and
  moves the mirror area (with its equipment) to the new object.
- AC5.2 The workshop description is gone from the UI: no «Описание» column on
  `/settings/areas`, no description field in `AreaDialog` (DB column and API stay for
  directory exchange).

## AC6 — object wizard keeps its draft and lets copied rooms be tuned
- AC6.1 The wizard saves its state to `sessionStorage` (key per organization) as soon as
  something is entered; on return it offers «Продолжить» / «Начать заново»; the draft is
  cleared once the object is created.
- AC6.2 In «Как в другом объекте» every copied room has the settings icon; the room card
  opens with the donor's settings (without QR fillers, which are not copied); changes are
  applied with `PATCH /api/settings/rooms/[id]` after the copy.

## AC7 — guard test
- AC7.1 A test lists, per endpoint family (equipment, rooms, areas, object head,
  commission members), the only client files allowed to write to it; a new component
  that writes there fails the test.

## AC8 — cleanup
- AC8.1 Dead dialogs deleted: `settings/edit-user-dialog.tsx`, `settings/invite-user-dialog.tsx`,
  `settings/bulk-staff-import.tsx`, `settings/onboarding-wizard.tsx` (+ `QuickAddEmployee`).
- AC8.2 «Датчик подключён» uses one helper on the object page and on «Оборудование»
  (Smart Life binding, Tuya id, or a temperature mapping).
- AC8.3 Tests no longer rewrite PDFs in `.agent/tasks/english-version-1375e736/raw`
  unless `CAPTURE_ENGLISH_VERSION_PDF=1`.

## Checks
`npm run typecheck`, `npm run test:gate` (auto-escalation allowed), eslint on changed
files, targeted tests, browser check on the local app, i18n in ru/en/uz +
`npm run i18n:types`.

## Out of scope (recorded)
- Dashboard «Заполните профиль» staff step keeps its 2-field form (onboarding nudge).
- Cold journal «датчик» badge keeps its autofill meaning (Tuya / mapping).
