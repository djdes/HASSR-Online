# Frozen specification

Correct the SMM calendar and media layout shown in the user's screenshots. UI and presentation helpers only; no publication, permission, database or stored-post mutations.

- AC1: Calendar filters have consistent labelled fields, aligned control heights and sensible desktop/mobile wrapping. Navigation shows the selected period.
- AC2: Month uses real weekday columns with Monday first and padding before/after the month. Cells have bounded heights; previews remove markup and clamp long text. Crossposts with the same groupingId appear together, with separate channel/status/edit actions retained.
- AC3: Media library uses an explicit styled upload button and labelled search, responsive previews/cards, loading and error feedback. No native file-selector text leaks into the toolbar; attachment and upload behavior stays functional.
- AC4: All changed visible strings are localized in RU/EN/UZ; existing themes and design conventions retained. Keyboard/focus and mobile overflow remain usable.
- AC5: Meaningful helper and component checks, actual compiled CSS screenshots inspected at desktop/mobile in both themes, typecheck/targeted gate, independent fresh review, green PR and production verification. No completion before every criterion PASS.

Frozen before implementation on 2026-12-01, base master76661272341f4336eafcabfedea1553793461d19. Previous tab task remains historical.
