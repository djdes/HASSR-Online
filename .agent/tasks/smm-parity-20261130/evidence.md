# Builder evidence (not a verifier verdict)

Draft PR: https://github.com/djdes/HASSR-Online/pull/380. Production source commit: `7760d9c0b09e5b1bbd7edcaf808684bc8b227430`.

Overall: **UNKNOWN** pending actual Linux CI and fresh independent verification. Parent fixed the two reproducible mutation defects; frozen spec unchanged.

## Executed checks
- **focused**: 79/79 PASS on post-fix7760d9c0, including mutation-safety tests and existing signup flow: raw/focused-postfix.log
- **commitHooks**: services and pipeline groups PASS; UI/attribution 78 related files, 344 PASS; final media auth 2 PASS, no bypass
- **typecheck**: PASS on post-fix7760d9c0, exit0 at2026-12-01T00:09:32Z: raw/typecheck-postfix.log + raw/typecheck-postfix-exit.json
- **build**: PASS checkpoint: NODE_OPTIONS=--max-old-space-size=8192 npm run build, exit0 at2026-12-01T00:05:19Z. Started on ec1c6e98 before parent mutation fixes; NOT final post-fix source proof. raw/build-8gb.log, raw/build-8gb-exit.json, raw/build-8gb-context.json
- **testGate**: Initial Windows Node25 full gate 7978 pass/23 fail before fixes. Canonical LF/i18n/generators/inputMode fixed; residual OS/path/shell failures documented. Last redundant Windows full rerun stopped at parent request; Linux Node22 CI required. Baseline untouched.
- **ui**: controlled SSR and interactive browser fixture PASS, raw/ui-interaction.json
- **frozenInputs**: spec.md and init.json are byte-identical in source, worktree AND committed Git blob; raw/frozen-input-proof.json
- **freshVerifier**: Previous independent checkpoint FAIL(ec1c6e98) retained. Parent fixed F1/F2 in7760d9c0: transactional CAS/history, guarded mutations, stable copy request keys and concurrent unique-key replay. Fresh independent rerun pending; builder does not modify verdict.json/problems.md.
- **productionMedia**: DONE by parent via authorized SSH: persistent private SMM_MEDIA_DIR outside app/public, owner0700; production code unchanged at1790f362. raw/production-media-preparation.json

## AC1 ? PASS
Prepared T3 worktree based on origin/master 1790f362; frozen spec copied exactly, dirty D main checkout untouched.

Proof: `raw/frozen-input-proof.json`, `init.json`

## AC2 ? UNKNOWN
Common publish policy, content-bound canonical JSON approval/override; all publishing routes converge on publishPost; daily block enters review; copies/repeats recheck. Parent post-verifier fix adds transactional status+updatedAt CAS with atomic history and guarded mutations; fresh independent rerun pending.

Proof: `src/lib/smm/publish-policy.ts`, `src/lib/max/channel.server.ts`, `src/lib/smm/publish-pipeline.test.ts`, `raw/focused-final.log`, `src/lib/smm/mutation-safety.test.ts`, `raw/focused-postfix.log`

## AC3 ? UNKNOWN
Durable named campaign, up to 40 Moscow slots, dispatcher IDs/progress/failure, selected scheduling, per-slot crosspost grouping and campaignId.

Proof: `src/lib/smm/campaign.server.ts`, `src/lib/smm/campaign.test.ts`, `raw/ui-interaction.json`

## AC4 ? UNKNOWN
Server requested date range with pages and filters; full-month normalization and previous/next periods.

Proof: `src/app/api/root/max-channel/campaigns/calendar/route.ts`, `src/app/root/max-channel/campaign-panel.tsx`, `raw/ui-interaction.json`

## AC5 ? UNKNOWN
Dispatcher-backed write/improve/review and image editor action; campaign image preference none/template/ai.

Proof: `src/app/api/root/max-channel/campaigns/editor/route.ts`, `src/app/api/root/max-channel/campaigns/image/route.ts`, `src/lib/smm/campaign.server.ts`

## AC6 ? UNKNOWN
Encrypted verified settings; VK photo/MP4 wall publication, IG Reels/mixed carousel with persisted child IDs/readiness, bridge CTA adaptation and target preflight.

