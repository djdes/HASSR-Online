# SSR fixture follow-up — FROZEN before implementation

The deployed feature passed targeted tests and typecheck. The automatic full CI shard additionally found a strict SSR fixture expecting the old three translation namespaces on the organization page. The new employee editor legitimately requires `staffManagement` as the fourth namespace.

- F1: Keep the strict namespace assertion, updated to include the required staff domain, and assert the translated edit action for ru/en/uz.
- F2: All seven existing organization SSR/API fixture tests pass, retaining ROOT, tenant, financial and locale assertions.
- F3: Current typecheck and targeted gate pass. No production application behavior or test baseline is changed.
