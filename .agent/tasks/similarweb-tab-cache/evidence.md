# Evidence

- AC1: `raw/cache-tests.log` proves fresh data is returned without another fetch. The workspace mount restores `peek(cacheUserId)` before `loadMatrix(false)`.
- AC2: Tests prove stale data stays readable during a pending refresh and survives a failed refresh. The component only replaces matrix state after success.
- AC3: Tests prove forced refresh bypasses freshness and old requests cannot overwrite the cache. All existing mutation and manual refresh call sites use `loadMatrix()` (default force=true); only the mount uses false. The component request counter ignores old responses and unmounted requests.
- AC4: User isolation test includes an old user's pending response arriving after the user switches. Page authorization still calls requireRoot; the server supplies the user ID and keys the component by it. Cache uses memory only.
- AC5: Focused tests: 6 passed. Targeted gate: 1 test file, 6 passed. Typecheck and fresh verification results are recorded in raw artifacts and verdict.json.

No schema changes, UI copy changes, shared HTTP cache or browser storage. Browser reload intentionally clears the cache. No interactive browser verification was run.

Environment setup: npm ci installed dependencies but its Unix prepare script failed under cmd.exe; prepare was successfully rerun using Git Bash, followed by prisma generate. No dependency files changed.
