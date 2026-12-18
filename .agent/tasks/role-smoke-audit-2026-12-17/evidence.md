# Evidence — role smoke audit 2026-12-17

Branch `claude/gracious-pascal-cw70jw`, based on `origin/master` 0b7d63e78, fast-forwarded to
00b9bb9e5 before the final checks (no overlapping files).

## How the audit was done

1. **Smoke DB with every role** (`raw/seed-roles.ts`): org «Кафе «Роли»» with 46 journals and
   26 accounts — account owner, manager, legacy owner, head chef, technologist, cooks (picked /
   «авто» / no position / personal ACL), waiter, «Разрешение менять настройки», observers,
   control group (cook and manager role), cashier, admin preset on a cook and on a head chef,
   cook preset on a manager, archived, deactivated; a point-scoped network org; ROOT.
2. **HTTP crawl of the cabinet as each account** on the master code (`raw/crawl-http.cjs`,
   results `raw/crawl.json`, matrix `node raw/matrix.cjs raw/crawl.json`).
3. **Code review**: 8 finders (core gates, journals, staff/users, Telegram/mini, settings/API,
   operations, QR/public/tenancy, reports/dashboard) + one adversarial verifier per area.
   ~60 findings confirmed, 2 refuted (bot `/today` hierarchy matches its spec; calendar token
   audit org is per user).
4. **Fixes** for the confirmed critical/high findings (spec AC1–AC10), unit tests, full test
   suite, live HTTP verification of every fix on master (before) and on the branch (after),
   screenshots per role on the branch (`raw/shots-fixed/`, `raw/shots-user/`, PNG not in git).
5. **Fresh verification** of the diff (3 reviewers: regressions, bypasses, spec/tests + one
   adversarial verifier each). It found 17 confirmed problems — routes the first pass missed
   and regressions of the new guards. All fixed, see `problems.md`; 15 «recheck» live checks
   added.

## Live verification — the same 35 HTTP checks, master vs branch

`raw/verify-fixes.cjs`; results `raw/verify-baseline.json` (master) and `raw/verify-fixed.json` (branch).
Master: **9/35**, branch: **35/35**; with the 15 recheck checks the branch run is **50/50**
(rechecks were not run on master: several of them would rewrite the smoke DB there —
hard-delete a manager, demote the account owner).

| AC | Check | master | branch |
|----|-------|--------|--------|
| AC1 | archived account (archivedAt set, isActive true) gets no session | FAIL | PASS |
| AC2 | archive by owner succeeds | PASS | PASS |
| AC1 | archived person's session is gone right after archiving | FAIL | PASS |
| AC1 | archived person's /journals goes to login | FAIL | PASS |
| AC2 | unarchive restores the person (setup cleanup) | PASS | PASS |
| AC4 | cook with a stale membership is not management in the other org | FAIL | PASS |
| AC5 | head chef cannot set a manager's password | FAIL | PASS |
| AC5 | manager cannot set the account owner's password | FAIL | PASS |
| AC5 | manager cannot deactivate the account owner | FAIL | PASS |
| AC5 | head chef cannot archive a manager | FAIL | PASS |
| AC5 | observer cannot read an employee's QR PIN | FAIL | PASS |
| AC5 | manager still reads a cook's PIN state | PASS | PASS |
| AC5 | head chef still manages a cook's personal QR | PASS | PASS |
| AC6 | join form lists no management positions without a suggestion | FAIL | PASS |
| AC6 | join with an unsuggested management position is refused | FAIL | PASS |
| AC6 | head chef's link to a management position gives head_chef, not manager | FAIL | PASS |
| AC7 | control_manager: cannot create a journal document | FAIL | PASS |
| AC7 | control_manager: cannot write journal entries | FAIL | PASS |
| AC7 | control_manager: still reads a journal document | PASS | PASS |
| AC7 | control_manager: task assignment is not blocked by the guard | PASS | PASS |
| AC7 | control_group: cannot create a journal document | FAIL | PASS |
| AC7 | control_group: cannot write journal entries | FAIL | PASS |
| AC7 | control_group: still reads a journal document | PASS | PASS |
| AC7 | control_group: task assignment is not blocked by the guard | PASS | PASS |
| AC10 | control group (manager role) cannot read the external API token | FAIL | PASS |
| AC8 | a task cannot be assigned to an observer | FAIL | PASS |
| AC8 | a task cannot be assigned to a deactivated person | FAIL | PASS |
| AC9 | cook without the journal cannot open its new-entry form | FAIL | PASS |
| AC9 | owner still opens the new-entry form | PASS | PASS |
| AC9 | observer (read-only) cannot open the new-entry form | FAIL | PASS |
| AC9 | batch history hides entries of journals the cook cannot read | FAIL | PASS |
| AC9 | search lists only journals and documents the cook may read | FAIL | PASS |
| AC9 | cook cannot attach a photo to an entry of a journal without write access | FAIL | PASS |
| AC10 | head chef cannot schedule the organization's deletion | FAIL | PASS |
| AC10 | point manager cannot edit the company-wide journal guides | FAIL | PASS |

