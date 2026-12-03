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

Initial evidence marked AC4 UNKNOWN while Windows typecheck was running. That local pass subsequently completed with exit 0 (tool session 26621). Linux workflow runs current-code typecheck with 12 GB heap, four relevant Direct/ACL test files and generated translation check.

Final current-source verification: master d77a3c61 merged without conflicts. sync-gate.log: 91 related files, 462 assertions, zero failures. Fresh code review rechecked the workspace composition, unchanged existing ad studio, root/owner guards, live provider pagination, state/name preconditions, explicit resume confirmation, exact returned IDs, item errors, no mutation retries and secret isolation. CI verify on 026e93bb8f162b3fcaa5ef817798dae3130f3d47 passed all steps. Host reports mergeable, behindBy=0 and zero unresolved review threads; see ci-result.json. ci_logs could not retrieve raw logs due a tool connectivity error; no remote log content is fabricated. All AC1–AC4 PASS. This proves implementation and mocked provider contracts, not actual paid serving or deployment.

Publication sync: CI also passed on d8e0b99c (https://github.com/djdes/HASSR-Online/actions/runs/47116855278/job/144290037620). Before merge, origin/master advanced to df655b49; merged without conflicts at 1478934c. Advertising source is unchanged. Current-master-gate.log records a fresh `npm run test:gate` on this base: 91 files, 462 passed, zero failed. Windows typecheck was restarted and remains running at publication; the updated branch must also receive a successful Linux verify before squash merge. No completion of deployment is claimed.

Contract documentation consulted: https://yandex.com/dev/direct/doc/en/campaigns/get and https://yandex.com/dev/direct/doc/en/objects/campaign .

Limitations: Existing transferred campaign budgets/targeting are managed through Direct; draft budgets/keywords/regions remain editable before transfer. Offline tests prove API contracts/guards, not real account moderation, balance or serving. No new schema or environment variable is required beyond the existing Direct integration.
