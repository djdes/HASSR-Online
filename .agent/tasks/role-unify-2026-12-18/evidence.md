# Evidence — Phase 1 «Роль» (AC1–AC9)

Branch `claude/gracious-pascal-cw70jw`, base `origin/master` b3fe154f4.
Raw artifacts: `raw/unit-tests*.txt`, `raw/test-gate.log`, `raw/seed-run.log`,
`raw/seed-after.txt`, `raw/live-checks.log` / `.json`, `raw/access-*.png|txt`,
`raw/picker-demote-warning.png`, `raw/picker-warning.log` (png gitignored).
Verification round 1 found AC9 failing plus 4 problems, round 2 found AC8 failing on a second path
plus 4 regressions; all are fixed (`problems.md`), the sections below describe the current code.

## AC1 — Pure rules — PASS
- `src/lib/staff-preset-change.ts`: `roleForPreset`, `autoRoleFor` (position category → role,
  clamped to what the actor may grant), `autoPresetFor`.
- `autoRoleFor` never makes an administrator by itself: a non-management person on a management
  position gets `head_chef`; manager / head_chef on such a position keep their role (P4).
- `src/lib/staff-preset-change.test.ts`: 9 presets × manager / head_chef / cook / waiter; auto with
  management / staff / no position, incl. the head-chef clamp (manager on a management position with a
  head-chef actor → head_chef) and `savedPresetChoice`. 8/8 pass (`raw/unit-tests-fix3.txt`).

## AC2 — Changing «Роль» writes the role through — PASS
- `decidePresetChange` returns `nextRole` / `roleChanged`; `SELF_LOCKOUT` and `effective` use
  `nextRole`; `MANAGER_GRANT` (403, `MANAGER_ROLE_GRANT_ERROR`); `managementLossRefusal` →
  `MANAGEMENT_LOSS`; the account owner's next role must be manager → `ACCOUNT_OWNER` (400,
  «Владелец аккаунта — всегда «Администратор»», P3). `managementLossRefusal` applies the same owner rule
  to every other writer (R2-5).
- `src/app/api/staff/[id]/preset/route.ts`: one update writes `permissionPreset`, `role` (when it
  changes), `canManageSettings: false` (when set), observer / control group QR effects; audit log
  `roleFrom/roleTo`, `canManageSettingsDropped`; ACL cache invalidated.
- Session end: `shouldEndSessionAfterRoleChange` (tested) — bumped when the role changed and the
  target is not the actor. **Addition beyond the spec text:** also for the actor themself when the old
  settings flag is dropped in the same save; without it the token (which re-reads the flag every
  request but the role only at sign-in) would fall to a staff session right after the save.
- Error texts say «роль»: test «тексты отказов говорят «роль», не «набор прав»».
- Live (`raw/live-checks.log`): owner → cook «Администратор» = 200, `role: manager`; the cook's open
  session becomes `null`; back to «Сотрудник» → `cook`; «По должности» → role from position;
  control group 200; head chef → 403 «Роль меняет администратор»; owner on self → 400 `SELF_LOCKOUT`.
- Clients map `MANAGER_GRANT` / `MANAGEMENT_LOSS` / `ACCOUNT_OWNER` / `SELF_LOCKOUT` to their own
  texts (access page, control group, staff access dialog).

## AC3 — Other writers of `User.role` keep «Роль» — PASS
- `PUT /api/users/[id]`: position change keeps the role of a person with an explicit «Роль»; an
  explicit `role` clears the explicit «Роль» — and only an administrator (`admin.full`) may do that,
  a head chef gets 403 «Роль меняет администратор» with nothing written (P2). Control group keeps
  `qrAccess false`. The account owner cannot get any role but manager, also not head_chef (R2-5).
  Tests in `src/app/api/users/[id]/route.test.ts` (22/22, run directly — `node --test` treats `[id]`
  as a glob).
- ROOT employee editor (`api/root/organizations/[id]/employees/[userId]/route.ts`): a role change
  writes `permissionPreset: null`; the account owner must stay manager.
