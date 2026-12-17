# Spec — deferred minors of «Наблюдатель» / position journals (PR #582)

Task id: `observer-minors-2026-12-17`. Status: **frozen** 2026-12-17.
Owner request: «Исправь все мелочи, в прод» — the 13 deferred minors listed in the final report of
`access-observer-position-journals-2026-12-16`.

## Acceptance criteria

- AC1 Observer does not get management and creation controls on the main journal screens.
  A helper `canManageWorkspace(actor)` (`src/lib/role-access.ts`) = `hasFullWorkspaceAccess(actor)` and not an
  observer (`permissionPreset === "observer"`, not ROOT). It replaces `hasFullWorkspaceAccess` where it gates a
  management or write control on: `/dashboard` («Сегодня»: link to journal settings, «Включить» for disabled
  journals, the close-day card with «Заполнить автоматически»); `/journals` («Настроить набор», bulk create,
  toggles); `/journals/[code]` (rename, toggle, manage documents, automation, create point, sensor toggle);
  the document page (sensor toggle, acceptance management). Reading stays as for management. For every other
  write button: when a write is refused with 403 `observer_read_only`, the observer sees a toast
  «Наблюдатель только смотрит — изменения недоступны» (ru/en/uz) — pure `observerRefusalFrom(status, body)`
  decides, a client listener mounted with the observer strip shows it.
- AC2 Sign-in tokens minted by `issueSession` carry `observerSections` (same rule as the JWT refresh:
  `sessionObserverSections`, elevated for «Войти как»), so the proxy redirects by sections from the first
  request after login.
- AC3 An observer can delete their own account: `/api/account/delete` is in the observer write allowlist.
  `/api/profile/complete` (company questionnaire, rewrites the organization) stays refused — the observer never
  gets the questionnaire (already hidden) and the refusal is the standard 403.
- AC4 The access window derives the position's «авто» from the position's own journal rows (all of them), not
  from the rows left after hiding journals disabled in the organization.
- AC5 Bot journal list and inline search build the ACL actor like the session: a «Разрешение менять настройки»
  holder counts as management (`owner`), an observer keeps the observer preset (reads all, writes nothing).
  Helper `botJournalActor(user)` with unit tests.
- AC6 Journal-side writers of position rows (`settings/journals/[code]/distribution`,
  `settings/journal-responsibles/[code]`, `.../apply-presets`, `onboarding/apply`) reset the ACL cache of the
  organization's people after writing (`resetOrganizationJournalAcl`), so the change shows at once.
- AC7 The doc comment of `isObserverMember` sits above it (not above `NOT_OBSERVER_USER_WHERE`).
- AC8 Matrix `/settings/journals-by-position`: turning «Авто» off, and «Все», tick only journals enabled in the
  organization; disabled journals are marked as such. Pure helper `matrixSelectableCodes(catalog)`.
- AC9 Observer sections checklist uses the design-system `Checkbox`; the observer card uses the surface token
  (`bg-[var(--app-surface)]`) instead of `bg-white`.
- AC10 `createJobPosition` never leaves a position behind when writing its journals fails: the new position is
  removed and the error returned.
- AC11 Behavioural tests replace source-only checks: the entry page and `/mercury` page are loaded with mocks and
  must call `notFound()` / `forbidden()`; the document page's not-found decision lives in a tested helper
  (`journalDocumentVisible`) that the page calls; the bot's ППК «Выполнено», old «Начать смену» and the shift
  buttons are driven through their registered handlers and must refuse an observer without writing.
- AC12 The observer's «home» from the section frame and the header logo goes straight to their first section
  (`cabinetHomeHref`), not through `/home`.
- AC13 A «списком» position with no journal rows: the positions list says «гигиена и медкнижки (по умолчанию)»
  and the employee window's position line says people see the hygiene journal and medical books — matching
  what they really get.
- AC14 Texts: every new or changed visible string in ru/en/uz, `npm run i18n:types` run.
- AC15 Checks: `npm run typecheck` passes; `npm run test:gate` passes (full suite when the gate escalates);
  new or changed tests for AC1–AC13 where code changed.
- AC16 Delivery: one PR from `claude/cool-knuth-x33fyf` (restarted from `origin/master` 23718c392) with
  `origin/master` merged in, squash-merged into `master` once green. No schema change.

## Non-goals

- A read-only mode for every document grid (≈50 clients): writes there are refused by the server and AC1's
  toast explains it.
- Changing who passes `hasFullWorkspaceAccess` elsewhere.
