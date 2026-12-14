# Verification
AC1 PASS. Server-rendered label and QR phone previews in ru, en, uz. Food retained. Explicit selection, shared style, missing category and mixed company tested.
AC2 PASS. Office and point views share coverage rules. Empty coverage resolves to all existing and future points. Staff editing still uses staffScopeWhere. Limited viewers get names for their point only, as on the point page. No changes to work locations, permissions, QR rosters or journal generation.
AC3 PASS. Read-only production snapshot evaluated against the current helper. Five office employees. Director present on seven of seven points, three managers cover one, two and four points with no overlap. No production writes. No personal data in artifacts.
Fresh checks after private npm ci and prisma generate: npm run typecheck, npm run test:gate, node scripts/i18n-types.mjs --check, 62 focused tests, git diff --cached --check. See raw.txt. No authenticated browser session used.
