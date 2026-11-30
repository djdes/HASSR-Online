# Similarweb tab cache (frozen)

Scope: cache the existing competitors matrix in browser memory, scoped to the authenticated ROOT user. No API, database, design or SEO strategy changes.

- AC1: Returning to the tab within five minutes restores the last successful matrix without another matrix GET.
- AC2: An older matrix remains visible while it refreshes on return; a failed refresh preserves it and can be retried.
- AC3: Manual refresh and all existing mutation refreshes bypass freshness and update the cached matrix. Older overlapping requests cannot overwrite a newer refresh.
- AC4: Cache entries cannot be reused by another ROOT user. Existing server authorization stays in place. Nothing is persisted to browser storage.
- AC5: Typecheck, targeted gate and focused cache behavior tests pass on the current code.

Verification: behavioral tests for freshness, stale data, request deduplication, forced refresh, races, failures and user isolation; inspect component wiring and rerun typecheck and targeted gate in a fresh pass.
