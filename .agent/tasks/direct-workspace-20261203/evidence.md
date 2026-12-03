# Evidence

Frozen scope: spec.md. Feature location: /root/yandex-direct.

Implementation:
- direct-workspace.tsx composes existing AdStudio (creation, quality checks, AI gateway generation, explicit transfer and launch) with live campaign management and existing DirectStatsClient. Radix tabs provide keyboard navigation. Editor remains mounted across tab changes. Owner-only creation; SEO delegates retain live read/statistics access.
- campaigns route uses requireRoot and an explicit isRoot mutation guard, plus an owner-only POST platform ACL rule before the general SEO route rule. Existing routes remain intact.
- direct-campaign-management.ts rereads selected campaign before every mutation; validates ID/name/state/type; checks per-item errors and returned ID; resume requires explicit confirmation. No retries. Renaming and suspend/resume supported for text/unified campaigns; archive/ended/converted/unsupported types link to Direct.
- Transport uses documented campaigns v501 endpoint, server-only environment credentials, no-store and 25-second timeout. Campaign list pages are 100 records; LimitedBy cursor retained. No paid writes were made during development. Unit tests use fake providers.
- All new copy is in ru/en/uz and generated message contract. New UI surfaces use app theme variables, shared controls and one accent.

Checks so far: unit.log (5/5 management tests); direct-regressions.log (21/21 including existing creation/transfer safeguards and report errors). Other checks and fresh verdict recorded below when complete.

Current builder gate: targeted-fixed.log 458 passed / 0 failed across 90 files; fresh-gate.log rerun 458 passed / 0 failed across the same 90 files. lint.log exit 0. Translation declaration check exit 0. Source synchronized with origin/master 397d0d69. English confirmation punctuation corrected after the fresh gate; pre-commit reruns the selection on the final staged content.

Typecheck is still running on Windows as this evidence is prepared. AC4 is UNKNOWN pending its completed exit status or the new Linux Direct workspace verification job. No overall PASS or production completion is claimed. Linux workflow runs current-code typecheck with 12 GB heap, four relevant Direct/ACL test files and generated translation check.

Contract documentation consulted: https://yandex.com/dev/direct/doc/en/campaigns/get and https://yandex.com/dev/direct/doc/en/objects/campaign .

Limitations: Existing transferred campaign budgets/targeting are managed through Direct; draft budgets/keywords/regions remain editable before transfer. Offline tests prove API contracts/guards, not real account moderation, balance or serving. No new schema or environment variable is required beyond the existing Direct integration.
