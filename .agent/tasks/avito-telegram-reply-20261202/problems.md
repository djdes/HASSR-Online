# Problems and corrections
- First regression run exposed use of the legacy flat dictionary helper. Replaced with the current JSON catalog loader; all 26 routing/service regression tests passed.
- First targeted gate: 330 passed, one catalog normalization check failed because checked-out generated catalogs used CRLF. Ran the repository `npm run i18n:locales` generator; no substantive unrelated translation changes.
- npm ci installed dependencies but its POSIX prepare command failed under cmd.exe. Reran `npm run prepare` with Git Bash; hooks were installed and not bypassed.
- Existing remote Avito branch had already been squash-merged as #320. A normal merge conflicted with later master UI changes; aborted it, then reconciled only ancestry using the ours strategy, retaining the current master tree and this fix.
