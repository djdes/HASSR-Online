# Cleaning checklist visibility — frozen 2026-12-04

Problem: room cleaning scopes configured under Objects and rooms are missing from the cleaning journal and employee QR forms; only a numbered first item may appear.

Acceptance criteria:
- AC1: Legacy string, structured `{label, requirePhoto?}`, and mixed scopes retain every valid nonblank step, order, and photo overrides through room → journal → room editor. Journal display and print/PDF show labels, never objects or dropped steps.
- AC2: Employee cleaning QR/task forms show the configured room's full current/general checklist and readable labels. Room lookup remains organization-scoped; date and room context select the appropriate cleaning type. Verify both legacy and modern room steps.
- AC3: Saving/reopening the room from the journal cannot silently erase its steps or per-step photo settings. Existing journal marks and completed work are preserved. No schema migration or destructive production data repair.
- AC4: Meaningful regression checks reproduce the discovered failures and pass after fixes; fresh typecheck and targeted gate pass on final current code. Evidence includes source audit and production read-only diagnosis where access is available.
- AC5: Merge a green, mergeable PR into current master, verify production deploy SHA and health, and report findings and limits honestly.

Scope: cleaning scope serialization/presentation and directly related QR behavior; do not redesign screens, alter unrelated journals, or change authorization rules. No delegates requested. Preserve preexisting submodule worktree changes.