Proof: `src/lib/smm/external-publish.server.ts`, `src/lib/smm/platform-adapters.test.ts`, `docs/smm-platforms.md`, `raw/video.log`

## AC7 ? UNKNOWN
Uploaded images/MP4/MP3; TG/MAX limits and signature/type agreement; platform-specific preflight; no AI video.

Proof: `src/lib/smm/media.ts`, `src/lib/smm/media-validation.test.ts`, `src/lib/smm/media-storage.test.ts`, `raw/media-library.log`

## AC8 ? UNKNOWN
Reusable name/tag/search/upload metadata, protected storage outside public, permission checked previews, metadata-only safe removal.

Proof: `src/app/api/root/max-channel/media/route.ts`, `src/lib/smm/media-storage.server.ts`, `src/lib/smm/media-library.test.ts`, `raw/ui-interaction.json`

## AC9 ? UNKNOWN
Native Telegram polls/quizzes and send controls; finite arbitrary-day recurrence and legacy weekly UI; idempotency keys, no inherited override. Parent post-verifier fix requires stable requestKey for ordinary copies too, retains it on network failure, reconciles concurrent unique-key replays.

Proof: `src/lib/smm/recurrence.ts`, `src/app/api/root/max-channel/posts/[id]/actions/route.ts`, `src/lib/smm/publish-policy.test.ts`, `src/lib/smm/mutation-safety.test.ts`, `raw/focused-postfix.log`

## AC10 ? UNKNOWN
DNS-pinned HTTP checks, per-redirect validation, private/special IP rejection, bounded deadlines; private URLs cannot be overridden.

Proof: `src/lib/smm/link-check.server.ts`, `src/lib/smm/link-check.test.ts`, `src/lib/max/channel.server.ts`

## AC11 ? UNKNOWN
Timestamp clicks, per-post/channel/rubric/campaign grouping controls, sampled hour hints and existing signup-source utm_content; registration-only old posts included.

Proof: `src/app/api/root/max-channel/reports/route.ts`, `src/lib/smm/reports.test.ts`, `src/app/api/go/[code]/route.ts`, `raw/reports.log`

## AC12 ? UNKNOWN
Occasion seeds named brief/dates; audience/objective/action saved; social and coordinated email draft material per slot.

Proof: `src/app/api/root/max-channel/campaigns/route.ts`, `src/lib/smm/campaign.server.ts`, `src/app/root/max-channel/campaign-panel.tsx`

## AC13 ? UNKNOWN
Russian design-system UI, content section authorization, additive Prisma only, external prerequisites/limits/private storage documented.

Proof: `prisma/schema.prisma`, `docs/smm-workspace.md`, `docs/smm-platforms.md`, `raw/ui-smoke-final.log`, `raw/production-media-preparation.json`

## AC14 ? UNKNOWN
Focused/pipeline/API regression checks and interactive browser mock smoke; broad checks ongoing, Windows full gate not green, independent verifier still required.

Proof: `raw/focused-postfix.log`, `raw/typecheck-postfix.log`, `raw/typecheck-postfix-exit.json`, `raw/ui-interaction.json`, `raw/build-8gb.log`, `raw/build-8gb-exit.json`, `raw/build-8gb-context.json`, `raw/gate-final.log`, `.github/workflows/smm-parity-checks.yml`

## Limits
- No live publications, customer sends, paid dispatcher jobs or real account mutations during verification.
- VK requires authorized token wall/photos/video and community publish rights; IG professional account/publishing scopes and public HTTPS signed media access.
- Interactive UI smoke uses real components with mocked fetch; it is not a production DB/account end-to-end test. Fixture video path does not prove playback.
- No verdict.json: fresh verifier owned by parent. No completion or all-AC PASS claim.
- Linux CI and independent verifier must pass before AC14/completion. Initial CI stopped in checkout cleanup of preexisting gitlinks; parent workflow patch included with this evidence update.
- Local8GiB build PASS is a pre-mutation-fix checkpoint only; no final AC14 PASS before Linux CI and fresh verifier rerun.
