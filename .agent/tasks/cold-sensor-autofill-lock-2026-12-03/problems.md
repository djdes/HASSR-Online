# Verification findings and fixes

- Legacy Tuya collection used UTC day/hour for cold readings. Fixed to use the organization's timezone and the document's responsible user.
- Comment PUT could write stale client temperatures over a concurrent sensor update. Sensor-mode writes now lock the row and update normalized corrections only.
- Equipment configuration synchronization could rewrite stored readings. It now skips entry synchronization in sensor mode.
- Point-scoped users could receive organization-wide device names. Device lookup now scopes by the session's points.
- Generated palette/borderless catalogs were stale after UI changes. Regenerated with repository tools; design checks pass.
- Initial extra-locale normalization check failed on CRLF artifacts. Regenerated locale artifacts; i18n check passes (107 tests).

Final typecheck and automatic full gate pending. No completion verdict issued yet.

Additional findings resolved: catch-up now rejects sensor-mode batches with explicit 403; ordinary auto-fill cannot be re-enabled even when the previous flag was true. Initial full Windows gate: 8073 pass / 17 fail. Unrelated LF-dependent source assertions pass after checkout normalization. Deploy fixture paths and organization path comparisons now work on Windows without skipping assertions. IndexNow non-fatal CLI test passes on supported Node 22 (Node 25 crashed in libuv). The 37 affected portability tests pass. No baseline changes or disabled tests. Fresh current-master typecheck pending; complete Linux CI matrix required before merge.