- Ownership transfer (`root-ownership.server.ts`) uses `accountOwnerRoleFix`
  (`src/lib/account-owner-role.ts`, tested): new owner → role manager, explicit non-admin «Роль»
  cleared, session bumped.

## AC4 — «Разрешение менять настройки» folds into «Администратор» — PASS
- `staff-dialogs.tsx`: the checkbox, its state and its POST / PATCH fields are gone; the i18n keys
  `manageSettingsLabel/Hint` removed (no consumers).
- `POST /api/staff` drops the field, `staff-create.ts` no longer accepts / writes it,
  `PUT /api/users/[id]` no longer writes it (test «… больше не пишется …»; live: PUT with
  `canManageSettings: true` → 200, DB stays `false`).
- Readers of the flag are untouched (flag false, role manager after AC7).
- The only remaining mention in rendered HTML is the historical «Что нового» changelog text.

## AC5 — The matrix cannot hand out «Администратор» — PASS
- `permission-presets.ts`: `presetCapabilitiesFor` filters `admin.full` unless preset is admin;
  `hasCapability(…, "admin.full")` is false for non-admin presets. Tests: `permission-presets.test.ts`,
  `bot/manager-command-access.test.ts` (head chef with an admin.full override → false).
- `PUT /api/settings/role-presets` strips it; `role-presets-client.tsx` locks the `admin.full` cell and
  shows it ticked only for «Администратор».
- Live: PUT `{head_chef: ["admin.full","staff.view"]}` → stored `["staff.view"]`.

## AC6 — «По должности» shows what it gives — PASS
- `autoPresetFor` with the position category in `GET /api/users/[id]/access`,
  `staff-access-overview.ts` (`personPreset`), `settings/access/page.tsx`, `control-group.server.ts`.
- `staff-access-overview.test.ts` (9/9) incl. cook on a management position → «Заведующий / Шеф»,
  manager → «Администратор»; the per-group footnote and «у руководства / у сотрудника» line are
  removed (the role now decides the menu, not the position).
- When the stored role is not what the position gives (old data, account owner on a staff position),
  the saved choice is the current role, not «По должности» (`savedPresetChoice`, R2-3); the auto
  option reads «Должность даёт: …». Access dialog QR follows the control-group rule (R2-4).
- Round 3: the «Кто получает» cards on /settings/access count such a person as set by hand, not
  «По должности: Повар» (`presetHolders` gets `positionCategoryKey`, R3-2). The shown role can be
  pinned: choosing it in the list stores it (`personPreset.explicit`, R3-5). The employee card shows
  the read-only QR note instead of the switch (R3-3); leaving a read-only preview restores the saved
  QR (R3-4); with an explicit «Роль» the card no longer warns about a role change on a position
  change or blocks one's own position change (R3-6). `staff-access-overview.test.ts` 10/10.

## AC7 — One-shot data normalization — PASS
- `src/lib/role-preset-sync.ts` + `role-preset-sync.test.ts` (8/8): flag rules, explicit «Роль» →
  role, control group QR off, `admin.full` stripped from non-admin matrix keys, guards.
- Flag rules: non-management holder → «Администратор» (explicit `admin` unless the position is
  management); explicit «Администратор» → role manager; explicit non-admin «Роль» → role from it;
  a holder already in management with no explicit «Роль» only loses the flag — the old session lifted
  the flag to owner only for non-management roles, so a head chef keeps exactly the rights they had
  (P5, see `problems.md` «Spec reading»).
- Guards: every account owner goes through `accountOwnerRoleFix` (role manager, explicit non-admin
  «Роль» cleared; the seed loads all account owners and excludes them from the «other managers»
  query, P3); an organization keeps an active manager → that person stays exactly as before, only the
  old flag goes (R2-2: resetting «Роль» to auto would have made a read-only manager Администратор).
