# Problems — Phase 1 verification round 1

Fresh verification (workflow `verify-phase1-role`, run wf_c26cdd8e-6b9): AC1–AC8 PASS, AC9 FAIL;
the regression reviewer reported 4 problems, the refuter confirmed 2 (plus AC9) and called 2
spec-consistent. All 5 are fixed below; the two «spec-consistent» ones are fixed on purpose because
the literal spec text would hand out administrator rights nobody granted (see «Spec reading»).

## P1 — AC9: no demote / sign-out warning (REAL)
- Fix: `staff-preset-picker.tsx` takes `currentRole` (access page row `role`, access dialog
  `data.user.role`) and, for a pending choice that changes the role in the database, shows
  `presetDemoteWarning` («Перестанет быть руководителем и войдёт в кабинет заново») when management
  becomes non-management, otherwise `presetRelogWarning` («Роль в кабинете сменится — человек войдёт
  заново»). Not shown for oneself (no sign-out there).
- Control group: `ControlGroupCandidate.demotes` (role in DB is management); the add confirmation now
  opens for administrators and for any management role, with `confirmAdd.signsOut`;
  `confirmAdd.description` names the current role (`{preset}`).
- ru / en / uz, `npm run i18n:types`, `npm run i18n:locales`.

## P2 — A head chef could clear an admin-set «Роль» through `PUT /api/users/[id] {role}` (REAL)
- Scenario: head chef sends `{role: "head_chef"}` for an observer → role head_chef, «Роль» cleared,
  the observer leaves read-only.
- Fix: clearing an explicit «Роль» by a body `role` needs `admin.full`, else 403 «Роль меняет
  администратор». Test: observer / control group / cashier targets → 403, nothing written, no
  sign-out; card edit without a role change still 200.

## P3 — Account owner could be moved to «Заведующий / Шеф» (refuted after the first fix, kept)
- The seed guard caught only management → non-management; head_chef counts as management.
- Fix (already in the tree when the refuter ran, then extended):
  - `decidePresetChange`: an account owner's next role must be manager, else `ACCOUNT_OWNER` (400,
    «Владелец аккаунта — всегда «Администратор»»); clients show `presetAccountOwner`.
  - `planRoleSync`: every account owner goes through `accountOwnerRoleFix` (role manager, explicit
    non-admin «Роль» cleared, QR as it was); the seed now loads all account owners
    (`ownedAccount isNot null`) and excludes them from the «other managers» query (no duplicates).

## P4 — «По должности» after a temporary non-admin «Роль» promoted a head chef to Администратор
- Scenario: head chef on a management position → control group (role cook) → removed (auto) →
  `roleForPositionCategory("cook", "management")` = manager → full admin (billing, keys, granting).
- Fix: `autoRoleFor` lifts a non-management person on a management position only to head_chef;
  manager / head_chef on such a position stay themselves. «Администратор» is always an explicit
  choice. Tests updated (`staff-preset-change`, `staff-access-overview`).

## P5 — Seed promoted head chefs holding the old settings flag to Администратор
- The old session lifted the flag to `owner` only for non-management roles, so a head chef with the
  flag had exactly head-chef rights. The literal rule «flag → Администратор» would grant admin.full,
  manager granting, billing and keys.
- Fix: `desiredRoleState` — flag holder already in management with no explicit «Роль»: flag off, role
  and «Роль» unchanged. Non-management holders still become «Администратор»; an explicit «Администратор»
  still sets role manager. Tests updated.

## Spec reading (P4, P5)
AC7's «flag holder → Администратор» was written from the map's statement that the flag «turns the
session role into owner»; that is true only for non-management roles, which is the case the rule
keeps. AC1 does not fix how «По должности» treats a non-management person on a management position;
the conservative reading avoids granting administrator rights as a side effect. Both choices only
ever grant less than the literal reading and are listed in the PR.

## Other note from the verifier (AC8, minor)
The metal-impurity user query on the journal page did not select `permissionPreset`; it now does, so
`pickPrimaryManager` skips read-only people there too.

# Problems — Phase 1 verification round 2

Fresh verification (workflow `verify-phase1-role-r2`, run wf_3972f577-b82): AC1–AC7 and AC9 PASS,
P1–P5 PASS, **AC8 FAIL**; the regression hunter reported 4 problems. The refuter stopped on a usage
limit, so each item was re-checked by hand against the code before fixing; all 5 are real.

## R2-1 — AC8: new journal documents still pick read-only people (REAL)
- `POST /api/journal-documents` fills empty slots through `prefillResponsiblesForNewDocument` →
  `loadSlotRoster` → `pickRosterForUnsetSlot`; neither the query nor `filterRoster` skipped observers
  or the control group, so a control-group member on a «Шеф-повар» position became the leader pick.
- Fix: `loadSlotRoster` adds `NOT_READ_ONLY_USER_WHERE` as a separate `AND` (the roster where already
  has its own `AND`). Test in `journal-routing.test.ts`: observer and control group are not picked,
  a cashier still is.

## R2-2 — Seed guard made a read-only manager a full Администратор (REAL)
- The «organization keeps an active manager» guard reset «Роль» to auto; for role manager that is
  «Администратор», so an observer / control group / cashier with role manager got `admin.full`.
- Fix: the guard keeps the person exactly as they were (role, «Роль», QR) and only drops the old
  flag. Test: no change without the flag; with the flag only the flag goes, `roleChanged` false.

## R2-3 — «По должности» showed a role the person does not have (REAL, low)
- Role manager without «Роль» on a staff position (old data, an account owner after the seed): the
  row read «Администратор · по должности» and the dialog marked «По должности — Сейчас: Сотрудник».
- Fix: `savedPresetChoice` — without an explicit «Роль» the saved choice is «По должности» only when
  the position gives the same role; otherwise the current role (shown as set by hand). Used by the
  access page (`personPreset.manual`) and the access dialog (`savedPreset` from
  `GET /api/users/[id]/access`). The auto hint now reads «Должность даёт: {preset}» (ru / en / uz)
  instead of «Сейчас: …». Picking «По должности» then shows the demote warning. Tests in
  `staff-preset-change.test.ts`, `staff-access-overview.test.ts`.

