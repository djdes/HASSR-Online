# Smart Life organization onboarding

## Runtime

The website does not borrow Home Assistant's Tuya registration to implement a different client. A private coordinator starts real Home Assistant instances and uses their authenticated configuration API. Each organization has a separate configuration directory, owner, refresh token, local port, device registry and Tuya authorizations. Multiple Smart Life accounts within that organization are separate config entries.

The coordinator and Home Assistant bind only to `127.0.0.1`. Customers use their existing WeSetup session and never receive the Home Assistant owner token, address or UI. Public reverse proxies must not expose coordinator or HA ports.

Runtime state defaults to `~/.local/share/wesetup-smartlife/tenants/<organizationId>` (directories 700, credential files 600). It is outside git and the deployment directory. Back it up as sensitive integration state. Losing it requires app reauthorization; journal entries remain in PostgreSQL.

The runtime launcher pins the assigned loopback HTTP address in Home Assistant's native stable HTTP storage before startup. In HA 2026.12, YAML HTTP settings otherwise become an unconfirmed trial and revert after five minutes to the default public port. The launcher retains an exclusive backup of the previous HTTP document, leaves owner credentials and config entries intact, and rejects public or foreign-port TCP listeners. The runtime smoke test checks that no pending trial/revert exists and repairs a simulated reverted instance while preserving its owner token.

The dialog opens an existing connected account before newer failed attempts. Read requests time out and display an unavailable state; a temporary outage does not ask an already authorized account to enter its User Code again. Failed initial attempts are persisted as unavailable, while connected accounts remain eligible for automatic collection retries.

## Install from master only

First merge the green PR into current master and let the normal deployment apply additive tables and build the app. In the deployed master directory:

```bash
bash scripts/install-smartlife-runtime.sh
pm2 start "$(command -v node)" --name haccp-smartlife-bridge --interpreter none --kill-timeout 10000 -- scripts/smartlife-bridge.mjs
pm2 save
```

Run Node directly as the PM2 executable. PM2's Node wrapper imports the module without running its direct-entry guard, so a process can appear online without opening its health port. The command above preserves the script entry point; verify authenticated `/health` after startup.

The installer requires Linux, Python 3 and network access. It installs verified bootstrap uv 0.13.12, managed Python 3.14.2, Home Assistant 2026.12.0 and that release's own pinned dependencies (including runtime uv 0.13.8) plus Tuya/recorder requirements in user space; no sudo or Docker daemon. Run a later installer only from current deployed master. The runtime persists independently of website deployments.

The coordinator loads `.env` from the application working directory, as the website does. Authentication uses `SMARTLIFE_BRIDGE_TOKEN` if supplied (32+ characters), otherwise a domain-separated HMAC of `INTEGRATION_KEY_SECRET` or `NEXTAUTH_SECRET`. Rotation requires restarting both processes. Neither shared sensor keys nor provider credentials go to the browser.

Optional server configuration:

- `SMARTLIFE_BRIDGE_URL`: website's trusted upstream, default `http://127.0.0.1:8130`.
- `SMARTLIFE_BRIDGE_PORT`: private coordinator port, default 8130.
- `SMARTLIFE_STATE_DIR`: private tenant state root.
- `SMARTLIFE_PYTHON`: supported HA environment Python executable.
- `SMARTLIFE_MAX_ACTIVE_TENANTS`: admission limit for local HA processes (default 64). Set according to measured host capacity; this is not an unlimited shared service. Cold starts are serialized to avoid a startup memory spike.

Once installed, normal master deployment restarts the optional coordinator alongside the website. HA processes are terminated gracefully (then forcibly after seven seconds if necessary) so service restarts do not leave orphan tenant processes.

With `CRON_SECRET` configured, the coordinator calls the authenticated loopback `/api/cron/smartlife-pull` endpoint every minute. Concurrent runs and organization mutations use advisory locks. The existing per-organization sensor ingestion API performs journal/point routing, responsible signer selection and incident deduplication.

## User flow

1. Company-wide management opens Settings → Equipment → Connect Smart Life. Point-only managers and ordinary employees cannot authorize accounts for the whole company.
2. Enter the User Code from Smart Life → Me → Settings → Account and Security, plus a connection label. No app password or developer credentials.
3. Initial private runtime startup may take minutes. The resulting QR is real and short-lived. Scan it using Smart Life on a second screen, approve, then explicitly confirm in WeSetup. Background polling never submits or rotates a pending scan.
4. Bind an authorized temperature entity to an accessible refrigerator/freezer. An existing legacy Tuya Device ID or another active binding must be removed first; authorizing an account never silently replaces it.
5. Verify the physical sensor's operating range and a real recent sample. In the refrigeration journal explicitly enable sensor autofill using the existing control. Existing manual-reading locks apply; QR authorization alone does not enable them.

Only real finite Celsius/Fahrenheit samples within the freshness window are accepted. Provider timestamps are preserved; rereading cached states is not a fresh measurement. Unavailable, stale or future states do not populate a journal. With manual mode enabled, the device snapshot may update but the journal is not automatically filled. Missing active journals/signers do not mark samples delivered, allowing retry while still fresh.

Disconnect revokes that Tuya config entry before removing its bindings. Only mapping records created by the connector are removed; unrelated mappings and completed journals remain. Expired authorization becomes an explicit reauthentication state. Coordinator restarts expire pending QR flows and restore connected tenant runtimes.

## Verification

```bash
npm run typecheck
npm run test:gate
node --test scripts/smartlife-bridge.test.mjs
node --import tsx --test src/lib/smartlife-policy.test.ts src/lib/smartlife-provider.test.ts
```

The schema change automatically escalates the normal gate to the full baseline-aware suite. The PR workflow shards it across four jobs and independently verifies coordinator isolation. Live app scan and the first freezer sample must be recorded separately; mocks do not prove compatibility of an unknown physical model.