Recheck rows (branch only, after `problems.md`):

| AC | Check | branch |
|----|-------|--------|
| AC1 | restored person signs in right after unarchiving | PASS |
| AC5 | head chef cannot hard-delete a manager (`DELETE /api/staff/[id]`) | PASS |
| AC5 | manager cannot hard-delete the account owner | PASS |
| AC5 | head chef cannot set a manager's QR PIN through the card (`PATCH /api/staff/[id]`) | PASS |
| AC5 | head chef still sets a cook's days off | PASS |
| AC5 | manager cannot demote the account owner to head chef | PASS |
| AC5 | manager cannot change the account owner's phone (Telegram sign-in) | PASS |
| AC5 | manager still edits the account owner's card | PASS |
| AC5 | head chef cannot undo a manager's dismissal | PASS |
| AC7 | control group accepts the new terms (modal can close) | PASS |
| AC7 | control group manages its own phone | PASS |
| AC7 | control group can acknowledge documents | PASS |
| AC7 | shared-tablet heartbeat is not blocked for the control group | PASS |
| AC7 | control group still cannot create documents | PASS |
| AC4 | cook with master-cabinet access works in the cabinet (no redirect loop) | PASS |

The point-assignment recheck is skipped by the script when the org has no point; covered by
code review. PIN-request approval, billing gate and partner join links are covered by code and
unit tests only (no partner / billing fixtures in the smoke DB).

Notes:
- `control_group` with the cook role was already refused on master by the role check
  («Это действие доступно руководителю»); the real hole was `control_manager` (manager role +
  control-group preset): on master it wrote journal entries (`PATCH …/entries` → 200) and read
  the org API token (200).
- AC8 on master: the observer and the deactivated person passed the role rule and were refused
  only later by an unrelated task-list check; on the branch the role rule refuses them (409).
- Master run also scheduled the organization's deletion by the head chef, made a QR self-joiner
  a manager, reset the manager's and the account owner's passwords and deactivated the account
  owner — the DB was reseeded afterwards (`raw/seed-v2.json`).
- AC3 (Telegram invite of an archived person) is checked by unit test
  (`src/lib/bot/start-localization.test.ts`) and code; no live bot in the smoke environment.

## Checks

| Command | Result |
|---------|--------|
| `npm run typecheck` | pass (no errors), also after the fast-forward to 00b9bb9e5 |
| `npm run test:gate` (escalated to the full suite: `src/lib/auth.ts` changed), first pass | pass=9713, fail=0 |
| same, after the recheck fixes | pass=9715, fail=1: source-regex test `observer-write-channels.test.ts` (billing `fullAccess` line) — extended with the control-group exclusion, file passes (`raw/gate.log`) |
| full suite in the pre-commit hook on the final commit | **pass=9757, fail=0** (`raw/commit-hook.log`) |
| live HTTP checks on the branch | **50/50** (`raw/verify-fixed.json`) |
| `npx eslint <changed files>` | clean |
| new unit tests | `session-version` (+1 cache case), `staff-target-guard`, `join-position` (+head chef with the settings flag), `control-group-guard`, `task-assign-rules`, `users/[id]/route` (+4 cases, owner-only changes), `journal-routing` (+1), `start-localization` (+1), `staff-api-error` (+1, refusal texts in ru/en/uz) |

## Acceptance criteria

