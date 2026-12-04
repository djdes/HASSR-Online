# GGL donor editorial result polling

Frozen before implementation, 2026-12-04. The screenshot reports a dispatcher status-read failure after 24 seconds during donor selection for /journals-info/product_writeoff.

- **AC1:** Inspect the real selected slot, persisted editorial job and current dispatcher status without purchasing, approving, accepting or sending any webmaster message. Distinguish a transient result-read failure from a worker failure.
- **AC2:** A transient dispatcher read exception keeps the same persisted job waiting under the existing deadline. Do not clear, re-enqueue, report terminal failure or treat a failed read as an editorial approval/fallback. A later successful read applies the actual verdict. Existing valid-output filtering, explicit worker failure, invalid response and expiry behavior remain enforced.
- **AC3:** Behavioral tests exercise transient failure → same-job recovery, no fallback on unreadable status, and explicit terminal failures. Preserve the planner's existing waiting/polling behavior and spending/approval gates. Recover the actual targeted preparation if safely possible; no paid or external messaging action.
- **AC4:** Run fresh typecheck and targeted gate, retain evidence.md/json/raw, deliver through green conflict-free master and verify the actual baked production code and real editorial/slot state. Do not claim completion until all criteria PASS. No schema or production source patch.

Scope: editorial resume error handling and focused regression tests; necessary recovery through the existing planner preparation path only. No SEO priority/anchor/budget change, new paid order or unrelated refactor.
