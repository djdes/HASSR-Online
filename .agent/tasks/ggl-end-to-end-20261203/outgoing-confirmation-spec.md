# Frozen refinement: outgoing article confirmation

Frozen before implementation. Exactly one approved order was sent after master 397d0d69 deployed. A read-only reconciliation found real GGL outgoing review **25533562**, campaign 884931, posudaguide.ru, article 112653, price 1100 RUB; basket is empty. Do not send or buy again.

Observed outgoing `propocal` row has site, campaign link, article link, type, price, elapsed time and actions, but no URL/anchor columns. The native confirmation expected those columns and safely left the local order sending instead of falsely confirming. This final parser defect must be corrected.

- OC1: Confirm outgoing articles without URL/anchor columns only through the exact donor, explicit campaign link and expected article ID, with the current saved article independently proving its campaign and exact canonical target/anchor.
- OC2: Keep visible URL/anchor checks strict. A different campaign, article, target or anchor and ambiguous rows remain unconfirmed; never infer success from a generic HTML page or retry a paid submission.
- OC3: Reconcile local order cmx7f5nkn0016b1tsev6w3jp6 to observed remote review 25533562 after all read-only guards pass, using an atomic sending/null-ID update and an attributable audit. No additional paid request or webmaster message.
- OC4: Add behavioral regression from the observed outgoing row, rerun current typecheck/targeted gate/fresh verification, deliver green master and verify production. Overall task is PASS only after these and the prior criteria pass.
