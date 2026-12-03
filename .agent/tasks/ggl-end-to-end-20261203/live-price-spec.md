# Frozen refinement: actual price before approved send

Frozen before implementation. The user explicitly approved one posudaguide.ru order with article 112653 at a maximum of **1100 RUB**, replacing the earlier proposed 1101 ceiling. No paid request has been sent.

A read-only production probe confirmed the account that initiated the failed order remains an authorized platform administrator. The stored offer/snapshot is 1101 RUB, while the authenticated donor card and prepared native basket quote are 1100 RUB. The default manual pre-send lookup currently prefers that snapshot, incorrectly rejecting the real 1100-RUB order.

- LP1: Default manual pre-send price comes from the authenticated current donor card for the exact site ID/domain and selected format, never the incoming offer snapshot.
- LP2: A mismatched domain, absent/invalid format price, unavailable card or real price over the approved ceiling fails before any paid order submission. Native basket validation remains an independent final price guard.
- LP3: Behavioral orchestration regression reproduces snapshot 1101 versus live 1100 and allows exactly 1100; rejects mismatched domain, missing format and higher price with no submit call.
- LP4: Deliver the small fix through green CI and current master; verify production before one actual approved send. Do not bypass the production lookup through injected fake prices for the real order.

Scope: shared live-price lookup and regression tests, no UI redesign or schema changes. The existing final-send/reconciliation and proof requirements still apply.
