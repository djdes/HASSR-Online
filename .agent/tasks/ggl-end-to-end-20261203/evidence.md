# GoGetLinks donor-to-order verification

Overall verdict: UNKNOWN until final confirmation-parser delivery. The approved real order itself is confirmed.

The user approved one order up to 1100 RUB. After master 397d0d69 deployed, the normal production createManualGglOrder ran with the original active platform administrator, existing failed order/idempotency key and saved article. No mocked price/upload/submit dependencies were used.

GGL created review 25533562 in campaign 884931 for posudaguide.ru / site 277722, article 112653, actual price 1100 RUB. Canonical target: https://wesetup.ru/journals-info/uv_lamp_runtime; anchor: «бактерицидный журнал онлайн». The outgoing row explicitly links the campaign and article. The current saved article independently proves its campaign and exact target/anchor. See raw/confirmed-order.txt, raw/confirm-approved-existing.js and raw/reconcile-approved-result.txt.

The outgoing row omits URL/anchor columns. The strict parser therefore left the order sending after the one successful paid request. Read-only reconciliation found the real row and empty basket; no paid retry was made. An atomic guarded database reconciliation attached remote ID 25533562, price 1100 and article status attached, with an attributable audit. Subsequent normal sync retained that remote ID and moved the local status to in_progress; this does not prove publication or webmaster acceptance.

PR 410 delivered native basket/add/buy submission, strict remote ID confirmation, safe uncertainty handling, recoverable failed idempotency, ordinary review navigation (AJAX caused live HTTP 500), and no post-order message before confirmation. PR 412 replaced the stale 1101-RUB incoming offer with the current exact-site/domain/format price of 1100. Both PRs passed Linux Node 22 CI, types, targeted tests and Ralph routing and are merged/deployed. Baked 397d0d6 health returned HTTP 200 and DB OK (raw/production-health-final.txt).

Current refinement confirms outgoing article rows without URL/anchor columns only through the exact donor/campaign/article and a freshly verified saved article. Visible URL/anchor columns remain strict. Regression covers success, existing-order replay, lost response and wrong campaign/article/body/visible anchor.

The current native code passed a live read-only replay of real review 25533562: four GETs, zero POSTs, zero paid requests/messages, correct ID and 1100 price (raw/read-only-replay-result.txt). Current targeted gate passed 113 tests in 7 files (raw/outgoing-gate.txt). Current local typecheck was started; its final result and exact-head CI must be checked before merging. Browser preview was unavailable in this runtime; an actual interactive browser click sequence is not claimed. The real production business/orchestration/native-GGL path was exercised.

AC1-AC4 and AC6: PASS. AC5: UNKNOWN pending final current typecheck/CI. AC7: UNKNOWN until the confirmation refinement is green, merged and deployed with baked health verification. Do not claim all criteria PASS before those finish.
