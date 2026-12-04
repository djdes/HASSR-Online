# Production inspection networking follow-up

Frozen 2026-12-04 before this follow-up implementation. PR #419 is deployed as master 2143e96. Live verification confirmed preview checks, exact review identity, article format, durable adoption of one real Telegram receipt with no duplicate, and an actual completed dispatcher recommendation to revise. Two environmental weaknesses were found during fresh production verification and must be fixed before final completion.

- **NF1:** A transient dispatcher result-read error keeps the same job waiting and polling until the existing deadline. It must not be presented as a terminal job failure or cause re-enqueue. Explicit worker failure, invalid output and deadline still fail.
- **NF2:** Reachability of the fixed canonical WeSetup target uses public DNS, independent of the hosting network's split-horizon answer 192.168.33.3. Public DNS currently returns 79.137.237.2 and a safely pinned request returns HTTP 200. No private address is allowed; donor fetch policy, TLS hostname verification, redirects and bounds stay enforced.
- **NF3:** Behavioral tests cover public resolver failure/mixed private answers and transient AI read recovery without another job. Run fresh typecheck and targeted gate, green PR and master deploy. Reverify baked build, actual targetReachable=pass, completed queued AI, unchanged on_check status and zero Telegram duplicates. No real review action or purchase.

Scope: placement inspection module, focused regression tests, proof artifacts. No unrelated changes, DNS/environment alteration, schema change or production source patch.
