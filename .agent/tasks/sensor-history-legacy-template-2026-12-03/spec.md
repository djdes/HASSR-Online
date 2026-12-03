# Sensor history without retired template — frozen before implementation

Scope: repair the temperature chart error reported on site, and keep collection/status compatible with current sensor storage. No schema, device configuration, Tuya credentials, journal mode or unrelated UI changes.

- AC1: Authorized temperature chart requests work without temp_control. Read compatible legacy temperature entries and the latest real sensor mapping; return empty points when no readings exist, never fabricated zero readings. Keep organization, point and period checks.
- AC2: Legacy Tuya collection prefers cold_equipment_control and can fall back to temp_control. Missing retired template alone cannot prevent collection.
- AC3: Equipment status uses the newest real temperature reading from mappings or legacy Tuya history; merely pairing a device does not imply online.
- AC4: Regression tests cover missing legacy template, empty/invalid history, mapping freshness/deduplication, scope protection and collection template preference. Typecheck and targeted gate pass. Fresh verification and evidence required before completion; deliver through master.
