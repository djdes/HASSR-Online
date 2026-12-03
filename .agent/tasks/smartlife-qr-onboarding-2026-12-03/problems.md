# Verification observations

- The initial live prerequisites probe found no accessible Docker daemon or passwordless sudo. Resolution: use a pinned, supported Python and real Home Assistant in user space; no privileged installation is required.
- Code review found concurrent first loads could create separate in-memory tenant objects. Fixed by sharing each tenant's in-flight load promise and serializing atomic state writes. A concurrent two-account regression now passes.
- Code review found scan polling must not submit Home Assistant's scan step: failed submissions rotate its QR. Fixed: GET only reads state; only the explicit scan-confirm button submits. Expiration/rotation tests pass.
- Code review found provider state snapshots must not be updated before enabled ingestion because that would replace the incident detector's previous sample. Fixed: manual-mode collection updates the snapshot directly; enabled ingestion updates it through the existing sensor handler.
- Initial Node 22 typecheck completed with exit 0. A fresh pass follows the final source edits. The provisional full gate was stopped after later source edits so its mixed-snapshot result is not used as evidence; the mandatory pre-commit gate will rerun the full suite against the final staged implementation. No checks, tests or baseline entries are skipped or disabled.
- Live Home Assistant protocol compatibility, app scan and physical sensor readings remain unverified until master deployment and user authorization. Mock results do not prove these live criteria.
