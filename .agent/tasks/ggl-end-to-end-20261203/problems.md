# Remaining verification

- AC5 (UNKNOWN): local Node 22 typecheck has no final result yet. Expected: current code typechecks and fresh targeted tests pass. Action: inspect the final result and exact-revision CI; fix any real failure and reverify. Source: changed GGL client/orchestrator/API/tests.
- AC6 (UNKNOWN): the real paid send is awaiting explicit approval. Reproduction: the guarded native probe reaches `/searchSites/buy` and blocks it locally; no remote order can exist from this probe. Expected after approval: one confirmed GGL review matching donor/article/target/anchor, reflected locally. Action: send exactly the approved tuple through the actual orchestrator once; use read-only reconciliation if response is ambiguous. Browser preview is unavailable in this runtime.
- AC7 (UNKNOWN): PR/master delivery has not occurred yet. Expected: green, mergeable PR squash-merged into fresh master and baked health SHA matching the deployed master commit. Action: complete CI, merge, wait for the deployment and probe health.

Corrected during verification: full GGL outgoing/check navigation with an AJAX header returns HTTP 500. The live read comparison proved normal navigation works; native review reads now omit the AJAX header. The native behavioral fixture enforces this contract.
