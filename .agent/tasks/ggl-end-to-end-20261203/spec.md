# Full donor-to-webmaster order verification

Frozen 2026-12-03 before implementation.

## Objective and scope

Audit and exercise the real manual donor flow shown by the user, from selecting posudaguide.ru through prepared WeSetup article, canonical link/anchor registration, article upload/reuse, order composer, submission and resulting order registry. Inspect shared planned-slot/chat callers and cover their shared integration in regression tests. Fix concrete defects found in this path, without UI redesign, schema changes or unrelated SEO strategy changes.

## Acceptance criteria

- **AC1:** The selected site's ID/domain/campaign, live article price, chosen canonical public target, anchor and saved article remain consistent from selection to submission. Use the already prepared article 112653 where applicable, without duplicate article creation.
- **AC2:** Every native order step follows the observed authenticated GoGetLinks form/JS contract, preserving required fields, tokens, encoding and same-origin action. Opening an attach/composer page or receiving arbitrary HTTP 200 HTML must never be treated as an accepted order.
- **AC3:** A confirmed remote order is reflected locally with the matching remote ID and donor/article/campaign. Rejected forms, auth failures, changed price and unavailable donors yield explicit failures; ambiguous/lost submission responses require reconciliation and cannot trigger blind paid retries.
- **AC4:** Stable idempotency and duplicate-click protections apply across manual, chat and planned-slot callers. A definitive pre-submit failure is recoverable; a previous successful or ambiguous send is never sent again blindly. Existing state must not falsely show success or freeze the user on a cached failed attempt.
- **AC5:** Behavioral contract tests and an integrated orchestrator/API regression cover success, service validation, auth/HTTP errors, missing IDs, duplicate clicks, safe retries and lost-response handling. Typecheck and the targeted gate pass on current code; perform a fresh verification pass and record evidence/raw artifacts/verdict.
- **AC6:** Perform a real end-to-end submission only after explicit approval of the concrete donor, article and current maximum charge, unless the user supplies clear equivalent authorization during this task. Prepare all work first. Before approval, only read-only composers and free article/anchor operations may run; do not send a webmaster message. If approval is pending, mark this criterion UNKNOWN rather than claim end-to-end success.
- **AC7:** Deliver fixes through a green, mergeable PR into current master. Verify the baked production health SHA after deployment. No hot patches or unmerged server application code.

## Verification discipline

Record the observed external contract without credentials, cookies or live tokens. Use injected HTTP fixtures to exercise the exact native path, not an unverified api-anything fallback. Verify the current application and current command results rather than prior success claims. Keep fixes minimal and all task artifacts here. External-service conditions can fail in normal operation; do not promise they can never produce errors.
