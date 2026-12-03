# Advertising studio evidence

Existing /root/ad-campaigns now mounts the new studio in a domain-message boundary before the existing creative and attribution report. No existing campaign constants or report behavior are replaced.

Campaigns are individual PlatformSetting records with revision numbers and a persisted busy flag, guarded by a PostgreSQL advisory lock during claim. Job IDs survive reloads; edits are refused while generation runs. Only selected generated text fields can replace the draft: destination, audience, region and budget are preserved.

Quality checks cover headline and text lengths/word sizes, punctuation, same-brand HTTPS URL, keywords, explicit weekly budget/CPC ceiling/region, spam, CTA and audience. Conservative cleanup does not silently truncate or change an offer. AI runs through the existing ProjectsFlow gateway. Generated pictures are library assets; the Direct workflow is explicitly search text ads and does not attach these pictures.

Transfer checkpoints the attempt before remote mutations, stores campaign/group/ad IDs, suspends the campaign before creating ads and never automatically retries an ambiguous transfer. Launch is a separate confirmed action: update start date, request ad review, resume campaign. Partial item errors stop subsequent steps; review failure cannot reach resume. An external approval/impression result is never fabricated. The server verifies RUB currency and the same advertising account before launching.

Access: requireRoot on both routes, owner-only POST and explicit platform ACL rules; client fields/buttons respect owner permissions. Tokens stay in server environment. Mutations are audited, polling is not. Current production configuration was checked read-only: Direct clients.get returned HTTP 200 and RUB (direct-read-check.json); generation gateway configuration is present. No live campaign was created or activated during development.

Initial test run exposed Windows CRLF-sensitive existing tests and stale normalized catalogs. Normalized files with the repo's catalog generator and LF conversion without changing auth logic. All 19 focused affected legacy checks passed; subsequent full targeted selection passed 441 assertions across 90 files. New transfer/launch tests exercise budget encoding, suspension order, partial failure, duplicate prevention, AI immutability and launch confirmation/moderation errors. Current-code typecheck/fresh pass remains pending.

Builder final code: typecheck-fixed.log exit 0; tests-final.log exit 0 (90 related files, 441 passed). The four initial type errors were corrected with string interpolation parameters and actual response narrowing, without weakening type checks. No schema, auth-helper logic or unrelated sources changed. Fresh verification after synchronizing master will be recorded separately.

Fresh pass on current code ff64b080 after merging origin/master: verify-typecheck.log exit 0; verify-gate.log exit 0, all 90 related files and 442 assertions passed. Current route authorization, immutable transferred versions, async job handling and Direct payloads reviewed against the frozen criteria. All AC1–AC5 PASS. This proves local implementation and read-only account availability; it does not claim production deployment or paid live serving was tested.

Final publication sync: master advanced to 19eb0ec4 while PR #403 was being created. Merged it without conflicts (code head dae9cf41), regenerated catalogs with the repo tools, and reran typecheck and gate: sync-typecheck.log exit 0, sync-gate.log exit 0, 442 passed across all 90 selected files. No further source changes were required.

Direct contract sources checked: https://yandex.com/dev/direct/doc/en/campaigns/add-text-campaign (WB_MAXIMUM_CLICKS/WbMaximumClicks.WeeklySpendLimit), https://yandex.com/dev/direct/doc/en/ads/add and https://www.yandex.ru/support/direct/en/moderation/technical-restrictions . Existing setup script used deprecated DailyBudget; this studio uses weekly budget parameters.
