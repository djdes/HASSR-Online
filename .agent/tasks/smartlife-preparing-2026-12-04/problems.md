# Diagnosed problems

1. HA 2026.12 migrated the private YAML HTTP address into an unconfirmed trial. After five minutes it reverted to port 8123 on wildcard interfaces, while the coordinator kept waiting for its saved loopback port. Recovered only the uniquely identified affected tenant through authenticated HTTP configure/promote commands; owner credentials and Tuya entry were retained. The permanent launcher pins native stable storage and rejects foreign/public listeners.
2. The database retained `preparing` for the second failed authorization attempt because unavailable states were never synchronized. Only pending initial states now become unavailable; authenticated accounts retain collection retries during temporary outages.
3. The dialog initially selected no authorized account, displayed saved badges instead of live state, and could retain an endless loading indicator after a read failure or a click on the already selected account. It now prefers an existing connected account, bounds reads, displays live failure state and does not restart authorization for an authenticated account during an outage.

No binding, journal mode or journal entries were changed during recovery. CI on the actual pinned Linux runtime and the master production deployment remain release requirements.
