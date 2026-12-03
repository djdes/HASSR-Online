# Verification findings and fixes

- Initial implementation helper used Windows stdin encoding and CRLF offsets incorrectly. Restored the two affected files from HEAD, reapplied edits with UTF-8 files and LF normalization, fixed translated strings, then reran the 12 task tests successfully.
- Initial targeted gate automatically escalated because the recipient module and translations affect more than 80 related test files. The Windows process did not find bash; supplied the installed Git Bash directory in PATH and reran the unmodified gate with bounded test concurrency. No checks were disabled.
- A fresh fetch brought an unrelated current-master SEO change. Fast-forwarded to it before final verification. The design generators reported stale generated palettes; regenerated them with the repository commands and reverified their tests.
- Browser fixture initially lacked the Node process shim expected by a bundled dependency. Added the fixture-only shim. Both real dialogs now render and pass computed field-color checks in light/dark without any production writes.

Final acceptance verdict is recorded separately after all required checks finish.

- The provided shared dependency tree contained an old generated Prisma schema, producing baseline-wide missing-field errors in typecheck. Created a local Prisma client directory and regenerated it from the current schema, preserving other tasks' clients. Re-ran typecheck afterward.
- The full test runner exceeded the small-task scope. Used the gate's built-in `TEST_CHANGED_MAX_TESTS=120` option (all 89 selected tests retained; core/file-count escalation unchanged) and reran to 439 passed, 0 failed. Initial tests run during dependency isolation were discarded and rerun after it completed.
- Additional locale checks compared CRLF checkout files against LF-generated JSON. Re-ran `i18n:locales` and `i18n:types`; both generator checks now pass, with no semantic changes to the extra locale catalogs.
- The fresh typecheck found one shared-predicate caller in internal support alerts, which does not select email. Switched that caller to the existing `isSupportStaff` role helper, keeping internal support access intact while email/Telegram use the explicit notification policy. The targeted gate was rerun afterward: all 439 checks passed.
- Missing local packages (Sentry, IMAP/mail parser, Telegram client, socks) were installed at the lockfile versions in an isolated temporary dependency directory. No dependency manifest or lockfile changed. Final `npm run typecheck` passed with exit code 0.
- Synced with master again through `7758035c`, without conflicts. Regenerated all locale/type/style artifacts after Git restored Windows line endings. On resulting head `e02a26d2`, a fresh typecheck passed (exit 0) and all 89 targeted files passed (439 checks, 0 failures). No acceptance criteria remain unproven.

## Full CI follow-up after #399

The deployed master `5d4300f9` is healthy and its typecheck/targeted CI job passed. The automatic full shard 2/4 found one additional failing SSR fixture: `actual organization page retains ROOT gate, tenant reads, totals, custom values and PDF eligibility in all locales`. Reproduction confirmed a strict expected-domain assertion still lists three domains, while the actual page correctly adds `staffManagement` for employee role labels. AC5 is reopened until this fixture is updated and rerun. No baseline exception or skipped assertion is permitted; see the frozen follow-up spec.

Resolved: updated that strict expectation to the four required domains and added an assertion for the localized employee edit action. All seven existing SSR/API fixtures pass across ru/en/uz, with their prior ROOT, tenant, totals and PDF assertions retained. Typecheck passed again. Production application code and the legacy-failure baseline are unchanged; AC5 is PASS again.
