# Remaining verification

- AC5 (UNKNOWN): the live-price refinement must pass a fresh current gate/typecheck and CI. The earlier PR 410 already passed; its result does not prove subsequent code.
- AC6 (UNKNOWN): user approved one order with a maximum of 1100 RUB. Read-only probe found cached offer 1101 versus live card/basket 1100; the old default guard would reject the exact approved ceiling before sending. Expected: fresh exact-site/format price, one confirmed GGL review matching donor/article/target/anchor, reflected locally. Action: deliver the minimal live-price fix, then send through the actual orchestrator once; use read-only reconciliation after any ambiguous response. Browser preview is unavailable in this runtime.
- AC7 (UNKNOWN): green PR 410 is merged as master 78fc8ce1 and deploying. The live-price refinement also needs green master delivery and baked health verification before sending. Resolve any deployment failure through master.

Corrected during verification: full GGL outgoing/check navigation with an AJAX header returns HTTP 500. The live read comparison proved normal navigation works; native review reads now omit the AJAX header. The native behavioral fixture enforces this contract.