- `prisma/seed-role-from-preset-2026-12.ts`, key `once:role-from-preset:v1`, one transaction, audit
  log per organization (ids and previous values), counts-only console line; changed people get
  `sessionVersion + 1`.
- `scripts/deploy/run.sh`: dry-run then real run, `timeout 180 … || echo warn`; `bash -n` OK.
- Smoke DB (`raw/seed-run.log`, before the P3/P5 refinements): dry-run and real run «people 10;
  fixed 7 (…)», second run «already done»; `raw/seed-after.txt` shows the rows and the audit entry.
  The refinements are covered by the planner tests.

## AC8 — Read-only people are not default responsibles — PASS
- `user-roles.ts` `isDefaultPickExcluded` skips `observer` / `control_group`; the roster selects in
  `journals/[code]/page.tsx` (incl. the metal-impurity query), `api/journal-documents/route.ts`,
  `journal-autofill.ts` now load `permissionPreset`. Test in `user-roles.test.ts`.
- New documents: `loadSlotRoster` (the slot prefill used by `POST /api/journal-documents`) excludes
  read-only people with `NOT_READ_ONLY_USER_WHERE` (R2-1). Test in `journal-routing.test.ts`.
- Round 3 (R3-1), one rule `isReadOnlyMember` at every default pick:
  - `filterRoster` drops them → `rankRosterForSlot`, `pickRosterForUnsetSlot` (server and client
    pickers: acceptance, equipment cleaning, glass list, PPE, …), `journal-automation-staff`.
  - `pickUserByRolePriority` never falls back to them; the journal page's `… || users[0]` became
    `pickPrimaryManager(users, { fallbackToFirst: true })`.
  - `pickShiftSigner` skips them; the four autofill callers (`cron/auto-fill-journals`,
    `cron/journal-automation`, `auto-journals/apply`, `close-day`), `fetchOrgDataForDefaults` and the
    cascade slot check now load `permissionPreset`.
  - `POST /api/journal-documents`: `defaultUsers` excludes them (it feeds only defaults: commission,
    PPE issuer, acceptance, metal impurity, ventilation, glass list, calibration owner); the saved
    primary in the title-only pick is skipped when read-only; a read-only person kept in a saved slot
    is dropped for the new document, an explicit dialog choice stays.
  - Product write-off commission, ventilation responsibles, metal impurity, cleaning documents client
    and pest control default employee skip them.
  - Tests: `journal-roster.test.ts`, `staff-shifts.test.ts`, `user-roles.test.ts`,
    `product-writeoff-document.test.ts`. Probe `raw/ac8-probe-round3.txt`: acceptance → manager,
    write-off commission → head chef only, ventilation → head chef, metal → manager, shift signer →
    head chef, only read-only people + `fallbackToFirst` → null, pest control → head chef.
- Round 4 (R4-1..R4-3): `fetchOrgDataForDefaults` keeps `permissionPreset` for the default-config
  providers (auto-create, recreate-documents, TasksFlow bulk-assign); `aliveAtPoint` drops read-only
  people, so inheritance from the last document and the automation policy cannot bring them in; the
  document page roster loads `permissionPreset` for the client default picks. Tests:
  `journal-default-configs.test.ts`, `journal-auto-create-point-people.test.ts`. Probe
  `raw/ac8-probe-round4-defaults.txt`: ventilation, intensive cooling, PPE, glass list, audit plan,
  cleaning → head chef only.
- Round 5 (R5-1..R5-10): saved slots drop read-only holders at read (effective slots, so the roster
  refills the empty slot) and at save; the settings page does not list them; UV-lamp rollover, IoT
  sensor signer, equipment-cleaning autofill, fryer-oil fallback, PATCH and manual autofill routes
  skip them; the carried config on period rollover clears them (`carried-config-people.ts`); the
  shared position→employee cascade and the inline first-candidate picks use `pickFirstWritable`;
  pest control takes the first writable person's position. Tests: `carried-config-people.test.ts`,
  `sensor-point.test.ts`, `permission-presets.test.ts`, `pest-control-document.test.ts`,
  `journal-responsibles-points.test.ts`.
