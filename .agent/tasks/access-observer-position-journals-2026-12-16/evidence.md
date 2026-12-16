# Evidence — access, «Наблюдатель», position journals «авто»

Task: `access-observer-position-journals-2026-12-16`. Spec: `spec.md` (frozen, AC1–AC22). Plan: `plan.md`.
Branch: `claude/cool-knuth-x33fyf`, based on `origin/master` edb5907fd.

Commits:

| Commit | What |
|---|---|
| 1c763f187 | Schema: `JobPosition.journalsAuto`, `User.observerSections`, `Organization.observerSections` (nullable) |
| aa8a61fcc | Journals by position, observer preset, observer access rules, session / proxy / menu |
| b8aef1c03 | Observer sections (role and person), no tasks and no QR; «Набор прав» → «Роль» |
| ea5787a38 | Position «Автоматически выдавать доступ ко всем журналам» (server and UI) |
| 7016bcdac | Journal pages by direct link, bot, «Меркурий», no role above one's own |
| 417dcd85e | Fixes from the whole-branch review |
| 820f16055 | «Роли»: the observer checklist gets its messages (found by the local browser check) |
| c8c267851 | Task artifacts: spec, plan, evidence |

## Checks

| Check | Command | Result |
|---|---|---|
| Full test suite (AC21) | `npm run test:gate:full` | exit 0 — `pass=9597, fail=0` on HEAD 820f16055 (log: `raw/full-suite.log`) |
| Typecheck (AC21) | `npm run typecheck` | exit 0, 0 `error TS` on HEAD 820f16055 (log: `raw/typecheck.log`) |
| Pre-commit hook on each commit | `scripts/test-changed.mjs --staged` | T6+T7: full suite pass=9544 fail=0; T8: full suite pass=9586 fail=0; review fixes: 31 files pass=292 fail=0; 820f16055: 1 file pass=1 |
| Local app | Postgres 16 + `next dev`, Playwright (`raw/local-check.json`, screenshots in `raw/`) | see below |

## Local browser and API check

Seeded org `org-check`: positions «Управляющий» (management, never configured), «Повар» (staff, list:
hygiene + med_books), «Официант» (staff, never configured); users manager, cook, waiter, observer
(sections: journals + monitoring, QR off). Results in `raw/local-check.json`; the scripts are `raw/seed-check.cjs`,
`raw/local-check.cjs` and `raw/check-*.cjs`. The screenshots named below stay out of git (`.gitignore`:
`.agent/**/*.png`); what each one showed is written here and in `raw/local-check.json`.

- Positions list (`raw/01-positions-list.png`): «1 человек · все журналы (авто)» for the two never-configured
  positions (option «а»), «1 человек · 2 журнала» for «Повар».
- Position window «Повар» (`raw/02-position-window-list.png`): checkbox off, «Отмечены: Гигиенический журнал
  (сотрудники), Медицинские книжки». Turning it on (`raw/03-position-window-auto-on.png`): every journal ticked
  and locked, hint about new journals. Turning it off again: every journal stays ticked
  (`cookPickedAfterOff`: «Акт забраковки, … и ещё 43»).
- Position window «Официант», never configured (`raw/04-position-window-legacy-auto.png`): opens with the
  checkbox on (`waiterAutoInitial: "checked"`).
- Matrix `/settings/journals-by-position` (`raw/05-journals-by-position-matrix.png`): «Авто» column.
- `/settings/role-presets` (`raw/06-role-presets-observer-card.png`): «Наблюдатель» column, observer sections
  card; caption «Хотя бы один раздел остаётся отмеченным.» (`rolePresetsRawKeyShown: false`).
- Access page (`raw/07-access-page.png`): «Роли» cards include «Наблюдатель».
- Access window of the observer (`raw/14-access-window-observer.png`, `raw/14b-…-sections.png`): «Роль» =
  «Наблюдатель», QR note, «Разделы, которые видит»: «Как у роли» / «Свои разделы» with checkboxes.
- Observer (`raw/08-…`, `raw/09-…`): menu only «Журналы» and «Мониторинг», strip «Режим наблюдателя: можно
  смотреть, менять нельзя», no legal-terms modal; `/settings/positions` → redirected to `/journals`
  (`raw/10-observer-denied-section.png`); `POST /api/positions` → 403 `observer_read_only`;
  `POST /api/legal/accept` → 403 `observer_read_only`; `PATCH /api/profile/locale` (own) → 200.
- Cook (follows position «Повар»): hygiene document opens (`raw/11-…`); fryer document → «Такой страницы нет»
  (`raw/12-…`); `/mercury` → «Нет доступа к этому разделу» (`raw/13-…`).
- Head chef (waiter promoted by the manager): invite a manager → 403, promote the cook to manager → 403, grant
  «Разрешение менять настройки» → 403 (`MANAGER_ROLE_GRANT_ERROR`). Manager restores the waiter → 200.
- Position API: «Официант» `journalsAuto:false` with no codes → 400 `journals-required`; «Повар» auto on → 200
  `journalsAuto:true`, rows kept; back to list → 200; empty list → 400 `journals-required`.
