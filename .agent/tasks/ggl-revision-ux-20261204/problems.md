# Findings and fixes

- The registry used a truncate button without a width constraint inside an auto-layout table cell, allowing its text to paint across other columns. The fixed table column layout, constrained labels and portaled wrapping tooltip contain both publication and target URLs. Collision padding keeps the full URL inside the viewport.
- The registry's separate legacy revision form never called analysis. Removed that divergent entry path: the button now opens the real review dialog in revision mode, obtains fresh checks and reuses an existing AI result/job or starts one analysis. Explicit sending remains a separate action.
- Polling previously reinserted the AI draft on every response. A user-edit marker now preserves manual input across polling and refreshing. Closed-dialog generations cannot start a late analysis or replace another dialog's state.
- The composer was allowed to shrink. It now reserves 160px on desktop / 112px on mobile in a non-shrinking footer. Full successful checks/comparisons and AI reasons are collapsible; the short verdict and non-pass checks are visible first.
- Fresh mobile verification caught compressed implicit grid rows painting pane contents over one another. Mobile rows now size to their content; desktop panes use a single bounded scrollable row. Final 375×667 verification confirms no overlap and visible actions.
- The first unit harness tree traversal recursed to its root for undefined children; fixed the harness without weakening assertions. All five behavioral cases pass.
- A T3 resize briefly failed because the desktop did not draw the background page. Reported through t3_feedback; showing/retrying the same tab succeeded. Theme verification sets both the actual shell and root theme attributes. The owned tab and fixture server are closed.

Current artifacts: raw/dialog-tests-final.txt (5/5), raw/gate.txt (308/308 across 72 related files), raw/browser-checks.json. Final typecheck, master CI/deploy and production proof remain required before completion.

- Both the final local typecheck and PR CI found the same new type error: the project's generated translation interpolation contract expects a string for the plain check-count placeholder. Convert the small integer to String at that call site; keep the translation/type contract enforced. No tests or diagnostics are bypassed. Re-run fresh typecheck and the targeted gate before merging.
