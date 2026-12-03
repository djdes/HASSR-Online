# GoGetLinks donor-to-order verification — PASS

The approved real order and the final production confirmation path are verified. No paid retry was made.

## Real order

- Remote review: 25533562, campaign 884931, posudaguide.ru / site 277722.
- Actual price: 1100 RUB, exactly within the user's explicit 1100-RUB approval.
- Saved article: 112653, now attached locally.
- Canonical target: https://wesetup.ru/journals-info/uv_lamp_runtime.
- Anchor: «бактерицидный журнал онлайн».
- Local order: cmx7f5nkn0016b1tsev6w3jp6, remote ID retained by normal sync; latest local status in_progress. GGL lists it in outgoing proposals. Publication/webmaster acceptance is not claimed.

The normal production createManualGglOrder ran with the original active platform administrator, original failed order/idempotency key and saved article. No mocked price/upload/submit dependencies were used. The native basket created one real order. The first strict confirmation did not recognize the outgoing table without URL/anchor columns; read-only reconciliation found review 25533562 and the empty basket, then an atomic guarded local repair attached the ID and article with attributable audit. There was no second purchase or webmaster message.

## Delivered fixes

PR 410 delivered native basket/add/buy submission, strict IDs, safe uncertainty handling, recoverable failed idempotency, ordinary review navigation (AJAX caused live HTTP 500), and no post-order message before confirmation. PR 412 replaced the stale 1101-RUB incoming offer with the current exact-site/domain/format price of 1100. Both reached green master and production.

PR 414 handles the observed outgoing article row without URL/anchor columns only through the exact donor/campaign/article and a freshly verified saved article. Visible URL/anchor fields remain strict. It was green and mergeable, had no review objections, and was squash-merged as df655b4928c56180ee2b967cd991d0d3169fe4cd.

## Fresh verification

- 113 related tests in 7 files passed, then fresh pre-commit reran all 113 successfully.
- Local Node 22 typecheck exited 0.
- Final head 133cc7dce37e5b76910e5188a5688060a1326fbe passed Linux Node 22 typecheck, targeted tests and Ralph routing in run 47116217399.
- Master deploy run 47117763450 succeeded.
- The final deployed native client replay returned PASS: baked build df655b4, HTTP 200, DB OK, real review 25533562, price 1100, four GETs, zero paid requests/messages. The interceptor forbids every POST, so confirmation is proven without a new purchase. See raw/production-final-replay.js and raw/production-final-replay-result.txt.
- The local current-code replay also passed against the real GGL registry with four GETs, prior to delivery (raw/read-only-replay-result.txt).

Actual HTTP/business/orchestration/native-GGL behavior was exercised. Browser preview was unavailable in this runtime; an interactive browser click sequence is not claimed. Normal external failures and later webmaster decisions remain external conditions.

AC1-AC7: PASS. Live-price LP1-LP4 and outgoing-confirmation OC1-OC4: PASS. No remaining in-scope verification blockers.
