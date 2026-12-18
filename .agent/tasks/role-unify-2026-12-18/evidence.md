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
