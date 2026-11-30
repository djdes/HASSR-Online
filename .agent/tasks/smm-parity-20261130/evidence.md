# Builder evidence (not a verifier verdict)

Implementation is integrated in the prepared T3 worktree. Current overall status: **UNKNOWN**, pending final checks and fresh independent verification. Frozen spec unchanged.

## AC1 ? PASS
Prepared T3 worktree based on origin/master 1790f362; frozen spec copied exactly, dirty D main checkout untouched.

Proof: `raw/spec-proof.txt`, `init.json`

## AC2 ? UNKNOWN
Common publish policy, content-bound canonical JSON approval/override; all publishing routes converge on publishPost; daily block enters review; copies/repeats recheck.

Proof: `src/lib/smm/publish-policy.ts`, `src/lib/max/channel.server.ts`, `src/lib/smm/publish-pipeline.test.ts`, `raw/focused-final.log`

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
Native Telegram polls/quizzes and send controls; finite arbitrary-day recurrence and legacy weekly UI; idempotency keys, no inherited override.

Proof: `src/lib/smm/recurrence.ts`, `src/app/api/root/max-channel/posts/[id]/actions/route.ts`, `src/lib/smm/publish-policy.test.ts`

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

Proof: `prisma/schema.prisma`, `docs/smm-workspace.md`, `docs/smm-platforms.md`, `raw/ui-smoke-final.log`

## AC14 ? UNKNOWN
Focused/pipeline/API regression checks and interactive browser mock smoke; broad checks ongoing, Windows full gate not green, independent verifier still required.

Proof: `raw/focused-final.log`, `raw/media-library.log`, `raw/ui-interaction.json`, `raw/typecheck-final.log`, `raw/gate-final.log`, `.github/workflows/smm-parity-checks.yml`

## Limits and remaining verification
- No live publications, customer sends, paid dispatcher jobs or real account mutations during verification.
- VK requires authorized token wall/photos/video and community publish rights; IG professional account/publishing scopes and public HTTPS signed media access.
- Set persistent SMM_MEDIA_DIR outside public and deployment tree before rollout; legacy public photos remain a compatibility fallback.
- Windows Node25 full gate: 7978 pass/23 fail before fixes; residual targeted failures are OS/path/shell specific. Baseline unchanged. Linux Node22 CI required.
- Interactive UI smoke uses real components with mocked fetch; it is not a production DB/account end-to-end test. Fixture video path does not prove playback.
- No verdict.json: fresh verifier owned by parent. No completion or all-AC PASS claim.