- Round 6 (R6-1..R6-8): the manual cleaning «Создать документ» filters the carried config like the
  rollover; the control group stays allowed as «Проверяющий» (observer refused in every slot,
  control group only outside the verifier slot: `refusedInResponsibleSlot` / `slotRefuses`), and is
  never auto-picked; equipment-cleaning autofill clears a read-only controller; the external API,
  legacy Tuya collect and the cleaning autofill route load «Роль»; the Smart Life fallback signer and
  the equipment-cleaning row author skip read-only people; metal impurity row dialog uses
  `pickFirstWritable` and the reset effects cannot loop. Tests: `journal-responsibles-points.test.ts`
  (slot rule), `equipment-cleaning-autofill.test.ts` (controller).
- Round 7 (R7-1..R7-5): carried cleaning configs and the saved organization cleaning template drop
  read-only people from the per-room maps (`verifierByRoomId`, `cleanerByRoomId`) too; the external
  API default employee comes from the roster without read-only people; automation and the UV lamp
  rollover keep a control-group verifier (refusing only an observer) while responsibles stay
  writable; the same rule in carried verifier fields (`verifier…`, `control…`, `controller…`,
  `controlResponsibles`) and the equipment-cleaning controller: control group kept, observer dropped.
  Tests: `carried-config-people.test.ts`, `journal-auto-create-point-people.test.ts`,
  `equipment-cleaning-autofill.test.ts`.
- Round 8 (R8-1, R8-2): saving the cleaning template loads «Роль» for the default controller; the UV
  lamp rollover checks that the saved slot holders still work before using them.
- Round 9 (R9-1, R9-2): the sanitary-day «Проверил» counts as a verifier field in carried configs; the
  equipment-cleaning autofill also drops a controller who no longer works there.

## AC9 — Wording — PASS
- ru / en / uz: staff access (guide, presets, people, sections), control group confirm texts,
  role-presets hint → «роль» / "role" / "rol"; en/uz auto body names «Сотрудник» as Employee / Xodim;
  `presetManagerGrant`, `presetManagementLoss`, `presetAccountOwner`; `sections.group` / `footnote`
  removed; KB «Права и доступ» and «Пришла проверка» updated; `npm run i18n:types`,
  `npm run i18n:locales`.
- Demote warning (P1): `staff-preset-picker.tsx` gets the person's current role; a pending choice that
  changes it shows, inside the chosen option, `presetDemoteWarning` «Перестанет быть руководителем и
  войдёт в кабинет заново» (management → non-management) or `presetRelogWarning` «Роль в кабинете
  сменится — человек войдёт заново»; nothing for the saved option or for oneself. Control group: the
  add confirmation opens for administrators and any management role, names the current role and
  adds `confirmAdd.signsOut`.
- Browser check (`raw/picker-warning.log`, `raw/picker-demote-warning.png`): manager → «Сотрудник»
  shows the demote text; manager → saved «Администратор» nothing; cook → «Администратор» the relog
  text; cook → «Продавец» nothing.
- Screenshot `raw/access-light.png`: «Роли», «Настроить роли», «Роль сотрудника», «Какая роль у
  каждого».

## Commands
- `npm run typecheck` — exit 0 after the last edits (dev server stopped).
- `npx eslint <changed files>` — 0 errors (7 old warnings in untouched lines).
- Targeted unit tests after the round-1 fixes: `raw/unit-tests-fix2.txt` — 15 role / design files
  and all 37 `src/i18n/*.test.ts` files, 0 failures.
- After the round-2 fixes: `raw/unit-tests-fix3.txt` — 94 files (every test importing a changed
  module, all `src/i18n` and `src/app` tests), 549 tests, 0 failures. Two source checks that pinned the
  old observer-only QR lines were updated to the new control-group-aware lines.
