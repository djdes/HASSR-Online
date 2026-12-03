# Resolved during implementation

PowerShell's Python pipeline initially replaced new Cyrillic legend text and Unicode icons with question marks. This was caught before publication by a byte/content check. The Russian catalog was corrected with the UTF-8 patch tool and JSX symbols now use explicit Unicode escapes. `encoding-check.log` confirms intact ru/en/uz status labels and JSX symbols. No question-mark labels were committed or deployed.

All status-boundary unit tests pass. No paid advertising was created or activated while implementing the colour change.

## Shared editor integration after master #413

Master 204f25b0 introduced DirectWorkspace, which embeds AdStudio under a message boundary containing rootDirect/adStudio only. The updated shared editor also consumes adPostQuality. Added that namespace to /root/yandex-direct, matching the existing /root/ad-campaigns boundary, while preserving the new campaign controls and permissions. Scope is frozen in direct-page-integration-spec.md.

## Generated CSS conflict after master #415

Master e728f57f (including #416) changed the file-count comments in the two generated CSS files. The merge-tree inspection identified only those two generated-file conflicts; catalogs merged automatically. Resolved the known generated-comment hunks by retaining the branch format, then recreated both complete outputs with their repository generators. No CSS rule differences remained. The ordinary merge used -Xours only for these known conflicting hunks; no source/schema conflict was discarded and no hooks were disabled. The incoming schema matches origin/master exactly, and Prisma client regeneration passed before verification.

## Direct adaptation eligibility

The server already supported using a full post as the Direct generation brief, but the client button still required a duplicate brief. Updated the disabled condition to accept either meaningful input. The server now trims the post when choosing the fallback so whitespace alone cannot mask a valid brief. Locks, AI configuration, image generation requirements and campaign controls are unchanged. Scope is frozen in direct-adaptation-spec.md.