## R2-4 — Access dialog QR switch ignored the control-group QR rule (REAL, low)
- The server turns QR off for the control group and back on when leaving it; the dialog mirrored
  this only for the observer, so the saved QR could differ from the switch.
- Fix: `isReadOnlyChoice` (observer or control group) drives the note instead of the switch (new
  text `controlGroupQrOff`), the switch reset on leaving, and the QR comparison on save. Source checks
  in `observer-write-channels.test.ts` and `qr-access-windows.test.ts` updated to the new lines.

## R2-5 — Account owner could still be made head chef outside the «Роль» window (REAL, low)
- ROOT employee editor checked only «stays in management»; `PUT /api/users/[id] {role: head_chef}`
  from an elevated actor (ROOT impersonation) passed `managementLossRefusal`.
- Fix: `managementLossRefusal` — an account owner's next role must be manager («accountOwner»,
  text «Владелец аккаунта — всегда «Администратор»», same as `ACCOUNT_OWNER_ROLE_ERROR`); the users
  route runs the check on any role change; the ROOT editor requires manager. Error text mapping and
  ru / en / uz `accountOwnerStaysManager` updated. Tests: `staff-position-change.test.ts`,
  `users/[id]/route.test.ts` (ROOT → `{role: head_chef}` for the owner → 400, nothing written).

## Small items from the same round
- AC1: a test now locks the head-chef clamp (manager on a management position, head-chef actor →
  head_chef).
- AC5: the matrix shows `admin.full` ticked only for «Администратор», even when an old organization
  setting still lists it for another role (the seed removes it on deploy).

# Problems — Phase 1 verification round 3

Fresh verification (run wf_cf675011-301): AC1–AC7, AC9, R2-2, R2-4, R2-5 PASS; **AC8, R2-1 and R2-3
FAIL**. The regression hunter reported 5 problems; the refuter confirmed all of them.

## R3-1 — AC8 / R2-1: more default pickers still chose read-only people (REAL)
Paths: the title-only pick and saved slots in `POST /api/journal-documents`; acceptance, metal
impurity, ventilation checklist and product write-off defaults; `pickShiftSigner`; the users loaded
by `cron/auto-fill-journals`, `cron/journal-automation`, `auto-journals/apply` and `close-day` (no
`permissionPreset`, so the pickers could not tell); `fetchOrgDataForDefaults`; client pickers built on
`pickRosterForUnsetSlot` / `getUsersForRoleLabel` (equipment cleaning, cleaning documents, pest
control).
Fixes (one rule — `isReadOnlyMember` — applied where people are chosen by default):
- `filterRoster` (journal-roster.ts) drops observers and the control group, so `rankRosterForSlot`,
  `pickRosterForUnsetSlot` and `journal-automation-staff` skip them; `RosterUser.permissionPreset`.
- `pickUserByRolePriority` never falls back to them, even with `fallbackToFirst`; the journal page
  uses `pickPrimaryManager(x, { fallbackToFirst: true })` instead of `… || x[0]`.
- `pickShiftSigner` skips them (`ShiftUser.permissionPreset`).
- `permissionPreset` added to the user selects of the four autofill callers, `fetchOrgDataForDefaults`
  and the cascade slot check; `AutoFillUser` type extended.
- `POST /api/journal-documents`: `defaultUsers` (used only for defaults) excludes them; the saved
  primary in the title-only pick is skipped when read-only.
- Cascade: a read-only person in a saved slot is dropped for the new document; an explicit choice in
  the dialog stays (user decision).
- Product write-off commission, ventilation default responsibles, metal impurity responsible, cleaning
  documents client and pest control default employee skip them.
Tests: `journal-roster.test.ts`, `staff-shifts.test.ts`, `user-roles.test.ts`,
`product-writeoff-document.test.ts`. Probe: `raw/ac8-probe-round3.txt`.

## R3-2 — R2-3: the «Администратор» card still said «По должности: Повар» (REAL, low)
- `presetHolders` on /settings/access got no position category, so a manager on a staff position
  counted as «by position».
- Fix: the page passes `positionCategoryKey`; `presetHolders` input type extended. Test in
  `staff-access-overview.test.ts`.

## R3-3 — Employee card showed the QR switch to the control group (REAL, low)
- The server silently keeps QR off for read-only people.
- Fix: the card gets `permissionPreset` (`StaffEmployee`, /settings/users page); for observers and the
  control group it shows the same note as the access dialog and sends no `qrAccess`. Source check in
  `qr-access-windows.test.ts`.

## R3-4 — Access dialog turned QR on after a read-only preview (REAL, low)
- Leaving an observer / control-group preview set QR on even when the saved role was not read-only.
- Fix: QR goes on only when the saved role is read-only; otherwise it returns to the saved value.
  Source check in `observer-write-channels.test.ts`.

## R3-5 — A role shown as set by hand could not be pinned (REAL, low)
- `savedPresetChoice` shows the current role (e.g. «Администратор») when the position gives another
  one, but nothing is stored, so both editors saw no change and sent nothing; a later position change
  still moved the role.
- Fix: `personPreset` returns `explicit`; on /settings/access and in the access dialog, choosing the
  shown role in the list (even when already marked) stores it as the explicit «Роль».

## R3-6 — Edit dialog hints and self-block ignored an explicit «Роль» (REAL, low)
- With an explicit «Роль» the server does not change the role on a position change, but the card
  showed «loses / becomes manager» and blocked a self position change.
- Fix: `roleFollowsPosition` (no valid explicit «Роль») gates the hint and the self block.

# Problems — Phase 1 verification round 4

Fresh verification (run wf_fcf67227-a77): AC1–AC7, AC9, R3-2..R3-6 PASS; **AC8 and R3-1 FAIL**. The
regression hunter's 3 items and both FAILs were confirmed by the refuter.

