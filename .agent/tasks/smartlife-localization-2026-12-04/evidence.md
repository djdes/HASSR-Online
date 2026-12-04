# Smart Life localization evidence

The settings layout sends a limited namespace set which did not include smartLife. A dedicated equipment layout now adds that catalog through the existing merging provider, preserving parent catalogs and dialog context. Existing copy is used; equipment status/header copy now reuses existing translated sensor/type labels in every locale. No new dictionary keys or contract changes are needed.

Regression: actual SmartLifeConnect trigger plus dialog/status copy under the equipment layout namespace selection and real catalogs passes for ru/en/uz with no next-intl errors or raw smartLife keys. Existing common/settings messages are retained. User reports a successful QR scan and a displayed device temperature. No account, journal, binding or mode was changed by this fix. Reopened loading/preparing states were inspected, but no separate persistence defect was reproduced.

Typecheck/fresh gate and a green master release remain required. Do not claim completion yet.

Fresh direct current-code typecheck: exit 0 (raw/fresh-typecheck.log). Targeted gate: 116 passed, 0 failed across 38 related files. The preliminary TS2769 in an extra test-fixture method is preserved in raw/typecheck-before-router-fixture-fix.log and fixed with the exact installed AppRouterInstance contract. The final installed pre-commit gate and Linux CI verify the committed source. Release remains pending.

Installed pre-commit verification of the final source passed 116/116 tests across 38 files. No tests were skipped or baseline entries changed.