- `npm run test:gate` — escalated to the full suite (core file `user-roles.ts`): pass 9777, fail 6
  (`raw/test-gate.log`). All 6 were caused by this change and are fixed:
  - `role-grant.test.ts` ×2 — source checks still required the retired flag grant; now they check the
    flag is never written.
  - `checklist-access-api.test.ts` ×3 — the VM harness of `users/[id]/access` did not know the new pure
    import `@/lib/staff-preset-change`; added next to the other pure modules.
  - `i18n/extra-locales.test.ts` — extra-locale catalogs were stale after the key removal;
    `npm run i18n:locales`, plus the role texts whose translations still said «набор»
    (44 keys per locale) were dropped from `translated/{de,fr,hy,ky,tg}.json` so they fall back to
    the updated en / ru.
  The full gate runs again after merging `origin/master` before the PR merge.
- After the round-3 fixes: typecheck exit 0; eslint on changed files 0 errors (10 warnings, all in
  untouched lines); `raw/unit-tests-fix4.txt` — 145 files (the round-2 list plus every test importing
  a module changed in round 3), 1067 tests, 0 failures. Two source checks (`qr-access-windows`,
  `observer-write-channels`) were updated to the new QR lines (R3-3, R3-4).
- After the round-4 fixes: typecheck exit 0; `raw/unit-tests-fix5.txt` — 159 files (plus every test
  importing auto-create, default configs, the cascade or the document page), 1174 tests, 0 failures.
- After the round-5 fixes: typecheck exit 0; eslint on changed files 0 errors (warnings only in
  untouched lines, same as master); `raw/unit-tests-fix6.txt` — 255 files (the targeted plan of
  `scripts/test-changed.mjs` for the whole branch, without escalation, plus the earlier list),
  1824 tests, 0 failures. One mock (`journal-responsibles-lock.test.ts`) read `where.id.in`; the save
  query keeps that shape (the read-only filter goes into the free top-level `OR`).
- After the round-6 fixes: typecheck exit 0; eslint on changed files 0 errors (warnings only in
  untouched lines); `raw/unit-tests-fix7.txt` — 256 files, 1826 tests, 0 failures.
- After the round-7 fixes: typecheck exit 0; eslint on changed files 0 errors (warnings only in
  untouched lines); `raw/unit-tests-fix8.txt` — 256 files, 1829 tests, 0 failures.
- After the round-8 fixes: typecheck exit 0; eslint on changed files 0 errors;
  `raw/unit-tests-fix9.txt` — 256 files, 1829 tests, 0 failures.
- After the round-9 fixes, committed and merged with `origin/master` (0156043e2): `prisma generate`,
  typecheck exit 0; `npm run test:gate` escalated to the full suite (core file
  `src/lib/user-roles.ts`) — `raw/test-gate-final.log`: pass=9915, fail=0.

## Noted for Phase 3
- The «Заведующий / Шеф» description says journals are hidden, but the section table shows the
  head-chef menu with journals (role head_chef is management). To be settled with AC16.

---

# Evidence — Phase 2 «Мессенджеры и ключи» (AC10–AC15, AC18)

Branch `claude/gracious-pascal-cw70jw` from `origin/master` 05c93d09b. Readings P2-A … P2-K and
all three verification rounds (fixes P2-R1-1/2, P2-R2-1/2; round 3 clean) are in `problems.md`. Design: workflow `phase2-design` (4 planners + critic);
implementation: bounded workers (keys, MAX, bot + Mini App, sessionless, alerts, retire) after the
spec freeze; integration, i18n and fixes by the builder.

Shared pieces (one rule for every channel):
- `src/lib/org-membership.ts` `decideOrgMembership` — membership in another organization.
- `src/lib/effective-actor.ts` `decideEffectiveActor` (+ `effective-actor.server.ts`
  `loadEffectiveActor`) — «who acts and what may they do»; `memberPresetFor` keeps the home «Роль».
- `src/lib/role-access.ts` `isWorkspaceManager`, `canAdministerOrganization` («Администратор»).
- `src/lib/channel-parity.test.ts` — one person, one answer in the web session, API key, MAX, bot,
  Mini App and alert recipients (13 people × channels + recipients).

