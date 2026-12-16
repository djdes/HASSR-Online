# Telegram access audit, «Наблюдатель» role, position journal checkboxes

Frozen 2026-12-16, before implementation. Base: `origin/master` edb5907fd.

Original request (owner):

> 1) Телеграмм проблема, проверить как выдаются людям как управляются и тд, не должно быть
> такого чтобы любой сотрдуник видел вообще все в принципе.
>
> 2) Для сотрудников нужно продуматт распределение ролей помимо должностей. Создать там
> наблюдатель без возможности изменений, c выбор список разделов сайта которые он видит
> наблюдает конкретный сотрудник или роль.
>
> 3) в настройках должностей сделать визуально чекбоксы у журналов включены (сейчас чекбоксы
> выключены это значит выдавать доступ что странно, сделай наоборот) если доступны и чекбокс
> отдельный автоматически выдавать доступ к журналам

The owner approved the proposed design: «Вариант а, остальное делай как предложил и в прод».
Option «а»: positions that were never configured (their people see all journals today) get
«Все журналы автоматически» — nobody loses access, the state becomes visible and editable.
Reading of item 2 (stated to the owner, not corrected): the list of sections is set for a
role as a whole or for a specific person.

## Findings that drive the design

- Telegram (bot, Mini App) has no access system of its own: it reuses the site's journal ACL
  (`src/lib/journal-acl.ts`). That ACL lets every non-management user with
  `journalAccessMigrated = false` see **all** journals. This happens when the position has no
  journals (empty checkboxes = «all»), when there is no position, and when position rows were
  written by journal-side screens / onboarding (they never update people).
- The journal document page and the entry page do not check read access (only the write
  check) — a document link from the bot opens for anyone in the org.
- Bot inline search lists every journal template (no ACL, no disabled filter).
- Bot manager commands gate on the DB role only (ignore the role preset) and list all staff
  (ignore the staff hierarchy, `ManagerScope`).
- `getAssignableJournalCodes` returns the scope's codes without intersecting them with the
  person's allowed journals (can widen access in `/api/mini/home`).
- `/mercury` (incoming vet documents) is open to any signed-in employee.
- A head chef can create an invite / edit a person with role «Управляющий» (role above own).

## Acceptance criteria

### Part 1 — journal access and Telegram

- AC1 Effective journals. `decideJournalAcl` / `getAllowedJournalCodes` follow, in order:
  ROOT → all; observer (new, Part 2) → read all, never write/finalize; control group → read
  all (unchanged); management session role → all (unchanged); personal list
  (`journalAccessMigrated = true`) → its rows (unchanged); otherwise the person **follows the
  position**:
  - position whose effective mode is «auto» → all journals, all operations (as today);
  - position with picked journals → exactly those, read + write, no finalize;
  - no position → `hygiene` + `med_books`, read + write, no finalize.
  Effective «auto» of a position = `JobPosition.journalsAuto ?? (position has no
  JobPositionJournalAccess rows)`. Pure helper with unit tests; `loadAcl` loads the position
  mode and codes in the same cached entry.
- AC2 Document and entry pages. `/journals/[code]/documents/[docId]` and
  `/journals/[code]/[entryId]` answer «not found» (same as a foreign document) when the
  person has no read access to the journal (`hasJournalAccess`).
- AC3 Bot inline search shows only journals the person can read and that are enabled in the
  organization (ACL + disabled codes, like the bot journal list).
- AC4 Bot manager commands (`resolveManagerCommandContext`) answer only to ROOT or to a
  person with a management role or «Разрешение менять настройки» **and** the capability
  `staff.view` or `admin.full` (role preset with the org overrides). A manager restricted by
  preset (e.g. «Сотрудник», «Наблюдатель») gets «not authorized». People lists (`/staff`,
  `/who_late`, any other command that lists employees) are filtered by the person's staff
  hierarchy (`ManagerScope`, `filterSubordinates`) unless they have `admin.full`, on top of
  the existing point scope.
- AC5 `getAssignableJournalCodes(scope, allowed)` returns the intersection when both are
  set (never more than `allowed`).
- AC6 `/mercury` opens for management (`hasFullWorkspaceAccess`) and for people who can read
  at least one acceptance journal (`ACCEPTANCE_DOCUMENT_TEMPLATE_CODES`); others get the
  standard «no access» page (`forbidden()`).