## R4-1 — `fetchOrgDataForDefaults` dropped the «Роль» it selected (REAL)
- The return mapping rebuilt users without `permissionPreset`, so the default-config providers used by
  the responsibles cascade (auto-create, recreate-documents, TasksFlow bulk-assign — empty baseConfig)
  picked observers (ventilation, intensive cooling, PPE, glass list, audit plan, cleaning control).
- Fix: the mapping keeps `permissionPreset`; `DefaultConfigOrgData.users` has the field. Test in
  `journal-default-configs.test.ts`; probe `raw/ac8-probe-round4-defaults.txt` (all → head chef).

## R4-2 — Period rollover / close-day inherited a read-only responsible (REAL, medium)
- `inheritResponsiblesFromLastDocument` (and the automation «custom» policy) checked only
  `aliveAtPoint`; the inherited id went into `slotOverrides`, which the cascade keeps as an explicit
  choice, and the `?? inherited` fallback re-added it.
- Fix: `aliveAtPoint` loads `permissionPreset` and drops read-only people, so neither inheritance
  nor the automation policy can bring them into a new document; the explicit dialog choice in POST
  `/api/journal-documents` is untouched. Test in `journal-auto-create-point-people.test.ts`.

## R4-3 — Document page roster had no «Роль» (REAL, low)
- `journals/[code]/documents/[docId]/page.tsx` loaded the roster without `permissionPreset`, so the
  client default picks (pest control, equipment cleaning) could not skip read-only people.
- Fix: the select loads it; `withDirectoryTitle` keeps it (spread).

# Problems — Phase 1 verification round 5

Fresh verification (run wf_15b969cf-f6a, two sweepers + refuter): AC1–AC7, AC9, R4-1..R4-3 PASS;
**AC8 FAIL**. Fourteen default-pick paths were confirmed. Each fix keeps an explicit dialog choice;
it only stops the automatic pick of an observer or control-group member.

## R5-1 — Saved slots: a read-only holder blocked the refill and was re-applied (REAL, medium)
- A head chef saved in «Ответственные за журналы» and later moved to the control group: the slot
  was nulled after the roster refill, so new documents got no responsible; saving settings
  (`applyResponsiblesToDocuments`) wrote the person back into open documents.
- Fix (central, `journal-responsibles-points.ts`): `loadEffectiveResponsibleSlots` drops read-only
  holders (`dropSlotUsers`) before the cascade runs, so the empty slot is refilled from the roster;
  `liveSlotUsers` (save) and `applyResponsiblesToDocuments` exclude them. The settings page does not
  list them (`settings/journal-responsibles/page.tsx`), so a pick there no longer vanishes on save.
  The journal page create defaults use the same effective slots plus a read-only check.

## R5-2 — UV-lamp month rollover (REAL, medium)
- `ensureUvDocumentForLamp`: slot holder or previous responsible / verifier without a read-only check;
  Smart Life signed lamp runs with that person.
- Fix: slots come from effective slots (R5-1); `aliveUserIds` adds `NOT_READ_ONLY_USER_WHERE`.

## R5-3 — Carried config on period rollover (REAL, medium)
- Cleaning (`cleaningResponsibles` / `controlResponsibles`, extra cleaners) and the «Сделать копию»
  journals (`approveEmployeeId`, `responsibleEmployeeId`, …) copied people from the previous document.
- Fix: new pure `carried-config-people.ts` (`collectConfigPersonIds`, `dropPeopleFromConfig`); the
  rollover (`fetchPreviousDocConfigForReuse`, `loadCarriedStructure`) clears read-only people: the row
  and its position stay, the person is empty, then the slot patcher refills index 0. Tests in
  `carried-config-people.test.ts`.

## R5-4 — IoT sensor signer (REAL, low)
- Tuya pull and the external sensors API loaded users without `permissionPreset`.
- Fix: both select it; `pickPointSigner` itself skips read-only people (point first, then the org).
  Test in `sensor-point.test.ts`.

## R5-5 — Equipment-cleaning autofill copied a read-only sample employee (REAL, low)
- Fix: the alive check adds `NOT_READ_ONLY_USER_WHERE`.

## R5-6 — PATCH document and manual autofill routes ranked users without «Роль» (REAL, low)
- `journal-documents/[id]` (placeholder fallback), cold-equipment, climate, uv-runtime autofill.
- Fix: the selects load `permissionPreset` (and `isRoot` for the autofill routes).

## R5-7 — Fryer-oil ROOT fallback took any active user (REAL, low)
- Fix: `ORG_ROSTER_WHERE` + `NOT_READ_ONLY_USER_WHERE` (no ROOT, archive, commission, read-only).

## R5-8 — Dialogs pre-selected a read-only person after a position change (REAL, medium)
- Shared `usePositionEmployeeCascade` (`autoPick` first / single, hydration) and inline `[0]` picks
  in product write-off, PPE issuance (×4), glass list (×2), metal impurity (×2).
- Fix: `canAutoPick` in the hook and new `pickFirstWritable` (`permission-presets.ts`); the person can
  still be chosen by hand. The paper-journal page and the automation preview load `permissionPreset`.
  Test in `permission-presets.test.ts`.

## R5-9 — Pest control default position came from a read-only person (REAL, low)
- Fix: `getPestControlDefaultRole` takes the first writable person's position, so position and person
  match. Test in `pest-control-document.test.ts`.

## R5-10 — Optional robustness (out of AC8 scope, fixed anyway)
- Offboarding successor (TasksFlow hand-over) and the audit-plan second auditor skip read-only people.

# Problems — Phase 1 verification round 6

Fresh verification (run wf_d1529694-05c, resumed after a usage-limit stop): AC1–AC7, AC9, R5-1..R5-9
PASS; **AC8 FAIL** (one path). Sweeps and the regression hunter reported 10 items; the refuter
confirmed 9 and refuted 1 (the brakerage commission saved in its own window is an explicit
composition, not a default pick).

