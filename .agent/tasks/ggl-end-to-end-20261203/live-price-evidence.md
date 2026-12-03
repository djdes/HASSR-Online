# Live-price refinement evidence

User approval: one posudaguide.ru order, existing article 112653, maximum **1100 RUB**. No second permission is required for this exact action.

`raw/approved-preparation.js` ran read-only against the deployed application's database and connected GGL account. It resolved the original initiating account through the real platform access code and verified current spend authorization. Result (`raw/approved-preparation.txt`): local order is failed with no remote ID, article remains 112653, cached incoming offer is 1101 RUB, current article/card price is 1100 RUB. Zero paid requests were made.

The production default manual price lookup now reads the authenticated card for the exact donor ID and verifies its domain. It selects the price for the requested placement format and fails closed on a missing/invalid price. The independent final native basket guard remains in effect.

Behavioral regression invokes the default lookup through the actual manual order orchestrator, with a stale-snapshot read configured to fail. Live 1100 passes the exact 1100 ceiling; mismatched donor, missing format, invalid amount, live 1101 and expired session all stop before order claim/submission. Initial fixture failure came from a cross-VM object-prototype comparison; individual field assertions fixed the fixture and rejection predicates now require the expected 422/auth outcome.

Current local checks: Node 22 `npm run typecheck` exited 0; `npm run test:gate` passed 41 tests in two related files (`raw/live-price-typecheck.txt`, `raw/live-price-gate.txt`). A separate fresh verification was started; final exact-head CI and delivery are still required. Overall task remains UNKNOWN until the price fix is delivered and the approved real order is confirmed.
