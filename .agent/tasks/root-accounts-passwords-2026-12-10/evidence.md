# Evidence — demo VIP for a year, root account creation, passwords

Task: `.agent/tasks/root-accounts-passwords-2026-12-10/spec.md` (AC1–AC6). Raw artifacts in `raw/`; the screenshots in
`raw/screens/` stay out of git (`.gitignore`: `.agent/**/*.png`), what they show is described below.

## AC1 — demo VIP for a year: PASS

- `src/lib/presentation-org.ts`: `PRESENTATION_ORG_PLAN_END = 2027-12-10T20:59:59Z` (10.12.2027 23:59:59 MSK), cycle `year`,
  `presentationPlanData()`; points stay 1 (planPoints is counted in root MRR metrics, more points would be fake revenue).
- `prisma/seed-demo-org-vip-year-2026-12.ts`: one-shot, guard `once:demo-org-vip-year:v1`, `--dry-run`, nothing to do without
  demo@wesetup.ru; updates only plan / end / cycle of the account and plan / end of the organization, in one transaction.
- `prisma/seed-demo-org-2026-12.ts` (create path) writes the same plan and both markers.
- `scripts/deploy/run.sh`: runs after the demo-org seed, `timeout 120`, failure does not stop the deploy.
- Local PostgreSQL (`raw/seed-demo-vip-year-local.txt`): fresh DB → vip/year/1pt until 2027-12-10, VIP seed says
  "already done"; production-like state (vip until 2036, no cycle) → dry-run, run, repeat run = "already done".
- `src/lib/presentation-org.test.ts`: 5/5.

## AC2 — `POST /api/root/accounts`: PASS

- `src/app/api/root/accounts/route.ts`: `requireSuperRoot` (others 404), zod v4 via `parseRootAccountInput`, 400 `{error:"invalid", field}`,
  409 `emailTaken`, audit `root.account.create` without the password.
- `src/lib/root-account.server.ts`: one transaction organization + owner (manager, verified, journalAccessMigrated) + account +
  owner membership; then presets, each in its own step (a failed preset is reported in `failed`, the account stays);
  counts are read back from the database.
- `src/lib/platform-access.ts`: `/api/root/accounts`, `/root/organizations/new` and the employee password route are
  superadmin-only for platform staff too.
- HTTP (`raw/http-checks.txt`): anonymous → 404, client → 404, duplicate `ROMASHKA@local.test` → 409 emailTaken,
  invalid body → 400 with field.

## AC3 — presets: PASS

- Pure helpers in `src/lib/root-account.ts` (union of journal sets, union of positions with merged journal codes, venue
  template per sphere, auto codes ∩ enabled set, paid-until defaults), `src/lib/root-account.test.ts` 12/12.
- Venue template code moved to `src/lib/org-template-apply.server.ts`; `/api/settings/onboarding-template` calls it with the
  same arguments and returns the same JSON; tests that read that code now read the shared file (28/28).
- Root creation applies venue templates with `positions: false` (preset positions only, no near-duplicates).
- Local PostgreSQL (`raw/root-account-local.txt`), summary counts equal the rows in the database:

| Case | Plan | Result |
|---|---|---|
| restaurant+bakery, all presets but history, sample staff | VIP, year, 2 pts | 13 journals, 24 positions, 108 access rows, 20 rooms, 21 equipment, 7 documents, 27 staff |
| beauty (no venue template) | trial | 4 journals, 3 positions, 2 documents |
| cafe with 7-day demo history | standard | 24 positions, 12 staff, 34 documents, 160 filled entries, `failed=[]` |
| production, nothing ticked | premium | 45 journals on, nothing else |

  Every owner: role manager, verified e-mail, owner membership, `bcrypt.compare` true, only the hash stored.

## AC4 — `/root/organizations/new`: PASS

- Page + form (`src/app/root/organizations/new/`), «Создать аккаунт» on `/root` for the superadmin.
- Screens: `raw/screens/01-root-button.png`, `02-create-form.png` (spheres «основная», presets, tariff),
  `03-create-done.png` (login link, e-mail, password, counts, copy, card, «Войти как»).
- Texts in ru/en/uz, `npm run i18n:types` regenerated `message-contract.d.ts`.

## AC5 — passwords: PASS

- (a) `/settings/security` card «Пароль» (`raw/screens/05-settings-security.png`): explains the current password cannot be
  shown (hash only), current/new/repeat with show/hide, wrong current → message (`06-settings-wrong-current.png`),
  success → `/login`; new password logs in. API `src/app/api/security/password/route.ts`: 403 while impersonating,
  rate limit 5 / 15 min, no current needed when the user has no password, `sessionVersion` bump.
  HTTP: after the change the other device's session gets 307 to login (`raw/http-checks.txt`).
- (b) root organization card «Пароль» per non-root employee (`04-employee-password-dialog.png`): generate, show, copy,
  note about the hash. API returns 404 for a root user, 400 for a short password, 200 for a valid one; the employee's old
  session ends; login with the new password works; audit `root.employee.password` holds only the e-mail.
- No plain password in the audit table or the dev server log (grep count 0).

## AC6 — checks: PASS (fresh run recorded in `evidence.json`)

- `npm run typecheck`: exit 0.
- ESLint on changed files: 0 errors (1 old warning in `src/app/root/organizations/[id]/page.tsx:743`, not from this change).
- `npm run test:changed`: 80 files, 376 pass, 0 fail (before the platform rules); with `platform-access.ts` changed the gate
  escalates to the full suite (104 related files > 80): the pre-commit hook ran it, pass=8936, fail=0.
- Source-scanning guard tests (31 files + `src/app/*.test.ts` + `src/i18n/*.test.ts`): 500/500; they caught three rules
  that were then fixed: `method="post"` on password forms, `inputMode` on the points field, platform rules for the new routes.