- AC7 Role above one's own. Only a manager-level actor (ROOT, session role manager/owner,
  which includes «Разрешение менять настройки», partners and membership) may give the role
  «manager»: `POST /api/users/invite`, `POST /api/users/invite/tg` and `PUT /api/users/[id]`
  answer 403 to an explicit `role: "manager"` from a head chef; where the role is derived
  from a «Руководство» position (`PUT /api/users/[id]` position change, `POST /api/staff`),
  a head chef's choice gives the person the head chef role instead of manager. Pure helper
  with unit tests.

### Part 2 — roles and «Наблюдатель»

- AC8 Role. A new role preset `observer`, label «Наблюдатель», described as «Только смотрит:
  видит выбранные разделы, ничего не меняет и не заполняет». Default capabilities:
  `journals.view`, `staff.view`, `reports.view`, `stats.view`. It appears in the role picker
  of the «Настройка доступа» window and as a column on `/settings/role-presets`. In the UI the
  picker title «Набор прав» becomes «Роль» (all three locales).
- AC9 Sections data. `Organization.observerSections Json?` (null → default
  `["journals", "productionControl", "monitoring"]`) and `User.observerSections Json?`
  (null → as the role). Values are `NavSectionKey`s; unknown keys are dropped; an empty
  list is refused on save. A pure `resolveObserverSections(user, org)` gives the effective
  list.
- AC10 Sections UI. `/settings/role-presets` has a «Наблюдатель — разделы» card with a
  checkbox per menu section (labels from `navigation.shell.sections`), saved by
  `PUT /api/settings/role-presets/observer-sections` (`admin.full`). In the «Настройка
  доступа» window, when the role is «Наблюдатель», a «Разделы» block: «Как у роли» (shows the
  role's list) or «Свои» with checkboxes; saved through `POST /api/staff/[id]/preset` with an
  optional `sections: string[] | null`.
- AC11 Read-only everywhere. For an observer:
  - the session keeps `permissionPreset = "observer"`, reads as management
    (`session.user.role = "owner"`) and carries `observerSections`; the JWT carries the same
    claim for the proxy (refreshed with the other per-request claims);
  - every POST/PUT/PATCH/DELETE (API routes and page posts) is refused with 403
    `{ error: "Наблюдатель только смотрит — изменения недоступны", code: "observer_read_only" }`
    by `src/proxy.ts`, and the second layer in `src/lib/server-session.ts` gives such a
    request no session (fresh from the DB), except own-account endpoints: `/api/auth`,
    `/api/me`, `/api/profile/locale`, `/api/security`, `/api/webauthn`, `/api/notifications`,
    `/api/support`, `/api/feedback`, `/api/nps`, `/api/mini/session`, `/api/mini/login`,
    `/api/mini/link-telegram`, `/api/mini/link-telegram-phone`, `/api/mini/unlink-tg`;
  - journal ACL: read only (AC1), so the Telegram bot refuses edits as well;
  - not eligible for journal tasks: per-user daily obligations, `getEligibleEmployees` and
    `getEligibleEmployeesForJournal` skip observers;
  - QR: setting the role turns «Доступ к QR» off (`qrAccess = false`), leaving the role turns
    it back on; `PUT /api/users/[id]` cannot turn it on for an observer;
  - a cannot-assign-to-self rule already exists (self-lockout) and stays.
  Pure `evaluateObserverRequest` with unit tests.
- AC12 Sections enforced. Menu (`visibleNav`): sections outside the list are hidden, and menu
  items / tabs whose path belongs to a hidden section are hidden. Pages: the proxy redirects a
  page whose section (`sectionForPath`) is not in the list, and `/home`, to the first allowed
  section's home with `?denied=`; own pages `/settings/security` and `/settings/notifications`
  always open; pages without a section keep their own guards. The dashboard shows a strip
  «Режим наблюдателя: можно смотреть, менять нельзя».

### Part 3 — position journals

- AC13 Data. `JobPosition.journalsAuto Boolean?`; null = legacy, effective «auto» when the
  position has no journal rows. No backfill.
- AC14 Position window («Настройки → Должности» create/edit and the staff page's position
  window). Above the journal list a checkbox «Автоматически выдавать доступ ко всем журналам,
  включая новые». On: all journals are shown ticked and the list is locked. Turning it off:
  every journal stays ticked and the user unticks what is not needed; at least one must stay
  (else «Отметьте хотя бы один журнал или включите «Автоматически»»). A position with no
  journals opens with the checkbox on (option «а»). A new position starts with the checkbox
  off and «Гигиенический журнал» + «Медицинские книжки» ticked (unchanged); commission —
  unchanged (no journals block).
- AC15 Lists. Positions page row: «все журналы (авто)» for auto, otherwise «N журналов».
  The position line in the employee windows (`PositionJournalsSummary`): auto → «Все журналы,
  включая новые (автоматически)». The access page's journals card shows «все (авто)».
  `/settings/journals-by-position`: each row has an «Авто» toggle; an auto row shows every
  cell ticked and locked; an empty non-auto row cannot be saved.
- AC16 API. `POST /api/positions` and `PATCH /api/positions/[id]` accept optional
  `journalsAuto: boolean`; `PUT /api/settings/positions/[id]/journals` accepts optional
  `journalsAuto`. Responses carry the effective `journalsAuto` and `journalCodes`.
  - `journalsAuto: true` → flag set; the position's journal rows are kept as they are (task
    routing unchanged); every non-root person of the position follows the position again
    (`journalAccessMigrated = false`, personal rows removed except the checklist builder);
    ACL cache invalidated.
  - `journalsAuto: false` with codes (≥1) → flag cleared, rows = codes, people get exactly
    those (existing `writePositionJournals`).
  - `journalsAuto: false` without codes → allowed only if the position already has rows
    (keeps them); otherwise 400 `journals-required`. Empty codes without `journalsAuto:
    true` → 400 `journals-required` (the matrix no longer saves an empty row).
