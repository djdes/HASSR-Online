# Resolved during implementation

PowerShell's Python pipeline initially replaced new Cyrillic legend text and Unicode icons with question marks. This was caught before publication by a byte/content check. The Russian catalog was corrected with the UTF-8 patch tool and JSX symbols now use explicit Unicode escapes. `encoding-check.log` confirms intact ru/en/uz status labels and JSX symbols. No question-mark labels were committed or deployed.

All status-boundary unit tests pass. No paid advertising was created or activated while implementing the colour change.

## Shared editor integration after master #413

Master 204f25b0 introduced DirectWorkspace, which embeds AdStudio under a message boundary containing rootDirect/adStudio only. The updated shared editor also consumes adPostQuality. Added that namespace to /root/yandex-direct, matching the existing /root/ad-campaigns boundary, while preserving the new campaign controls and permissions. Scope is frozen in direct-page-integration-spec.md.