| AC | Verdict | Proof |
|----|---------|-------|
| AC1 sessions of deactivated/archived die | PASS | `session-version.ts` `sessionUserBlocked` (blocked state not cached, so a restored person signs in at once); providers refuse `archivedAt`; live rows AC1 |
| AC2 archive/dismiss/delete/deactivate end sessions | PASS | bumps in 4 routes; live «session gone right after archiving»; route test «выключенного … сразу» |
| AC3 bot invite refuses archived | PASS | `start.ts` check + `inviteArchived` in ru/en/uz + test |
| AC4 membership follows home role | PASS | `auth.ts` session callback (master cabinets exempt); live AC4 + recheck rows |
| AC5 rank / account owner protection | PASS | `staff-target-guard.ts` + 18 routes (incl. hard delete, card PIN, dismissal undo, points, PIN requests); owner's role/position/settings/phone owner-only; 7 unit tests; route tests; live AC5 + recheck rows |
| AC6 join QR clamp | PASS | `join-position.ts`, join route and page; head chef with the settings flag stays head chef; partner / platform admin links give manager; 4 unit tests; live AC6 rows |
| AC7 control-group write guard | PASS | `control-group-guard.ts`, proxy + `getServerSession`, token preset refresh; own actions allowlisted (terms, phone, acknowledgements, tablet, print, AI report, public); no billing decision gate; 5 unit tests; live AC7 + recheck rows |
| AC8 tasks only to active non-read-only people | PASS | `task-assign-rules.ts`, routing/obligations/eligible; tests; live AC8 rows |
| AC9 journal ACL holes | PASS | `/new` page, traceability page+API, search, mini attachments; live AC9 rows |
| AC10 settings holes | PASS | external token, org deletion, journal guides prefix; live AC10 rows |
| AC11 checks | PASS | table above |

## Crawl findings (master), page access per role

- Page guards match the menu for most roles: staff/cashier/admin-preset-on-cook are sent from
  management pages to `/journals` by the proxy; observers to their sections.
- `/dashboard/catch-up` is 404 for everyone — intended (shown only with automation on).
- Document pages of a journal without access answer 404 (not 403) — intended (do not reveal).
- `/journals/<code>/new` rendered the form to anyone (fixed, AC9).
- Head chef gets 403 on `/dashboard/compliance-audit` and `/checklists/assignments` and is sent
  away from `/journals` (head chef preset has no `journals.view`) — design, see open questions.
- Manager with the cook preset is sent away from `/journals` and `/dashboard`; cook with the admin
  preset reaches `/control-board` and `/checklists/assignments` but no other management page —
  preset vs role split-brain, see open questions.

## Open questions for the owner (not changed)

1. **Preset vs role split-brain.** Pages and many APIs look at the role
   (`hasFullWorkspaceAccess`), capability screens at the preset. «Администратор» on a cook gives
   control board, checklists and preset changes but no settings; «Сотрудник» on a manager keeps
   every manager API. Which one should win?
2. **Head chef in settings.** Head chef has `hasFullWorkspaceAccess` but not `canManageSettings`;
   can turn on the public badge, sees API key buttons that answer 403. What should a head chef
   manage?
3. **Finalize for «авто» position before ACL migration.** An employee of an «авто» position
   (not migrated) may approve entries and close documents (`decideJournalAcl` → all ops);
   a picked position may not. Keep or close?
4. **Control group with a manager role** sees management menu items, the «Завершите
   регистрацию» banner and buttons whose actions the guard refuses (screenshot
   `raw/shots-user/control_manager--hygieneDoc.png`) — same split-brain as question 1. The
   head chef still sees «Изменить» / «Пригласить в Telegram» next to managers
   (`raw/shots-user/head_chef--staff.png`); the server refuses with a clear reason.
5. **Membership outside the web session** (fresh verification, pre-existing, outside AC4):
   personal REST/MCP API keys (`src/lib/public-api/auth.ts`) and the MAX bot
   (`src/lib/max/service.ts`) still treat an organization membership as management after the
   person is demoted at home.
6. Remaining confirmed medium/low findings (not in this change): verifications ignore
   `ManagerScope` and allow self-approval; losses/plans/changes GET APIs open to staff
   (incl. costs); checklist reminders to observers; kiosk inspection by observer with manager
   role; offline fill bypasses `qrAccess`; API key in a member org drops the preset; print agent
   pairing checks the raw DB role; control board lists observers as subordinates; ideas vote and
   client-orders cancel scope; observer sees the AI period report button; QR auth mode compares
   the home org; Mercury «Принять» shown to staff who get 403; bot menus for read-only roles.
