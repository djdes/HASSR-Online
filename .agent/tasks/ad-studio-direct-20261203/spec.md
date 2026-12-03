# Frozen spec — advertising studio

Request: manage advertisements in admin, generate and analyze them like the supplied editor screenshot, apply improvements and send/launch in Yandex.Direct with few clicks.

- AC1: Existing /root/ad-campaigns keeps its ready creative/report and adds persistent editable campaigns with brief, audience, text, URL, keywords, region and explicit weekly budget/CPC ceiling.
- AC2: Editor shows deterministic, explainable quality scores, issues, blockers, automatic conservative corrections and ad preview. Editing recomputes analysis; invalid ads cannot transfer or launch.
- AC3: Text improvement/generation and optional image generation run only through the existing ProjectsFlow gateway, with durable job IDs and polling, validated results and no automatic publication. Stale completions cannot overwrite subsequent changes.
- AC4: Authorized backend transfers the saved campaign via Direct API with weekly budget. It persists external IDs, serializes writes across instances, checks item errors and does not retry ambiguous writes into duplicates. Campaign is suspended before ads are created. Separate explicit confirmation requests moderation and resume; status reflects submission, not guaranteed approval/impressions.
- AC5: No account secrets reach the browser. Root-only mutation routes; current platform ACL rules explicitly classify them. Unconfigured services show actionable state. Existing records stay intact. All UI copy in ru/en/uz, generated contract current; meaningful tests/typecheck and fresh current-code verification PASS.

Boundary: search text campaigns plus optional generated image asset/preview. New campaigns stored individually in PlatformSetting, no schema migration. No real paid campaign is created or activated during implementation; launch remains an explicit reviewed UI action. Existing Direct statistics page remains accessible. Remote review, balance and account permissions determine actual serving.
