# «Доступ к QR» for every employee; journals come from the position

Frozen 2026-12-15, before implementation. Base: `origin/master` 5446113b3.

Original request (owner, item 4 of a list):

> 4. По умолчанию когда создаём или редактируем сотрудников, Должно быть доступ к QR
> тумблер по умолчанию включен. Доступные журналы настраиваются в должности и ссылку
> дать на настройку должности сразу чтобы быстро посмотреть.
> при создании должности должны быть выбраны по умолчанию журналы гигиенический и
> медкнижка, с кнопками выбрать всё убрать и тд.
> Убрать в открытие доступа доступа к журналам, там по умолчанию тумплер Доступ к QR
> включен у всех.

The owner approved the proposed design: «Сделай как придумал, чтобы логично и понятно
для человека было».

## Interpretation

- «Доступ к QR» is a new per-employee switch (`User.qrAccess`, default on, so every
  existing employee keeps QR). Off = the person is not offered in «Кто вы?» on journal
  QR codes, equipment / room / UV-lamp stickers and the shared tablet, and the server
  refuses QR fills, PIN passes and tablet unlocks for them. Everything else (cabinet,
  Telegram, personal QR login, PPK acknowledgement, being a subject of the hygiene
  admission) is unchanged.
- An employee's journals are the journals of their position. Positions get a journal
  picker (search, «Выбрать все», «Снять все»); a new position starts with
  «Гигиенический журнал» and «Медицинские книжки» ticked (commission: none).
- Saving a position's journals gives exactly those journals to the people on it;
  moving a person to another position gives them that position's journals.
- The employee windows show the position's journals with a «Настроить» link straight
  to that position's window. The «Настройка доступа» window loses the journal block.

## Acceptance criteria

- AC1 Data. `User.qrAccess Boolean @default(true)` exists in `prisma/schema.prisma`;
  no backfill is needed (existing rows get `true`). `POST /api/staff` accepts optional
  `qrAccess` (default true); `PUT /api/users/[id]` accepts optional `qrAccess` (same
  management/scope rules as the other fields).
- AC2 Add employee window («Добавить сотрудника», step 2). Shows a «Доступ к QR» switch,
  on by default, sent as `qrAccess`. Under the position select there is a line with the
  selected position's journals (names, «и ещё N» after a few) and «Настроить», which opens
  `/settings/positions?edit=<positionId>`; for a position without journals the line says
  that its people see all journals; nothing for a commission position. «Настроить» is
  shown only to people who may edit positions.
- AC3 Edit employee window. Same «Доступ к QR» switch showing the current value and
  saved through `PUT /api/users/[id]`; the same position-journals line follows the
  position select (also for a position picked but not saved yet).
- AC4 «Настройка доступа» window. No «Доступ к журналам» block and no ACL `PUT
  /api/users/[id]/access` on save. A «Доступ к QR» switch sits with the browser and
  Telegram switches, showing the current value (on for everyone by default) and saved
  via `PUT /api/users/[id]` only when changed. The position-journals line with
  «Настроить» is shown instead of the journal block. `GET /api/users/[id]/access`
  returns `user.qrAccess` and the position (id, name, category, journal codes).
- AC5 Position window. In «Настройки → Должности» (create and edit) and in the staff
  page's position window, a journal picker: search, «Выбрать все», «Снять все», the org's
  enabled journals only. Create: hygiene + med_books pre-ticked (commission: none, and
  switching the category to commission clears them / back to staff restores them only if
  the user had not touched the list). Edit: the position's current journals; a position
  never configured opens empty with a note that its people currently see all journals;
  saving a change from some journals to none is refused with a clear message.
  `/settings/positions?edit=<id>` opens that position's window on load. Each row on the
  positions page shows how many journals it has.
