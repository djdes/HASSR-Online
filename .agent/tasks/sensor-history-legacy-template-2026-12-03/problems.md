# Verification observations

- AC4, initial status UNKNOWN: `npm.ps1` selected the system Node 25 runtime despite the intended PATH. The first typecheck did not complete and was stopped. Minimal correction: invoke npm CLI explicitly with the installed Node 22 executable; no source or check configuration changed. Fresh result: `raw/typecheck-node22.log`.
- Operational setup remains incomplete: read-only production Tuya status query returns 28841002 (IoT Core subscription expired). This blocks live sensor collection independently of AC1–AC3. Restore the cloud project's subscription, then verify an actual reading before enabling sensor mode for the selected equipment.
