# Smart Life QR onboarding evidence (verification in progress)

Frozen acceptance criteria: `spec.md`.

- AC1: User Code onboarding, server-issued QR rendering, explicit scan confirmation, expiration/renewal and disconnection are implemented. Executed handler/coordinator fixtures verify provider-issued payloads and no automatic scan submission. Actual authorization requires a live user scan.
- AC2: API session/management/company scope guards run before provider operations. All connection and binding queries constrain active organization. Fixtures cover unauthenticated/employee/point-only access, impersonation, foreign connection IDs for every action and forged binding IDs.
- AC3: Entity lists require the authorized HA config entry. Binding checks equipment organization, point, refrigeration type and conflicting legacy ID. Unique constraints protect equipment/source assignments. Cleanup only deletes connector-owned mappings; other accounts and journals remain. Fixtures verify these paths.
- AC4: Measurement tests cover original timestamps, Celsius/Fahrenheit, zero/negative values, unavailable/stale/future states and duplicate delivery. Collection tests verify per-org bearer dispatch, disabled-mode behavior and retry for absent active journals. Live hardware not yet tested.
- AC5: Coordinator tests verify two tenant directories/flows, concurrent first loads, multiple accounts, restart recovery, private bearer auth, path restrictions, entry isolation and credential-free public state. Private HA adapter/runtime installation still needs a live master smoke test.
- AC6: Russian/English/Uzbek dictionaries and generated contracts are updated; equipment settings expose the localized dialog and include mapped sensor readings in existing graph/status. No provider password or HA administration interface is exposed.
- AC7: Initial and fresh typechecks exited 0; final post-master checks are in progress. Handler/policy/provider tests: 17 passed, 0 failed (`raw/smartlife-tests.log`). Coordinator tests: 11 passed, 0 failed (`raw/worker-tests.log`). The first implementation commit passed the installed staged pre-commit selector: 328 tests across 74 related files. The schema automatically escalates the regular gate to the full baseline-aware suite; full gate and PR CI remain release gates.
- AC8: Pending green PR, master merge, runtime installation, live health and user authorization. Do not claim completion or an attached freezer before these steps.

No live credentials, QR payloads or device measurements are stored in this task bundle. Synthetic fixtures are test data. Logs are normalized to UTF-8 after their commands finish.
