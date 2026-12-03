# Resolved during implementation

PowerShell's Python pipeline initially replaced new Cyrillic legend text and Unicode icons with question marks. This was caught before publication by a byte/content check. The Russian catalog was corrected with the UTF-8 patch tool and JSX symbols now use explicit Unicode escapes. `encoding-check.log` confirms intact ru/en/uz status labels and JSX symbols. No question-mark labels were committed or deployed.

All status-boundary unit tests pass. No paid advertising was created or activated while implementing the colour change.
