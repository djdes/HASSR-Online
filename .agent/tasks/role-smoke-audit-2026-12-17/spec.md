# Role smoke audit 2026-12-17 — frozen spec

Status: FROZEN before implementation (2026-12-17).

## Source

Owner request: «перепроверь проблемы с ролями на смоук тестах делай скрины и думай
где чего не так, весь сайт все журналы вся логика, ревью и тд».

Inputs:
- local smoke DB seeded with every role and preset (`raw/seed-roles.ts`, `raw/seed.json`);
- HTTP crawl of every cabinet page per account (`raw/crawl-http.cjs`, `raw/crawl.json`);
- code review of role logic by 8 finders + adversarial verifiers (workflow `role-access-review`).

Only findings that a verifier CONFIRMED from code are in scope. Design questions that need
the owner's decision (preset vs role split-brain, what a head chef may do in settings,
finalize rights of «авто»-position employees before migration) are listed in
`evidence.md` as open questions and are NOT changed here.

## Acceptance criteria

### AC1 — A deactivated or archived person loses the session

- `isSessionVersionCurrent` (used by `getServerSession` and the NextAuth session callback)
  returns `false` for a user with `isActive = false` or `archivedAt != null`, so pages
  redirect to login and API routes answer 401 on the next request.
- The NextAuth password provider and the Telegram provider refuse an archived user
  (`archivedAt != null`), like `verifyEmailPassword` already does.
- Pure decision `sessionUserBlocked(row)` covered by a unit test.

### AC2 — Archiving, dismissing, deleting and deactivating end sessions at once

`POST /api/staff/[id]/archive`, `POST /api/staff/schedules/dismissals`,
`DELETE /api/users/[id]` and `PUT /api/users/[id]` with `isActive: false` bump the
person's `sessionVersion` (in-process cache refreshed immediately).

### AC3 — A Telegram invite does not bring an archived person back

`/start inv_…` for a user with `archivedAt != null` replies with a new localized error
(`telegram.bot.errors.inviteArchived`, ru/en/uz) and does not set `isActive = true`.

### AC4 — Membership in another organization follows the home role

In the session callback an `OrganizationMember` row makes the person management
(`role = "owner"`) in the other organization only while their home role is management
(`isManagementRole(token.role)`); otherwise they are returned to the home organization,
as when the membership is gone.

### AC5 — Nobody manages a colleague above their rank or the account owner

New pure rule `decideStaffTargetAction(actor, target, kind)` (`src/lib/staff-target-guard.ts`)
and server wrapper `staffTargetRefusal(session, targetId, kind)`:

- ROOT, a platform admin acting in the cabinet and a partner in the client cabinet: allowed;
- observer and control-group actors: refused (they only look; also covers reading PINs);
- target ROOT: refused; self: allowed;
- target is the account owner (`Account.ownerUserId`): only themselves for kinds
  `access` (login/password, Telegram invite/unlink, pair link, personal QR, QR PIN) and
  `deactivate` (archive, dismissal, delete, `isActive: false`, preset change);
- target is manager-level (role manager/legacy owner or «Разрешение менять настройки»):
  only an actor who may grant the manager role (`canGrantManagerRole`), for every kind.

Applied in: `staff/[id]/credentials`, `invite-tg`, `unlink-tg`, `pair-token`,
`personal-qr` (GET/POST/DELETE), `qr-pin` (GET/POST), `archive` (POST/DELETE),
`preset` (POST), `users/[id]` (PUT: `edit`, or `deactivate` when `isActive: false`;
DELETE: `deactivate`), `staff/schedules/dismissals` (POST).

### AC6 — The join QR cannot make a stranger a manager

- `GET /api/join/[token]` lists staff positions only, plus the suggested position of the
  link when it is a management one.
- `POST /api/join/[token]` refuses a management position that is not the link's suggested
  position (400). A suggested management position gives `manager` only when the link's
  creator is active, not archived and may grant the manager role; otherwise `head_chef`.
- Pure helpers covered by unit tests.

### AC7 — Control group never writes outside its job

Central guard for `permissionPreset = control_group` (not ROOT, not elevated), mirroring
the observer guard: in `src/proxy.ts` (token claim) and in `getServerSession`
(fresh preset from the session callback). Mutating requests are refused with
403 `control_group_read_only`, except:
- the observer allowlist (own account, notifications, support, devices);
- `/api/verifications` (confirm/return done work), `/api/journal-task-claims/assign`
  (assign tasks), `/api/control-board/remind`, `/api/settings/inspector-tokens/email`,
  `/api/inspection/visits` (record an inspector visit).
Pure `evaluateControlGroupRequest` covered by a unit test.

### AC8 — Read-only people get no tasks; tasks go only to active people

- `decideTaskAssignment` refuses an observer target and an inactive or archived target.
- Daily obligations and journal routing skip control-group members like observers;
  `journal-eligible-employees` excludes both.

### AC9 — Journal ACL holes closed

- `/journals/[code]/new` renders `forbidden()` without write access to the journal.
- `/journals/traceability/[key]` and `GET /api/journals/traceability` list only entries of
  journals the person may read.
- `GET /api/search` lists only journals and documents the person may read.
- `POST /api/mini/attachments` with `entryId` requires write access to that entry's journal.

### AC10 — Settings holes closed

- `/api/settings/external-token` (GET/POST/DELETE) refuses control-group members.
- `POST /api/settings/organization/deletion` (schedule deletion) requires an actor who may
  grant the manager role (not a head chef).
- Journal guides API (`/api/settings/journal-guides…`) is company-only for a point manager
  (added to `COMPANY_ONLY_API_PREFIXES`), like its page.

### AC11 — Checks

`npm run typecheck` and `npm run test:gate` pass (the gate escalates to the full suite
because `src/lib/auth.ts` changes). New unit tests for AC1, AC5, AC6, AC7, AC8.

## Out of scope (documented, not changed)

Preset vs role split-brain (admin preset on a cook, cook preset on a manager),
head chef rights in settings (badge, API keys, «Разрешение менять настройки»),
finalize rights of «авто»-position employees before ACL migration, EDO/Mercury/vip-order
spend rules beyond AC7, verifications vs `ManagerScope`, bot menus.