## AC10 — One membership rule — PASS
`decideOrgMembership` (home → ok; member row and (master cabinet or home management) → ok, role
«owner»; else `not_member` / `demoted`). Used by the session callback (`auth.ts`, plus
`memberPresetFor` for regular member organizations — P2-A), login (`resolveActiveOrganizationId` →
`assertOrgMembership`), `listAccessibleOrganizations` (switcher, `/api/organizations`, tablet setup,
network pages, MAX list), `assertOrgMembership` / `resolveOrgMembership`, `loadEffectiveActor`, API
keys and alert recipients. Account roles: `hasAccountFullAccess` needs home management; network
manager candidates skip demoted members.
Tests: `org-membership.test.ts`, `org-membership-wiring.test.ts`, `effective-actor.test.ts`,
`account-roles.test.ts`, `channel-parity.test.ts`. Live probe: `raw/phase2-live-probe.txt` (head chef
member → `owner` with «Роль» head_chef, not admin; demoted cook → refused everywhere).

## AC11 — REST / MCP keys — PASS
`decideApiKeyOwner` (`public-api/key-owner.ts`): disabled owner → 403; membership refused → 403;
master cabinet → 403 (P2-D); actor from `decideEffectiveActor` (home «Роль», never ROOT);
`canManage` = `isWorkspaceManager`; `ctx.actor` carries `permissionPreset`, `homeRole`, `readOnly`,
`managesWorkspace`, `admin`. `add_employee` refuses read-only and ranks by home role (P2-C); journal
writes pass the preset to the ACL. Tests: `key-owner.test.ts`, `registry.test.ts`, `run-tool.test.ts`,
`handle-message.test.ts`, DB tests `auth.db.test.ts` + `tools.db.test.ts` (30/30 with
`WESETUP_DB_TESTS=1`).

## AC12 — MAX — PASS
`maxContext` → `loadEffectiveActor(onRefused: "home", refuseDirectory)`: no forced `admin`, home
«Роль» kept. Menu (`maxMenuPolicy`): manager = manages workspace or control group, never observer;
invite = manages workspace; settings = «Администратор» (`canManageMaxOrganization`, no flag, no
«Права доступа»); fill = not read-only, re-checked with `canWriteJournal` at save. Non-admin reach
limited by «Иерархия». Invites: `maxInviteRefusal` (= `decideStaffTargetAction` by home role) at issue
and `maxInviteStillValid` at claim (410). Tests: `max/policy.test.ts` and the MAX suite (114/114),
`staff-target-guard.test.ts`, `observer-write-channels.test.ts`; live probe `raw/phase2-max-probe.txt`.

## AC13 — Telegram bot and Mini App — PASS
One lookup `resolveLinkedTelegramUser` (active, not archived; guard test scans `src/lib/bot`).
`botRightsFor` (on `decideEffectiveActor`) decides the /start home, manager commands, /reports, ППК,
shift buttons and the per-chat command menu; no «Права доступа», raw role or flag. Mini App mode only
from `resolveMiniRole` (head chef: supervisor / manager mode; control group: supervisor / readonly;
observer: readonly); quick actions only to pages the guard allows. P2-K: `reloadWhenLoaded`.
Tests: bot suite, `mini-role.test.ts`, `mini-shell-cookie.test.ts`, `nav-items.test.ts`.

## AC14 — Channels without a session — PASS (round 2)
QR / journal-fill / qr-fill / room-fill / equipment-fill / offline / kiosk refuse read-only
(`QR_READ_ONLY_CODE`, QR roster `qrAccess` + `AND:[roster, NOT_READ_ONLY]`); task-fill checks the row
employee on the page and the six write routes, including rooms-mode cleaners (P2-R1-2,
`taskFillRowEmployeeId`, also in the admin-edit gate — P2-R2-2); external token default/explicit employee active, not archived, not ROOT,
not read-only; sensor signer the same in the external sensors API and the Tuya cron; Telegram
management recipients exclude archived people. Tests: `qr-fill-actor`, `journal-roster`, `kiosk-*`,
`task-fill-employee`, `dispatch-employee`, `sensor-point`, `telegram-recipients`.

