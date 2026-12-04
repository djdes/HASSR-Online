# Smart Life equipment dialog localization — frozen specification

The user has scanned a real QR and seen a temperature. The equipment page and reopened dialog display raw `smartLife.*` keys, including title, status and actions. Existing ru/en/uz catalogs already contain the translations; equipment inherits a restricted client message provider without the smartLife namespace.

- AC1: Deliver the smartLife catalog to the equipment client subtree, including the portalled dialog, for all supported locales. Existing translated strings must render instead of raw keys. Keep the scope local to equipment.
- AC2: Preserve existing authorized connections and sensor readings. Investigate the loading/status screenshot; change state handling only if a current-code defect is demonstrated. Do not disconnect accounts, request another QR, alter bindings or enable journal mode on behalf of this localization fix.
- AC3: Add a meaningful regression exercising the equipment namespace boundary with real ru/en/uz catalogs and Smart Life labels/statuses. Current typecheck, targeted gate and fresh verification pass; no baseline edits or skipped checks.
- AC4: Deliver a green conflict-free PR through master and verify the live release. Keep spec, evidence, problems, raw artifacts and current verdict here. No completion claim while release checks remain pending.
