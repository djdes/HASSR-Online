# Findings addressed
- Existing QR creation required a manual POST. Authorized inspection/settings pages now ensure a default before rendering, scoped through the existing session point resolver; failed scope resolution is forbidden rather than falling back to organization access.
- Existing find-or-create was racy. Scope-specific PostgreSQL advisory lock and creation in the same transaction prevent duplicate default issuance.
- Existing QR metadata can describe a legacy random token or a token signed with an old key. Reuse now checks that the stored hash matches the displayed derived token, without modifying old links.
- Concurrency test fixture originally returned insertion order; the key-rotation regression exposed that it did not emulate the production expiry ordering. Corrected the fixture ordering; all seven regressions pass.
- Main QR rendering derives the ensured token directly, so an older valid default cannot disappear due to the management list's 100-row limit.

- Session point resolution can return organization scope when points are disabled. Both entry pages now independently enforce inspectorTokenVisible before provisioning, preventing a point-scoped user from obtaining an organization-wide default.

- Email lookup now also checks the derived token hash. A repository-level regression (captured mail, no actual delivery) verifies rejection of foreign, revoked, expired, non-QR and legacy-signature records.
- After merging current master, final verification used supported Node 22. The earlier Node 25 after-master run was stopped; its partial log is not a PASS result. Final commands/results are in raw/final-verification.json.