- AC17 No silent flip. Journal-side writers of position rows (`settings/journals/[code]/
  distribution`, `settings/journal-responsibles/[code]`, `.../apply-presets`,
  `onboarding/apply`) first freeze legacy positions of the org (`journalsAuto = no rows`
  where null), so adding a routing row never turns an «auto» position into «only this
  journal».
- AC18 New people. Employee-creation paths that bootstrap journal access from the position
  (`createStaffMember`, `join/[token]`, `staff/bulk`, `staff/import`, `users/invite`,
  `users/invite/tg`) treat an explicit «auto» position as no codes (the person follows the
  position, sees all). Moving a person to a position (`syncUserToPosition`): effective auto →
  follows the position; else exact grant of its rows.
- AC19 Texts. Strings that say «empty = all journals» are rewritten («Пока галочек нет,
  сотрудник видит журналы своей должности», etc.).

### Common

- AC20 Texts and design. Every new or changed visible string is in `ru`, `en`, `uz`;
  `npm run i18n:types` regenerated. New UI uses fills, not box borders, the single accent,
  works in light and dark themes.
- AC21 Checks. `npm run typecheck` passes; `npm run test:gate` passes (full suite — schema
  and `journal-acl.ts` change); new unit tests cover AC1, AC5, AC7, AC9, AC11, AC12 (nav
  filter), AC14 (dialog rules), AC16 (server rules).
- AC22 Delivery. One PR from `claude/cool-knuth-x33fyf` with `origin/master` merged in; the
  PR says the deploy adds three nullable columns via `prisma db push`
  (`JobPosition.journalsAuto`, `User.observerSections`, `Organization.observerSections`) and
  that people of positions configured from the journal side now see only those journals;
  squash-merged into `master` once green.

## Constraints and non-goals

- Task routing rules (`journal-routing.ts`, `positionJournalUserWhere`) are unchanged apart
  from skipping observers.
- GET API routes are not filtered by an observer's sections (they read org data like a
  manager); the Telegram bot is not section-filtered for observers (read-only journals).
- The head chef preset/role contradiction and «Руководство» category = manager role stay.
- `/settings/journal-access` (per-person matrix) keeps working; only its texts change.
- Positions created by system paths (org creation, templates, demo, directory exchange)
  keep `journalsAuto = null` (legacy derivation).

## Verification plan

- Unit tests (node:test) for the pure helpers; `npm run typecheck`; `npm run test:gate`.
- Local Postgres + `next dev`: screenshots of the position window (auto on/off), the matrix,
  the role-presets observer card, the access window with «Наблюдатель», an observer's menu
  and a refused write; API checks of ACL derivation and position auto toggling.
- Evidence in `evidence.md` / `evidence.json` / `raw/`; a fresh verification pass.