- AC6 Server defaults and validation. `createJobPosition` without explicit codes gives
  a new position `hygiene` + `med_books` (only those enabled in the org; none for
  `commission`) — this covers the add-employee inline position, the positions page and
  the timesheet import. `POST /api/positions` and `PATCH /api/positions/[id]` accept
  optional `journalCodes` (known catalog codes only, 400 otherwise); PATCH refuses an
  empty list for a position that has journals. Both return the position's codes.
- AC7 Propagation. Saving a position's journals (PATCH with `journalCodes`, and the
  existing matrix `PUT /api/settings/positions/[id]/journals`) with a non-empty set
  makes every non-root user of that position strict (`journalAccessMigrated = true`)
  with exactly those journals (`canRead`/`canWrite` true, an existing `canFinalize`
  kept), and invalidates their ACL cache. An empty set leaves people untouched.
  Changing a person's position in `PUT /api/users/[id]` gives them the new position's
  journals the same way; a position without journals puts them back to «sees all»
  (`journalAccessMigrated = false`, rows removed). The template-side distribution page
  and onboarding apply keep their current behaviour.
- AC8 QR enforcement. Users with `qrAccess = false` are not listed in: journal QR «Кто
  вы?» (`/journal-fill`), equipment / room / UV-lamp sticker pages, the shared-tablet
  roster, offline packs. The server refuses them (403, `equipmentFill.errors.qrAccessOff`,
  translated) for: journal QR submit, object sticker saves (equipment, fryer, UV, room),
  the object PIN pass, PIN-request from a sticker, tablet unlock. In auth mode a QR-off
  session user gets the same message instead of the form. Unchanged on purpose: hygiene
  admission subjects and the missing-admission cron, personal QR login, kiosk inspection
  and unlink, PPK PIN acknowledgement, offline envelopes already recorded.
- AC9 Task routing safety. Creating or configuring a position with hygiene / med_books
  does not take those journals' tasks from people who were getting them: for `hygiene`
  and `med_books` only, users with `journalAccessMigrated = false` whose position has no
  journal rows (or who have no position) stay eligible in `getEligibleEmployees` and
  `getEligibleEmployeesForJournal`. Other journals route as before.
- AC10 Texts and design. Every new visible string is in `ru`, `en`, `uz` and
  `message-contract.d.ts` is regenerated (`npm run i18n:types`). New UI uses fills, not
  box borders, the single accent, works in both themes; switches reuse the existing
  `Switch` row look of the access window. The «Как дать доступ» help after adding an
  employee and the access page's journals card no longer say journals are chosen per
  person. Staff rows show a small «QR выключен» mark for people with QR off.
- AC11 Checks. `npm run typecheck` passes; `npm run test:gate` passes (full suite —
  schema change); new unit tests cover: default codes for a new position, propagation
  plan (who gets what), the routing exception, the QR actor refusal, the position
  journals summary text.
- AC12 Delivery. One PR from `claude/exciting-goldberg-ubn24e` with `origin/master`
  merged in; the PR says the deploy adds the column `User.qrAccess` (default true) via
  `prisma db push`; squash-merged into `master` once green.

## Constraints and non-goals

- No change to `src/lib/journal-acl.ts` semantics (management/root bypass, unmigrated
  sees all).
- The per-person page `/settings/journal-access` stays as it is; a later position save
  overrides what was set there for people of that position.
- The template-side distribution (`/api/settings/journals/[code]/distribution`, «[] =
  всем») and onboarding apply do not propagate to people.
- Positions created by system paths other than `createJobPosition` (org creation,
  templates, demo, directory exchange, onboarding) keep their behaviour.
- Personal QR login (`/api/q/login`) is a cabinet login, not a QR fill: not affected.

## Verification plan

- Unit tests (node:test) for the pure helpers; `npm run typecheck`; `npm run test:gate`.
- Local Postgres + `next dev`: screenshots of the add / edit / access windows and the
  position window (light and dark), API checks of propagation and QR refusal.
- Evidence in `evidence.md` / `evidence.json` / `raw/`; a fresh verification pass.