## AC15 — «Права доступа» retires — PASS
Hierarchy page and `/api/manager-scope` writes, control group narrowing, access overview and nav →
«Администратор»; `GET`/`PUT /api/organizations/permissions` → 410; `/settings/permissions` →
redirect to `/settings/access`, which now holds the master-cabinet access card; editor, card, nav
entry, `permissions.ts`, `permissions-server.ts` deleted; `permissions-retired.test.ts` guards it;
`scripts/test-changed.mjs` and `AGENTS.md` updated.

## AC18 — Alerts reach management in every channel — PASS (round 2)
Recipients: home management by role (active, not archived, not read-only) plus members by
`decideOrgMembership`, all through the place filter and `notificationPrefs`. Channels Telegram, app
push, MAX (`MaxIdentity.privateChatId`, integration on). One `decideAlertDelivery` for Telegram, push
(incl. the bell push and ППК) and MAX: «Отложить» → skip, quiet hours → deferred rows flushed in the
morning, urgent → now; urgent kinds from `notifyOrganization`, `notifyResponsible`, IoT CAPA and the
«Выключено / нет показания» bell push (P2-R1-1, `deliveryKind`). Settings open with any channel and close at once after «Отвязать» when no channel is left (P2-R2-1).
Tests: `management-recipients`, `org-alert-delivery`, `telegram-delivery-policy`, `org-alerts`,
`notification-channels`, `notification-prefs`.

## Commands (Phase 2)
- `npm run typecheck` — exit 0 (`raw/phase2-typecheck-r1.log`, again after round-1 fixes).
- `npm run test:gate` — escalated to the full suite (core `auth.ts`): round 1 pass=10092 fail=0
  (`raw/phase2-test-gate-r1.log`); pre-commit full run pass=10110 fail=0; final run after merging
  `origin/master` 143294ec9 pass=10133 fail=0 (`raw/phase2-test-gate-final.log`).
- `npm run typecheck` after the merge — exit 0 (`raw/phase2-typecheck-final.log`).
- eslint on 152 changed files — 0 errors (`raw/phase2-eslint-r1.log`).
- `node scripts/i18n-types.mjs --check`, `i18n-seed-locales.ts --check` — clean.
- Live probes on the local smoke DB: `raw/phase2-live-probe.txt`, `raw/phase2-max-probe.txt`.
- `npm run e2e:exchange` on the local DB — 21/21 scenarios, 1038 checks passed
  (`raw/phase2-e2e-exchange.log`; `manager-check` follows the phase-2 membership rule, P2-CI-1).

## Deploy impact
No schema, env or seed change. Behaviour that changes on deploy:
- Home head chefs with an auto «Роль» are head chefs (not «Администратор») in network organizations.
- Demoted network members lose the network organizations everywhere (web, keys, MAX, alerts).
- Old «Права доступа» customizations (`User/JobPosition.permissionsJson`) stop applying; «Роль» decides.
- Hierarchy page and its writes, and the master-cabinet card, are «Администратор» only.
- Archived / read-only managers stop getting alerts; network managers start getting member
  organizations' alerts (text carries the organization name); MAX receives alerts; non-urgent push
  and MAX at night arrive in the morning instead of being dropped.
- Telegram per-chat command menus refresh on each person's next /start.

## Noted for Phase 3
- Web staff APIs rank a home head chef as «owner» in network organizations (POST /api/staff,
  PUT /api/users/[id], bulk import, join links) — rank by home role there too (AC17).
- View-level partner and the hierarchy page (AC16); links to the admin-only hierarchy page for the
  head chef (AC17).

---

# Evidence — Phase 3 «Шеф в настройках и лишние кнопки» (AC16–AC17)