## R6-1 — Manual «Создать документ» for cleaning copied read-only people (REAL, medium)
- POST `/api/journal-documents` copied the previous cleaning config (`controlUserId`,
  `selectedCleanerUserIds`, legacy pairs) with no filter; only the rollover path filtered it.
- Fix: `withoutReadOnlyPeople` moved to `carried-config-people.ts` (injected reader) and is used by
  both the rollover and the manual path.

## R6-2 — Control group dropped from «Проверяющий» (REAL regression of R5-1, medium)
- The control group's job is to verify (`tasks.verify`), but R5-1 removed it from every saved slot,
  hid it from the settings page and nulled `verifierUserId` on save.
- Fix: one rule `refusedInResponsibleSlot` (`permission-presets.ts`) / `slotRefuses`
  (`journal-responsibles-points.ts`): an observer is refused in every slot, a control-group member
  only outside the verifier slot. Used by the effective slots, the save check, the cascade into
  open documents and the prefill validation. The settings page lists the control group again
  (observers stay out); the client shows them only for «Проверяющий» and never auto-picks them.

## R6-3 — Equipment-cleaning autofill copied a read-only controller (REAL, medium)
- Fix: the sample-row check loads the controllers too; a read-only controller is cleared
  (`controllerUserId: null`, `controllerName: ""`), the washer stays. Test added.
  (Narrowed in R7-6: only an observer controller is cleared, the control group verifies.)

## R6-4 — External API config writers ranked users without «Роль» (REAL, medium)
- Fix: `external/dispatch.ts` selects `permissionPreset` and `isRoot`.

## R6-5 — Smart Life plug signer fell back to a read-only binding creator (REAL, low)
- Fix: `plugFallbackSigner` — the creator unless read-only, then the organization signer
  (`pickPointSigner` over the roster); the creator stays only when nobody else can sign.

## R6-6 — Legacy `tuya/collect` and the cleaning autofill route loaded users without «Роль» (REAL, low)
- Fix: both selects load `permissionPreset` and `isRoot`.

## R6-7 — Equipment-cleaning row author fell back to a read-only document creator (REAL, low)
- Fix: `rowAuthorFallback` — the creator unless read-only, then the person saving the row.

## R6-8 — Metal impurity row dialog pre-selected the first person; settings dialog could loop (REAL)
- Fix: the row dialog uses `pickFirstWritable`; the three reset effects return early when there is
  nobody to pre-select and the field is already empty (the settings dialog's candidates are a new
  array on every render, so writing `null` again re-rendered without end).

# Verification round 7 (wf_65fea4e9-e4f) — AC1–AC7, AC9, R6-1..R6-8 PASS; AC8 FAIL

## R7-1 — Cleaning per-room people maps were carried as is (REAL, medium)
- `verifierByRoomId` / `cleanerByRoomId` (`Record<roomId, string[]>`) are not `…UserId(s)` keys,
  so `dropPeopleFromConfig` left a read-only person in them on rollover and «Создать документ».
- Fix: `carried-config-people.ts` reads and filters person maps (`…ByRoomId` of verifier, cleaner,
  controller, responsible, washer, employee, user); a room left with nobody loses its entry, so the
  usual pick applies. `scheduleByRoomId` (not people) is untouched. Test added.