- Dark theme (`raw/15-dark-position-window-auto.png`, `raw/16-dark-role-presets.png`,
  `raw/17-dark-observer-journals.png`): readable, single accent, no box borders on new blocks.

## Acceptance criteria

| AC | Status | Evidence |
|---|---|---|
| AC1 Effective journals | PASS | `src/lib/journal-follow-position.test.ts` (auto / list / no position / personal list / observer read-only / checklist kept / empty list = no position); `decideJournalAcl`, `followedReadableCodes` in `src/lib/journal-acl.ts`; local: cook sees hygiene, not fryer |
| AC2 Document and entry pages | PASS | `src/lib/journal-page-acl.test.ts`; local `raw/12-cook-fryer-document-not-found.png` |
| AC3 Bot inline search | PASS | `src/lib/bot/journal-visibility.test.ts` (filter + inline and list use it) |
| AC4 Bot manager commands | PASS | `src/lib/bot/manager-command-access.test.ts`, `src/lib/bot/handlers/owner-stats-localization.test.ts` (hierarchy, observer refused) |
| AC5 Assignable journals | PASS | `src/lib/manager-scope.test.ts` (intersection, never more than allowed) |
| AC6 `/mercury` | PASS | `src/lib/mercury/page-access.test.ts`; local `raw/13-cook-mercury-forbidden.png` |
| AC7 No role above one's own | PASS | `src/lib/role-grant.test.ts`, `src/app/api/users/[id]/route.test.ts`; local head chef → three 403 |
| AC8 Role «Наблюдатель» | PASS | `src/lib/journal-follow-position.test.ts` («роль «Наблюдатель» в списке ролей»); i18n `presetTitle: "Роль"` in ru/en/uz; `raw/06-…`, `raw/14-…` |
| AC9 Sections data | PASS | `src/lib/observer-access.test.ts` (defaults, unknown keys dropped, empty refused, person > role > default); schema columns |
| AC10 Sections UI | PASS | `src/lib/staff-access-overview.test.ts`, `role-presets-messages.test.ts`; local `raw/06-…`, `raw/14b-…` |
| AC11 Read-only everywhere | PASS | `src/lib/observer-access.test.ts` (`evaluateObserverRequest`, allowlist, session claim, QR on role change), `src/lib/observer-write-channels.test.ts`, `src/lib/bot/observer-bot-writes.test.ts`, `src/lib/journal-routing.test.ts`, `src/lib/journal-obligations.test.ts`, `src/app/api/users/[id]/route.test.ts`, `src/lib/public-api/key-owner.test.ts`; local 403 `observer_read_only` |
| AC12 Sections enforced | PASS | `src/lib/app-nav.test.ts` (menu filter), `src/lib/observer-access.test.ts` (page redirect, own pages, home); local `raw/08-…`, `raw/10-…` |
| AC13 Data | PASS | `prisma/schema.prisma` `JobPosition.journalsAuto Boolean?`; `journal-follow-position.test.ts` (effective auto = flag ?? no rows) |
| AC14 Position window | PASS | `src/components/staff/position-journals-ui.test.ts`, `src/lib/position-journals.test.ts`; local `raw/02-…`, `raw/03-…`, `raw/04-…` |
| AC15 Lists | PASS | `position-journals-ui.test.ts` (summary), `src/lib/access-matrix-state.test.ts` («Авто» column), `src/lib/staff-access-overview.test.ts`; local `raw/01-…`, `raw/05-…` |
| AC16 API | PASS | `src/lib/position-journals.server.test.ts`, `src/lib/position-journal-options.test.ts`; local API results |
| AC17 No silent flip | PASS | `position-journals.server.test.ts` («старые должности получают явный флаг до записи строк» per writer, onboarding) |
| AC18 New people | PASS | `position-journals.test.ts` («все пути найма берут журналы должности через positionGrantCodes», new people of an auto position), `position-journals.server.test.ts` (move to an auto position) |
| AC19 Texts | PASS | ru/en/uz rewritten («Пока галочек нет, сотрудник видит журналы своей должности»); `src/i18n/access-matrix-localization.test.ts` |
| AC20 Texts and design | PASS | all new keys in ru/en/uz, `npm run i18n:types` run (`message-contract.d.ts` updated); dark-theme screenshots; full suite includes `one-accent`, `borderless`, `neutral-palette` tests |
| AC21 Checks | PASS | typecheck and full suite above; new unit tests for AC1, AC5, AC7, AC9, AC11, AC12, AC14, AC16 listed above |
| AC22 Delivery | PASS on squash-merge | PR #582 (https://github.com/djdes/HASSR-Online/pull/582) from `claude/cool-knuth-x33fyf`; `origin/master` merged in (0 commits behind at push); the PR text lists the three nullable columns for `prisma db push` and every behaviour change for existing orgs; squash-merged into `master` once mergeable and green |

## Known limits (deferred minors, not acceptance criteria)

- The observer still sees fill and create buttons on journal pages (e.g. «Дальше: …», «Создать выбранные»); the
  server refuses the write with 403 `observer_read_only`.
- Others are listed in the PR and the final report.