Branch `claude/gracious-pascal-cw70jw` from `origin/master` c6e4b93f5. Readings P3-R1 … P3-R25 and
P3-X1 … P3-X3, and the verification rounds, are in `problems.md`. Design: workflow `phase3-design`
(5 mappers + critic); implementation: foundation worker, then 4 bounded workers on disjoint files
(nav/pages/operational, org-admin server, cabinet, staff), integration and fixes by the builder.

Shared rules: `isReadOnlyViewer` (observer, control group, view partner); `canManageWorkspace` =
`isWorkspaceManager` = management and not read-only; `canAdministerOrganization` («Администратор») and
`canAdministerOrganizationDirectly` (no partner, for what the partner proxy refuses);
`canGrantManagerRole` = `canAdministerOrganization`; `staffTargetPermissions`.

## AC16 — Two settings tiers — PASS
Organization level (identity, badge, deletion, billing, API keys of others + staff-key toggle + org
token, integrations incl. iiko/Poster/1C/EDO/Mercury/TasksFlow/SmartLife connect, webhooks, calendar,
backups/exports, audit, experimental, partner/consultant/master cabinets, points create/delete,
role presets, hierarchy): page = menu item (`orgAdmin` / `orgAdminDirect`) = settings card = API.
Operational (responsibles, pipelines, journal checklists, flow, task visibility, journals by points,
staff below manager, positions, areas, equipment, products, kiosk, QR) open to the head chef with
`canManageWorkspace` (menu kind `manage`). The head chef keeps his own API key, «Применить» on
journals by position (without the company-type change) and the buildings view. Tests:
`app-nav.test.ts`, `settings-cards.test.ts`, `settings-tiers-guards.test.ts`, `org-admin-tier.test.ts`,
`role-access.test.ts`, `role-grant.test.ts`, `join-position.test.ts`, `role-tiers-messages.test.ts`.

## AC17 — Controls the server refuses are hidden — PASS (round 2)
Staff page: per-person `allowed.{edit, access, deactivate}` from `staffTargetPermissions` on the
server for every button and bulk action; manager grant only for `canGrantManagerRole`; server target
checks for access, point assignments, PIN requests, periods, work-off, kiosk PINs and Excel import
(P3-R1-1); view partner refused. Cabinet: «Завершите регистрацию», header point/plan controls,
deletion, billing view, one read-only banner (web and mini shells), «Добавить запись» and cell editing
only with journal write access, Mercury, orders, tablet setup, AI report, ideas (vote route checked),
observer phone. Tests: `staff-allowed-buttons`, `staff-access-view`, `staff-targets`,
`staff-target-guard`, `role-flags-operational`, `role-unify-cabinet`, `settings-refused-controls`,
`onboarding-apply-button`, `observer-write-channels`, `checklist-access-api`.

Builder additions: P3-X1 role-presets page uses translations; P3-X2 honest «Продавец»/«Кассир»
descriptions; P3-X3 KB article «Права и доступ» follows the tiers.

## Commands (Phase 3)
- `npm run typecheck` — exit 0 (`raw/phase3-typecheck.log`).
- `npm run test:gate` — escalated to the full suite: pass=10214 fail=0 before the round-1 fixes
  (`raw/phase3-test-gate-r1.log`); final run recorded below.
- eslint on 346 changed files — 4 errors, all pre-existing on master (`<a>` links in
  cleaning-document-client, `module` assignment in smartlife-policy.test); none added.
- `npm run i18n:locales`, `npm run i18n:types`, `i18n-types --check` — clean.

## Deploy impact
No schema, env or seed change. Head chef: loses billing, integrations, webhooks, calendar, backups,
audit, cabinets, points create/delete, org token, others' API keys; gains responsibles, pipelines,
journal checklists, flow, task visibility, journals by points. View partner: no org-admin pages, no
edit buttons, no PIN/QR/login reveal. Observer and control group: read-only banner, no «Добавить
запись» or other refused controls. Staff page buttons follow the per-person rule.
