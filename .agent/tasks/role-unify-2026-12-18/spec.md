# «Роль» — единая логика прав (решения владельца 2026-12-18) — frozen spec

Status: FROZEN before implementation (2026-12-18). Amended once, before Phase 2 started: AC18.

## Source

Open questions from `role-smoke-audit-2026-12-17/evidence.md`, owner answers:

1. «Перепроверь что набора прав нет, есть Роль.» — the UI calls the permission preset
   «Роль» (`staffManagement.access.presetTitle`). The map found three more parallel rights
   systems: `User.role` derived from the job position (read by pages, ~260 role checks,
   43 manager queries, bots, API keys), the flag «Разрешение менять настройки»
   (`canManageSettings`, 51 readers) and the «Права доступа» page (`/settings/permissions`,
   ~40 toggles, 4 of them enforced). Decision: **«Роль» decides everything**; the other
   systems follow it or go away.
2. Head chef in settings — at our discretion.
3. «Авто» position may finalize before ACL migration — **keep** (no change).
4. «ок» — controls the server refuses must not be shown.
5. «Исправь чтобы была везде единая логика по мессенджерам, сделай по ролям» — every
   channel (web, Telegram bot, Mini App, MAX, REST/MCP keys, QR/kiosk/task-fill, external
   token) resolves membership and rights with the same rule, by «Роль».

Inputs: workflow `role-unify-map` (5 readers + critic, claims checked against code),
full output in `raw/map.json`.

Delivery: three PRs from `claude/gracious-pascal-cw70jw`, each merged to master before the
next starts (the branch restarts from master). Each PR carries its own evidence section.

## Definitions

- **Роль** = effective preset: explicit `User.permissionPreset`, otherwise «По должности»
  (auto).
- **roleForPreset** (pure): `admin → manager`, `head_chef → head_chef`, `waiter → waiter`,
  `cook | seller | cashier | cleaner | control_group | observer →` the current role if it is
  `cook` or `waiter`, else `cook`; `null` (auto) → with a position:
  `clampGrantedRole(actor, roleForPositionCategory(currentRole, categoryKey))`, without a
  position: the current role.
- **Администратор** (org admin) = ROOT, impersonating ROOT, edit-level partner in the client
  org, or `hasCapability(admin.full)` and not read-only.
- **Read-only viewer** = observer, control group, view-level partner (never ROOT).

## Phase 1 — PR «Роль» (decision 1)

### AC1 — Pure rules
- `roleForPreset`, `autoRoleFor` (role «По должности» would give) and `autoPresetFor` in
  `src/lib/staff-preset-change.ts`, unit-tested for 9 presets × manager / head_chef / cook /
  waiter and auto with management / staff / no position, incl. the head-chef clamp.

### AC2 — Changing «Роль» writes the role through
- `decidePresetChange` returns `nextRole`; `SELF_LOCKOUT` and `effective` use `nextRole`;
  new refusal `MANAGER_GRANT` (403, `MANAGER_ROLE_GRANT_ERROR`) when `nextRole` is manager,
  the target is not manager and `!canGrantManagerRole(actor)`; `managementLossRefusal`
  applies (self / account owner cannot leave management).
- `POST /api/staff/[id]/preset` writes `permissionPreset`, `role` (when it changes) and
  `canManageSettings = false` in one update; control group, like observer, gets
  `qrAccess = false` (back on when leaving); audit log records role from/to; the person's
  `sessionVersion` is bumped when the role changed and the target is not the actor;
  ACL cache invalidated.
- Error texts say «роль», not «набор прав».

### AC3 — Other writers of `User.role` keep «Роль»
- `PUT /api/users/[id]`: a position change does not change the role of a person with an
  explicit «Роль»; an explicit `role` in the body clears the explicit «Роль».
- ROOT employee editor: a role change clears the explicit «Роль».
- ROOT ownership transfer (`root-ownership.server.ts`): the new account owner loses an
  explicit non-admin «Роль».

### AC4 — «Разрешение менять настройки» folds into «Администратор»
- The checkbox disappears from the add / edit staff dialogs; `POST /api/staff` and
  `PUT /api/users/[id]` no longer set `canManageSettings = true`.
- Existing holders are migrated by AC7. Readers of the flag keep working (flag false,
  role manager).

### AC5 — The «Роли» matrix cannot hand out «Администратор»
- `hasCapability` and `presetCapabilitiesFor` ignore `admin.full` for non-admin presets
  (`presetCapabilitiesFor` also applies the observer exception); the role-presets PUT strips
  it; the matrix row is locked in the UI.

### AC6 — «По должности» shows what it gives
- `GET /api/users/[id]/access`, the access overview and control-group screens compute the
  auto hint with `autoPresetFor` (position category), not from the stored role.

### AC7 — One-shot data normalization
- `prisma/seed-role-from-preset-2026-12.ts` + pure planner `src/lib/role-preset-sync.ts`
  (tested), key `once:role-from-preset:v1`, `--dry-run` then real run in
  `scripts/deploy/run.sh` (timeout, `|| echo warn`).
- Rules: flag holder → «Администратор» (explicit `admin` unless the position is
  management), flag off; flag holder with an explicit non-admin «Роль» → flag off, role from
  «Роль»; explicit «Роль» whose role differs → role from «Роль»; control group →
  `qrAccess = false`; strip `admin.full` from non-admin keys of
  `Organization.presetCapabilitiesJson`.
- Guards: never demote an account owner, never leave an organization without an active
  manager — reset «Роль» to auto instead. Changed people get `sessionVersion + 1`.
- Per organization an audit log entry with ids and previous values; the log prints counts
  only.

