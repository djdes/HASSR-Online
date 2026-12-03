# Smart Life QR onboarding — frozen specification

## Scope and architecture

Implement self-service Smart Life connection for WeSetup organizations using the real Home Assistant Tuya configuration flow (User Code + QR), not the expired platform IoT Core project and not a fabricated QR. Run isolated private Home Assistant configurations per organization behind a loopback-only coordinator. Staff use only WeSetup. Multiple app accounts may belong to one organization; different organizations never share Home Assistant configuration, auth tokens, device lists, flows or sensor bindings.

The coordinator is a separate service deployed only from current master. Current server has Python 3.12, no accessible Docker or passwordless sudo; provision a supported managed Python in user space, then a pinned Home Assistant runtime. No root privileges or container daemon required. Do not copy Home Assistant's Tuya registration into a replacement client: invoke its actual integration via authenticated configuration APIs.

## Acceptance criteria

- AC1: Authorized management users can start an organization-scoped Smart Life flow in equipment settings, enter their app User Code, see a real QR, explicitly confirm scanning, renew an expired QR and disconnect. QR sessions expire; secrets and provider errors are not logged or exposed. No Smart Life password is requested.
- AC2: Unauthenticated/non-management users cannot manage connections. All requests use active organization (including ROOT impersonation) and point permissions. A flow, account, device or binding from another organization is rejected before provider operations or writes. Multiple simultaneous organizations remain isolated.
- AC3: Only temperature entities belonging to the selected authenticated Tuya config entry can be bound to accessible non-UV refrigeration equipment. One temperature source per equipment; conflicting legacy Tuya associations cannot silently produce two writers. Binding and disconnection are reversible and affect only that connection's resources.
- AC4: Real finite temperature samples preserve provider timestamps, normalize Celsius/Fahrenheit correctly and reject unavailable/unknown/stale/future readings. Collection writes only the selected organization's equipment and its current active journal through existing scoped sensor ingestion. Duplicate samples are not treated as fresh measurements. Sensor mode/manual lock follows the existing journal control and is never enabled silently by QR authorization.
- AC5: The coordinator binds to loopback, authenticates every request, restricts organization/config paths, persists private runtime credentials outside git and deployment directories, serializes provisioning/config flows, restarts organization processes after service restarts and keeps different organizations' config/state separate. No publicly exposed HA administration UI or arbitrary upstream URL from clients.
- AC6: UI follows current project styling, works on mobile and desktop, and all visible strings/errors/instructions are translated in ru/en/uz with generated i18n types. Existing legacy IoT integration continues working. Connection status distinguishes QR pending, connected, reauthentication required and infrastructure unavailable; no false success.
- AC7: Meaningful automated tests prove two-organization isolation, forged IDs/flows/entities, permissions, QR expiration/restart, explicit scan confirmation, binding ownership, disconnection, actual sample conversion/freshness and collection dispatch. Execute current-code typecheck, targeted/auto-escalating gate, worker tests and fresh verification; keep raw evidence, evidence.md/json and verdict in this task directory. Fix and reverify every non-PASS criterion.
- AC8: Deliver through a green conflict-free PR squash-merged into current master. Install/start the coordinator and supported HA runtime from that master version, configure private server integration and verify live health. Obtain a real QR using the first user's User Code; actual scan and first journal reading require that user's authorization and a suitable physical sensor in the selected equipment. Record these live steps truthfully and never claim completed hardware onboarding before receiving a real sample.

## Non-goals

No device control, Smart Life password login, new mobile app, local Bluetooth transport implementation, sensor firmware changes or unrelated journal changes. No third-party paid subscriptions are purchased. Organization onboarding provisions only the isolation required for that organization; provider outages and missing user confirmation remain explicit states.

## Evidence sources

- Home Assistant Tuya integration: https://www.home-assistant.io/integrations/tuya/
- Actual Tuya configuration flow: https://github.com/home-assistant/core/blob/dev/homeassistant/components/tuya/config_flow.py
- Authenticated configuration API: https://github.com/home-assistant/core/blob/dev/homeassistant/components/config/config_entries.py
- Prior sensor ingestion and manual-lock implementation: src/app/api/external/sensors/route.ts, src/lib/cold-sensor-autofill.ts.