## R7-2 — External API default employee ignored roster and «Роль» (REAL, medium; AC14 area)
- `pickDefaultEmployeeId` took the oldest active user of the point, read-only or ROOT included.
- Fix: `AND: [{ organizationId, ...ORG_ROSTER_WHERE }, staffAtBuildingWhere, NOT_READ_ONLY_USER_WHERE]`
  (`AND` because the roster's commission filter is an `AND` key and the point filter an `OR` key).

## R7-3 — Saved organization cleaning template carried read-only people (REAL, medium)
- POST `/api/journal-documents` used `Organization.defaultCleaningDocumentConfig` unfiltered.
- Fix: the template goes through `withoutReadOnlyPeople` like the previous document's config.

## R7-4 — Automation custom policy dropped an explicitly chosen control-group verifier (REAL)
- `resolveDesiredResponsibles` / `inheritResponsiblesFromLastDocument` used one read-only filter
  for both roles.
- Fix: `alivePeopleAtPoint` returns people with «Роль»; `asResponsible` refuses read-only,
  `asVerifier` refuses only an observer (`refusedInResponsibleSlot(person, true)`). Test added
  (`journal-auto-create-point-people.test.ts`).

## R7-5 — UV lamp month rollover lost the verifier (REAL)
- Fix: `uv-lamp-runs.ts` keeps the previous verifier unless refused as verifier and takes the
  journal's saved verifier slot first; the previous responsible must not be read-only.

## R7-6 — Carried verifier fields dropped a control-group verifier (consistency with R7-4/R7-5)
- The one rule says a control-group member stays as a chosen or carried verifier. The carried
  config filter and the equipment-cleaning autofill dropped them from verifier fields too.
- Fix: `withoutReadOnlyPeople` keeps control-group people in verifier fields (`verifier…`,
  `control…`, `controller…` keys and everything inside `controlResponsibles`), observers are dropped
  everywhere; the equipment-cleaning autofill clears only an observer controller. Tests updated
  (`carried-config-people.test.ts`, `equipment-cleaning-autofill.test.ts`).

## Refuted in round 7
- audit plan `auditorName` — a name only, nobody is assigned.
- cascade ordering (refusal before auto-pick) — the refused slot is nulled and the usual pick runs.

## AC7 note — stale header comments
- `role-preset-sync.ts` and `prisma/seed-role-from-preset-2026-12.ts` said the guard resets «Роль»
  to «по должности»; the code keeps the person as they were and only clears the flag. Comments fixed.

# Verification round 8 (wf_5a30559d-650) — AC1–AC9 and R7-1..R7-6 PASS; two confirmed items

## R8-1 — Saving the cleaning template picked a controller from users without «Роль» (REAL, low)
- `POST /api/journals/cleaning/default-config` loaded users with `{id, name, role}`; with an empty
  control list the normalizer fell back to `pickPrimaryManager`, which cannot see a preset that was
  not loaded. Reachable only by a direct request (the UI always posts a control row).
- Fix: the select loads `permissionPreset` and `isRoot`.

## R8-2 — UV lamp rollover took a saved slot holder without the «still works» check (REAL regression of R7-5, low)
- Saved slots are read without `isActive` / `archivedAt` (only the archive action frees a slot), so a
  deactivated «Проверяющий» from the settings replaced the previous document's active verifier.
- Fix: the slot responsible and verifier go through the same `alivePeople` lookup as the previous
  document's people; when the slot holder no longer works, the previous document's person is used.

## Refuted in round 8
- automation preview «Как в последнем журнале» shows a read-only name — display only, nobody is
  assigned (inherit mode posts `{mode: "inherit"}`; creation applies `asResponsible` / `asVerifier`).

# Verification round 9 (wf_b57de026-77f) — R8-1, R8-2 PASS; two confirmed low items

## R9-1 — Carried sanitary-day «Проверил» (`checkerUserId`) dropped a control-group checker (REAL, low)
- `VERIFIER_KEY` did not cover `checker…`, so the carried checker was treated as a filler.
- Fix: `VERIFIER_KEY = /^(verifier|control|controller|checker)[A-Z]/`; test extended.

## R9-2 — Equipment-cleaning autofill kept a controller who no longer works there (REAL, not a regression, low)
- Fix: the people query also requires `archivedAt: null`; the controller is kept only when the
  person still works and may verify (control group yes, observer no). Test case added.

---

# Phase 2 — readings (fixed before implementation, 2026-12-18)

Design: workflow `phase2-design` (4 planners + completeness critic). Where the spec leaves a
choice, Phase 2 takes the reading that gives **less** access and is the **same in every channel**.

- **P2-A «HOME «Роль» kept».** In a regular member organization the acting «Роль» is the home
  effective preset (`memberPresetFor` = `effectivePreset({permissionPreset, role: homeRole})`), on
  the web session too (auth.ts session callback). A home head chef with an auto «Роль» therefore is
  head chef (not «Администратор») in network organizations — the same as with an explicit head chef
  «Роль». Master cabinets (directory) keep the raw preset as before.
- **P2-B One actor.** `decideEffectiveActor` (`src/lib/effective-actor.ts`) is the only builder of
  «who acts and what may they do» outside the web session; `loadEffectiveActor`
  (`effective-actor.server.ts`) reads the DB for it. Its `managesWorkspace` = `isWorkspaceManager`
  and `admin` = `canAdministerOrganization` (`role-access.ts`) — the two predicates every channel uses.
- **P2-C Rank by home role.** Outside the web session, rank checks (MAX invites, API `add_employee`
  `grantedBy`) use the home role, not the member role «owner».
- **P2-D Master cabinet is not a channel workspace.** Membership in a directory organization stays
  valid (AC10), but MAX does not offer it and API keys of such an organization answer 403
  (`channelWorkspaceRefusal`).
- **P2-E The «Разрешение менять настройки» flag is ignored** by Phase 2 code (Phase 1 folded it into
  «Администратор» and the seed cleared it: 25 people, see Phase 1 deploy). Bot commands, ППК and
  alert recipients count management by role and «Роль» only.
- **P2-F Control group.** MAX: manager menu limited to «Сводка» / «Напомнить», reach limited by
  «Иерархия» (ManagerScope) for non-admins, no invites, no settings, no filling. Telegram: no manager
  commands, ППК or shift buttons (read-only); Telegram reminders for the control group are a
  follow-up. Mini App: kind `supervisor` (verification tiles the server allows), mode `readonly`.
- **P2-G Observer** has no manager menu anywhere; Mini App mode `readonly`.
- **P2-H External / task-fill.** An explicit employee that is archived, inactive, ROOT or read-only
  gets the existing «not found» answer. Task-fill verifier links and a TasksFlow verifier check are
  follow-ups.
- **P2-I «Права доступа».** Hierarchy, control group, access overview and nav move to
  «Администратор»; `GET`/`PUT /api/organizations/permissions` → 410; `/settings/permissions`
  redirects to `/settings/access`, which gains the master-cabinet access card; `permissions.ts` and
  `permissions-server.ts` are deleted with a guard test.
- **P2-J Alerts (AC18).** Recipients: home management by role (not read-only, not archived, active)
  plus members allowed by `decideOrgMembership`; all go through `filterRecipientsByPlace`
  (members count as company-wide) and `notificationPrefs`. Channels Telegram, app push, MAX
  (`MaxIdentity.privateChatId`, only where the organization's MAX integration is on). One rule
  `decideAlertDelivery`: «Отложить» → skip, quiet hours → defer (push and MAX too, not dropped),
  urgent kinds → send now. Summaries and digests still never go to push (`organizationAlertPush`).
  Members are not added to the bell or ППК lists. Member texts carry the organization name.
  Notification settings open with any channel.
- **P2-K Mini App reload.** The `/reports` crash is `window.location.reload()` before the document
  finished loading (React #419); reload waits for `load`.

# Phase 2 — verification round 1 (workflow `verify-phase2-r1`, wf_1fc4a05a-e6a)

Result: AC10, AC11, AC12, AC13, AC14(a, c, d, e), AC15 PASS; AC18 FAIL, AC14 task-fill FAIL. Both
findings were confirmed by the adversarial checker.

## P2-R1-1 — Urgent «Выключено / нет показания» bell push waited for quiet hours (REAL, medium; AC18)
A push-only manager (WeSetup app, no Telegram or MAX) with quiet hours got the night-time
«Выключено / нет показания» alert only in the morning (and never while snoozed): the Telegram/MAX
path is urgent (`temperature`), but home people get the push from the bell (`appPush: false`), and
the bell push now follows `decideAlertDelivery` with the bell kind `qr-fill-off`, which is not urgent.
Fix: `upsertNotification` / `notifyManagement` / `pushNotification` take an optional
`deliveryKind` (push decides by `deliveryKind ?? kind`); `journal-fill-submit.ts` passes
`deliveryKind: "temperature.qr-fill-off"`. Test: `org-alerts.test.ts`.

## P2-R1-2 — Rooms-mode cleaning tasks skipped the row employee check (REAL, medium; AC14)
`room::<room>::cleaner::<user>` row keys were not parsed by `extractEmployeeId`, so the task-fill
page and the six write routes did not check the cleaner: an archived or read-only cleaner's link kept
writing entries in their name. Fix: `taskFillRowEmployeeId(rowKey)` in `task-fill-employee.ts`
(`extractEmployeeId` plus the rooms-mode cleaner; verifier `control::…` keys stay unchecked — the
control group may verify, P2-H) used by `taskFillRowEmployeeRefusedResponse` and the page.
Test: `task-fill-employee.test.ts`.

## Round-1 notes kept as follow-ups (not defects of Phase 2)
- Web guards of the retired codes use `hasCapability(session.user, "admin.full")` (nav/guard parity);
  a view-level partner can open the hierarchy page but every write is refused — Phase 3 AC16.
- Links to the admin-only hierarchy page from the journals-by-position hint and TasksFlow bulk
  assign — Phase 3 AC17. Unused dictionary keys of the retired editor — later cleanup.
- Telegram reminders for the control group, MAX for personal notices and ППК, TasksFlow `complete`
  person check, task-fill verifier links, email crons filtering — recorded follow-ups.

# Phase 2 — verification round 2 (workflow `verify-phase2-r2`, wf_5edf8787-17b)

Result: AC18 PASS (P2-R1-1 confirmed, live end-to-end probe of the alert paths), AC14(a–e) PASS
(P2-R1-2 confirmed). Two low findings, both confirmed by the adversarial checker:

## P2-R2-1 — «Отвязать» left the notification toggles enabled until reload (REAL, low; AC18)
`handleUnlink` in `notification-settings.tsx` set `isLinked=false` but not `canConfigure`, and
`router.refresh()` keeps client state, so a person whose only channel was Telegram still saw
enabled toggles and no «нет канала» hint until a reload (UI only: saving was never channel-gated).
Fix: after unlinking, re-read `/api/notifications/preferences` and apply `canConfigure`.
Test: `notification-prefs.test.ts`.

## P2-R2-2 — Admin-edit gate of task-fill read the row employee differently from the page (REAL, low; AC14)
With «правка выполненных записей только у руководителя» on, a rooms-mode task of a manager
cleaner (`room::…::cleaner::<manager>`) showed «Изменить данные» on the page (which now uses
`taskFillRowEmployeeId`), but `POST /api/task-fill/<id>` still read `extractEmployeeId` (null for
`room::`) and answered 403 `adminEditOnly`. Fix: the gate and the fill-timing user use
`taskFillRowEmployeeId`. Test: `task-fill-employee.test.ts`.

## Round-2 notes kept as follow-ups (not defects of Phase 2)
- Browser web push ignores quiet hours, but nothing writes `WebPushSubscription` (dead channel).
- Health-QR «не допущен», UV lamp left on and compliance stage `urgent` are not urgent kinds, so
  their bell push waits for the morning in quiet hours — decide with the owner whether they are urgent.
- TasksFlow's own `POST /api/integrations/tasksflow/complete` does not check the row employee;
  legacy pairs-mode cleaning row keys carry no employee id.

# Phase 2 — verification round 3 (workflow `verify-phase2-r3`, wf_bfbb466f-44d)

Fresh check of P2-R2-1 and P2-R2-2: both PASS, no regressions. The other five task-fill routes
use the row key only for attribution; none has an admin-edit gate that could diverge from the page.

# Phase 2 — CI on djdes/HASSR-Online#620

## P2-CI-1 — E2E `manager-check` expected a home cook member to be a network-manager candidate
The scenario added a person whose home role is cook with an `OrganizationMember` row in an
account organization and expected him among the network-manager candidates. Phase 2 (AC10, P2-A)
deliberately refuses such a membership everywhere (`decideOrgMembership`: only a master cabinet or
home management). The scenario now uses a home manager for the positive case and adds two checks
for the new rule: a home cook member is not offered and cannot be appointed (404). Local
`npm run e2e:exchange`: 21/21 scenarios, 1038 checks passed (`raw/phase2-e2e-exchange.log`).

# Phase 3 — readings (design workflow `phase3-design`, wf_2b7ad2bb-ac7)

Owner decisions: (2) organization-admin settings stay with «Администратор», operational settings open
to the head chef; (4) controls the server refuses are hidden. Shared rules after Phase 3:
- `canManageWorkspace` = `isWorkspaceManager` = management and not a read-only viewer (observer,
  control group, view-level partner; never ROOT). `isReadOnlyViewer` is the one helper.
- `canAdministerOrganization` (unchanged) for every organization-level surface; page = menu/card = API.
- `canAdministerOrganizationDirectly` = the same without any partner, for surfaces the partner proxy
  denylist refuses at both levels (deletion, billing/payments, profile/complete, partner/consultant).
- `canGrantManagerRole` = `canAdministerOrganization`; `decideStaffTargetAction` refuses a view partner;
  `staffTargetPermissions(actor, target)` drives per-person buttons on the staff page.

- **P3-R1** A view-level partner opens every admin.full page today (session preset 'admin') and sees buttons the proxy refuses. Should it keep read-only access to org-admin pages?
  Decision: No. Wherever admin.full means «Администратор», the check becomes canAdministerOrganization, so the view partner gets 403 and no menu item, card or button. Pure read dashboards that also accept tasks.verify or staff.view (team, control-board, journals-progress, today-status, home) stay as they are, because reading is the consultant's job. Buildings pages keep their read-only view (readOnly = !canManageWorkspace).
- **P3-R2** The newly opened operational editors (responsibles, pipelines and trees, journal checklists, flow, task visibility, journals by points): should read-only viewers open them read-only, or should only those who may change them see them?
  Decision: Page = nav/card = write API = canManageWorkspace (new nav kind 'manage'). The observer, control group and view partner do not open them. This gives less access, builds no read-only modes, and satisfies decision 4 directly. The node and guide tree APIs keep hasFullWorkspaceAccess: the proxy already refuses read-only writes, so their effective rule equals canManageWorkspace.
- **P3-R3** Does «checklists» in AC16 mean the journal-checklists settings or the whole /checklists module (assignments, assign buttons, results, inspection review)?
  Decision: It means /settings/journal-checklists (the settings card next to pipelines), which is operational. The /checklists module stays with Администратор: assignments page, nav :502, write API, templates/monitoring canAssign, results and inspection review all go from admin.full to canAdministerOrganization. Nothing changes for the head chef; the view partner loses the refused controls.
- **P3-R4** Onboarding wizard, advanced onboarding, the onboarding template and appearance, and /api/onboarding/apply, which the operational journals-by-position page also calls.
  Decision: The onboarding pages, the template and appearance are Администратор (ORG_ADMIN; organization setup and identity). /api/onboarding/apply stays operational (canManageWorkspace) so the OnboardingApplyButton on journals-by-position keeps working, but the organization type change (`updateOrgType`) is applied only for canAdministerOrganization.
- **P3-R5** The office page mixes company leadership, create-point links and a GET side effect that opens the office and sets perLocationJournals. buildings/[id] redirects the office point there.
  Decision: Администратор: page plus nav :366/:600 become ORG_ADMIN. The buildings/[id] office redirect goes to the office page only for admins; others are sent to /settings/buildings, and the list does not link the office row for them, so there is no 403 dead end. Editing other points stays operational.
- **P3-R6** The perLocationJournals toggle (PATCH /api/settings/buildings, buildings-client toggle).
  Decision: Администратор. It is a company-structure decision that rescopes every journal, so it goes with creating and deleting points. The toggle is hidden for the head chef.
- **P3-R7** The journal-controls PATCH carries special mode (automation), sensor camera and the brakerage-setup decline; the brakerage-setup API and prompt are admin.full today.
  Decision: automation and camera are Администратор (company-wide; the special-mode card uses canAdministerOrganization && !isPointScoped). `setup` (decline) plus brakerage-setup GET/PUT and the prompt are operational (canManageWorkspace).
- **P3-R8** The responsibles page opens to the head chef. What about delete-all-documents, recreate-documents, resync-all, apply-presets and backfill-verifiers?
  Decision: Bulk delete-all-documents stays Администратор: the API uses canAdministerOrganization and the button is hidden through a canAdminister prop. recreate, resync, apply-presets and backfill are operational (canManageWorkspace): they reissue documents from the responsibles, which is the page's purpose.
- **P3-R9** Audit log page and export, experimental flags.
  Decision: Администратор (ORG_ADMIN card, page and API). The audit covers grants, keys and billing; the experimental flags change behaviour for the whole organization.
- **P3-R10** Custom names (/settings/names), kiosk, print agent, inspector portal and tokens, QR posters, offline, schedule, HACCP group, commission.
  Decision: Operational, unchanged (FULL_ACCESS). The kiosk page hides its controls for read-only viewers (W4).
- **P3-R11** Settings index redirect for a head chef who no longer passes admin.full.
  Decision: canAdministerOrganization goes to /settings/organization, canManageWorkspace to /settings/sections/journals, tasks.verify to /control-board, and everyone else to /journals.
- **P3-R12** Header «+ Добавить точку» and «Управление точками», and navigation after a point switch, once creating a point is admin-only.
  Decision: Split the props: createHref = canAdministerOrganization && !isPointScoped; manageHref = canManageWorkspace; canManagePoints (hrefAfterPointSwitch) = hasFullWorkspaceAccess (the /settings/buildings page guard). The head chef still lands on point pages after a switch, and read-only viewers see neither link. The journal point picker uses the same createHref.
- **P3-R13** Services: the catalog, requesting a service and paying from the organization balance.
  Decision: The catalog stays STAFF_PATH. Requesting a service is a lead (the route also takes guests), so canOrder = canManageWorkspace. Showing balanceRub, the pay-from-balance option and the server canSpend are Администратор. No new text.
- **P3-R14** HR sync and store mapping (supply stores/staff, hr1c run/departments), which the iiko PRs set to canManageWorkspace.
  Decision: Администратор (guardSupplySettings). Every UI caller sits on the integration pages that become admin-only (iiko-stores-card, iiko-staff-card, hr1c-settings-client), and the HR apply creates and archives staff in bulk, bypassing the per-person staff rule. Imports and EDO documents stay operational (guardSupply plus canManageWorkspace).
- **P3-R15** Billing windows for the head chef once billing is admin-only.
  Decision: The head chef sees the plan title only and gets the staff notice (billing-view staffNotice) instead of the trial banner, the blocking decision window and the pay links. Operational work is not locked: the gate only asks the decider.
- **P3-R16** API keys: the head chef is a 'manager' in key-admin-guard today (lists and revokes everyone's keys, toggles staff keys, reads the raw org token).
  Decision: Listing and revoking others' keys, the staff-key toggle and the legacy org token (GET included) become Администратор (new guard.admin). The head chef keeps issuing and using an own key even with staff keys off (guard.manager unchanged, staffAccess.offHint stays true). Observer and control group get create.blocked.readOnly instead of a form the proxy refuses.
- **P3-R17** Organization deletion by an edit partner or an impersonating ROOT, and who may cancel.
  Decision: Request: canAdministerOrganizationDirectly && !isRoot. Cancel: canAdministerOrganizationDirectly, the same in the web banner, the Mini App and the API. ROOT may cancel, and the partner denylist already refuses partners for both. The banner text becomes «Отменить может администратор.» in ru/en/uz.
- **P3-R18** The edit-level partner is an Администратор under the spec, but the partner proxy denylist refuses deletion, billing/payments, profile/complete, partner/consultant and /api/organizations/*.
  Decision: Keep the denylist (less access). The UI for those surfaces uses canAdministerOrganizationDirectly (nav kind orgAdminDirect for the partner/consultant cards), so the edit partner sees no control the proxy refuses. The /api/organizations/* controls on operational pages (auto-journals, schedule) are recorded as a follow-up gap.
- **P3-R19** Who may grant the manager rank: role only, an extra home-role DB read (staffRankActor), or «Роль»?
  Decision: canGrantManagerRole = canAdministerOrganization. P2-A already gives the web session the home preset in member organizations, and channel actors carry homeRole plus preset, so a network-member head chef ranks as head chef everywhere with no new query. The join link drops the canManageSettings lift (P2-E) and passes the creator's preset.
- **P3-R20** Staff page: should observers and view partners still open /settings/users, and what happens with a mixed bulk selection?
  Decision: They still open it, read-only (all allowed flags false, no selection checkboxes; export stays). A bulk action shows only when every selected person allows it. No new page text.
- **P3-R21** Login data in GET /api/users/[id]/access, and staff export for read-only viewers.
  Decision: login and telegram are null when allowed.access is false (always for read-only viewers; the account owner's login is hidden from other admins). Staff export (contacts) stays readable for the page audience.
- **P3-R22** Should the server add target checks where the UI hides a control (users access PUT, point-assignment DELETE, PIN reject, periods, work-off, kiosk pins-bulk)?
  Decision: Yes, in W4. Each route is small, and this keeps server rule = UI rule. Without it a head chef could still change managers' days off, journal access or PINs by direct request.
- **P3-R23** «Телефон» (/settings/phone) for the observer: the menu shows it, but the proxy refuses POST /api/users/me/phone.
  Decision: Treat it as own account, which is the documented observer rule («свой аккаунт наблюдатель меняет сам») and matches CONTROL_GROUP_WRITE_ALLOWLIST, which already allows /api/users/me. Add /settings/phone to OBSERVER_PERSONAL_PAGES and /api/users/me to OBSERVER_WRITE_ALLOWLIST.
- **P3-R24** Read-only banner: does the view partner get it too? Does it appear on Mini App /mini/* pages?
  Decision: One banner for observer and control group in the web shell, MiniShellDashboard and the /mini layout (non-sticky mini variant). The view partner keeps its existing PartnerAccessBanner (already says view-only) and gets only the refusal toast, reusing dashboardUi.partnerAccessBanner.viewTitle.
- **P3-R25** AI period report and ideas for read-only viewers.
  Decision: Follow today's server rule. The AI card is hidden for the observer and the view partner; the control group keeps it (allowlisted read). Ideas: proposing and voting need canManageWorkspace, and the vote route gets the role check it lacks (a cook can vote by direct request today).

Builder additions (items promised for Phase 3 that the critic left as gaps):
- **P3-X1** `/settings/role-presets` shows hard-coded Russian capability and preset labels although
  `staffManagement.access.{capabilities,presets}` translations exist: the page uses the translations.
- **P3-X2** «Продавец» and «Кассир» descriptions promise acceptance, write-offs and the cash desk, but
  `mini.acceptance`, `mini.writeoff` and `mini.cashier` are enforced nowhere: the descriptions say what
  the person really gets today (shift tasks in the app, like «Сотрудник»). Building or removing those
  capabilities is the owner's product decision (follow-up).
- **P3-X3** The knowledge-base article «Права и доступ» (`src/content/kb/articles.ts`, slug
  `prava-dostupa`) follows the two tiers (generated `shots.ts` is not edited by hand).

Follow-ups kept out of Phase 3 (critic gaps): control-board assign/remind for the view partner; edit
partner and `/api/organizations/*` controls on operational pages; Mini App nav vs observer sections;
inspector-portal token on GET; legacy `canManageSettings` lift in `auth.ts` (P2-E cleanup); TasksFlow
bulk-assign link label i18n; positions category change and bulk role recompute; operational fields on
the admin-only organization form; urgent kinds for health-QR and similar (from Phase 2).

# Phase 3 — verification round 1 (workflow `verify-phase3-r1`, wf_223d4a48-a91)

Result: AC16 PASS; AC17 FAIL with 7 confirmed findings (each with a written refutation attempt), all fixed:
- **P3-R1-1 (high)** `POST /api/staff/import` mode=update rewrote phone, days off and journal access of
  managers and the account owner for a head chef. Fix: guard `canManageWorkspace`; per row
  `decideStaffTargetAction` (kind from `importUpdateTargetKind`: phone → deactivate, journals → access,
  else edit); refused rows count as skipped.
- **P3-R1-2** Point pages showed «Изменить» pencils for people the head chef may not edit. Fix: per-person
  `staffTargetPermissions(...).edit` computed on the server (point page and buildings list).
- **P3-R1-3** Staff upload / Google-sheet import buttons for read-only viewers. Fix: `canImport={!readOnly}`.
- **P3-R1-4** «Запланировать удаление» shown to an edit partner and ROOT, which the route refuses. Fix:
  card only for `canAdministerOrganizationDirectly && !isRoot`.
- **P3-R1-5** Invoice / closing-document PDF links on `/settings/orders` for an edit partner. Fix: `canDocs`.
- **P3-R1-6** Company type select in «Применить» for a head chef while the server ignores the type
  change. Fix: `canChangeType = canAdministerOrganization`.
- **P3-R1-7** Journals-by-position and journal-access editors for read-only viewers. Fix:
  `readOnly = !canManageWorkspace`, matrices read-only, apply button hidden.

# Phase 3 — verification round 2 (workflow `verify-phase3-r2`, wf_83a90f45-7a1)

Fresh check of P3-R1-1 … P3-R1-7: all PASS, no regressions.