### AC8 — Read-only people are not default responsibles
- Default responsible pickers (journal documents, autofill, journal page) skip observers and
  control group.

### AC9 — Wording
- ru / en / uz: «набор (прав)» / "set" / "to'plam" → «роль» / "role" / "rol" in staff access,
  control group and role-presets texts; demote warning and `MANAGER_GRANT` refusal have
  their own texts; KB article updated; `npm run i18n:types`.

## Phase 2 — PR «Мессенджеры и ключи» (decision 5)

### AC10 — One membership rule
- Pure `decideOrgMembership` in `src/lib/organization-access.ts`: home → ok; member row and
  (`organization.kind === "directory"` or home role is management) → ok (role «owner», HOME
  «Роль» kept); otherwise refused. `assertOrgMembership`, `listAccessibleOrganizations`
  (switcher, active organization, tablet setup, network, MAX list) and the session callback
  use it.

### AC11 — REST / MCP keys
- Membership via AC10 (403 when refused); the home «Роль» is kept; `ctx.actor` carries it;
  `canManage` = manages the workspace and not read-only; staff-writing tools refuse
  read-only people.

### AC12 — MAX
- `maxContext` uses AC10 (falls back to home), keeps the home «Роль» (no forced `admin`);
  manager menu = manages workspace or control group (reminders) and not observer;
  MAX settings = Администратор; filling requires not read-only and `canWriteJournal` at save;
  invites go through `decideStaffTargetAction`.

### AC13 — Telegram bot and Mini App
- One user lookup (active, not archived); manager screen, commands, ППК and shift buttons by
  «Роль» (`hasCapability` / manages workspace / not read-only), not by «Права доступа» or
  raw DB role; Mini App mode from `resolveMiniRole` only.

### AC14 — Channels without a session
- QR / kiosk forms refuse read-only people; task-fill checks the row employee (active, not
  archived, not read-only); the external token default employee is active, not archived,
  not ROOT, not read-only; Telegram management recipients exclude archived people.

### AC15 — «Права доступа» retires
- Enforced codes move to «Роль»: `settings.permissions` → Администратор (access, hierarchy,
  control group, overview, nav); `journals.fill` → not read-only (+ journal ACL);
  `integrations.manage` → Администратор; manager-like permissions → «Роль».
- `/settings/permissions` redirects to `/settings/access`; the master-cabinet access card
  moves there; `PUT /api/organizations/permissions` answers 410; the «Права на настройки»
  card and nav entry go away.

### AC18 — Alerts reach management in every channel (amendment, added 2026-12-18 before Phase 2 starts)

Source: the surface review (`feature-ideas-2026-12-18`, not in git) and a code re-check. Decision 5
asks for one messenger logic; today the operational alerts (`notifyOrganization`) skip MAX, skip
management that belongs to the organization through `OrganizationMember`, and urgent alerts wait for
quiet hours. The role list itself is right (a list starting with `owner` already expands to all
management), so only the following changes.
- Recipients: active, not archived, not read-only management of the organization by the AC10 rule —
  home people and members by membership; place filter (`filterRecipientsByPlace`) and
  `notificationPrefs` as today.
- Channels: Telegram, app push and **MAX** (`MaxIdentity.privateChatId`) for every recipient who has
  them; a person with only MAX gets the alert. Quiet hours and «Отложить» apply the same way on every
  channel.
- Urgent kinds (temperature, deviations, IoT violation) are passed as `delivery.kind` from
  `notifyOrganization`, `notifyResponsible` and IoT CAPA, so neither quiet hours nor «Отложить» hold
  them back.
- Notification settings (`/api/notifications/preferences`, settings page) open for a person with any
  connected channel (Telegram, MAX or app push), not only Telegram.
- Unit tests: recipient selection (membership, archived, read-only), MAX delivery, urgent kind not
  deferred.

## Phase 3 — PR «Шеф в настройках и лишние кнопки» (decisions 2 and 4)

### AC16 — Two settings tiers (decision 2)
- `canAdministerOrganization` (Администратор) guards organization-level settings: identity
  and badge, deletion, billing and payments, organization API key and the staff-key toggle,
  integration credentials, webhooks, calendar token, backups and exports, partner /
  consultant / master cabinets, creating and deleting points.
- Operational settings (journals, responsibles, pipelines, checklists, flow, task
  visibility, staff below manager rank, areas, equipment, products) are open to the head
  chef (manages workspace).
- Pages, menu and settings cards follow the same tiers (menu rule = page guard).

### AC17 — Controls the server refuses are hidden (decision 4)
- `canManageWorkspace` excludes all read-only viewers; `decideStaffTargetAction` refuses a
  view-level partner.
- Staff page: per-person `allowed.{edit, access, deactivate}` from `decideStaffTargetAction`
  hides refused buttons (edit, Telegram, phone sign-in, PIN, QR, access, archive, delete,
  restore, PIN approval, dismissal); manager grant controls only for those who may grant.
- Cabinet: «Завершите регистрацию» only for Администратор; header point / plan controls
  only for those who manage; one read-only banner (observer, control group) in the web and
  mobile shells; «Добавить запись» only with journal write access; Mercury «Принять»,
  orders cancel, tablet setup, AI period report and ideas follow the server rule.

## Checks (every phase)

- `npm run typecheck`, `npm run test:gate` (full suite allowed to escalate), eslint on
  changed files, `npm run i18n:types` clean.
- Live checks on the local smoke DB for the affected roles; screenshots for UI phases.
- Fresh verification pass; `evidence.md` / `evidence.json` per phase.

## Out of scope

- Decision 3 (kept). Trial lock on QR fill, ROOT org switching in MAX, raw-role values in
  non-NextAuth sign-in routes — recorded as follow-ups.
