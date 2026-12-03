# GoGetLinks donor-to-order verification

Current verdict: **UNKNOWN / work in progress**. Do not treat this bundle as full end-to-end completion.

Observed in the connected GGL account: campaign 884931, donor 277722 / posudaguide.ru, uploaded article 112653, canonical target `/journals-info/uv_lamp_runtime`, anchor «бактерицидный журнал онлайн». The existing failed local order is `cmx7f5nkn0016b1tsev6w3jp6`. Its stored offer is 1101 RUB; the verified native basket quote is 1100 RUB.

The article chooser only selects an article; native catalog JS adds it to the campaign basket and submits a separate `/searchSites/buy` POST with `campId` and `typeOpenComp=0`. The old implementation POSTed the chooser and accepted arbitrary HTML without a remote order ID. Full review-page navigation also requires navigation headers: the live service returns HTTP 500 for outgoing/check pages with the AJAX header. Both defects are fixed.

The current native implementation passed a live preparatory run through article/campaign/link/anchor/basket verification. A transport interceptor blocked the final buy request before any network request to that endpoint. No webmaster message was sent; the local failed order was unchanged. See `raw/live-preflight-after.txt` and the executable guarded probe `raw/dryrun/live-free-upload.ts`.

Behavioral regressions cover native basket/add/buy payloads, matching remote article/URL/anchor/ID/price, response loss with and without reconciliation, HTTP/auth/HTML responses, changed price, foreign basket/article, concurrent manual retry claims, confirmed cached orders, failed versus uncertain attempts, non-success API responses, and delaying post-order messages until confirmation. Sync reconciliation now requires an unambiguous donor/target/anchor match.

Validation: the fresh targeted gate passed 106 tests in 8 related files (`raw/fresh-targeted-gate.txt`). A subsequent focused run passed 27 order tests after adding the uncertain-message regression (`raw/final-orders-tests.txt`); pre-commit then passed all 106 tests on the final implementation. Linux Node 22 CI passed typecheck, targeted tests and Ralph routing for `a116d252c81364ca30e5a71e0e9632bed043ca25` (run 47101432136, `raw/ci-a116d252.json`). The old local typecheck session has no recoverable final exit result; no local pass is claimed. Fresh master `4f74a26c` was merged without conflicts; verification of that updated head and master/deployment delivery are pending.

AC1–AC4: PASS for observed preparation and behavioral tests. AC5: UNKNOWN until current typecheck/final gate completes. AC6: UNKNOWN; explicit approval requested for exactly one real order at current 1100 RUB, maximum 1101 RUB. AC7: UNKNOWN until green PR merge and baked production SHA verification. The browser preview is unavailable in this runtime; an actual interactive UI send has not been verified.
