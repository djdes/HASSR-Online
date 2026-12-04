# GGL registry URL and revision entry point

Frozen before implementation, 2026-12-04. The screenshot demonstrates publication URL text overlapping the next columns and the registry's revision button opening an empty legacy inline form without AI generation.

- **AC1:** Long publication and target URLs remain inside their table cells. Use a single-line truncated label and an accessible viewport-bounded tooltip on hover/focus with a wrapping full URL. Do not let tooltip layout resize the row. Preserve publication click-to-inspect and target click-to-open behavior.
- **AC2:** Clicking registry “На доработку” opens the placement review dialog in revision mode and automatically obtains the existing queued AI analysis/draft, or starts analysis if none is present. Show waiting/failure/retry honestly. Reuse an existing job; do not generate or submit on every poll.
- **AC3:** Display a populated editable draft before an explicit send. Opening revision, completing analysis, retries, closing or cancelling must never submit a GGL review action. Do not overwrite text the user has edited while analysis/polling is in flight. Late responses from a closed/different dialog must be ignored.
- **AC4:** Behavioral tests and browser verification cover overflow/hover, clicking the actual registry revision button, analysis reuse/generation/polling/errors and preserving edits. Check desktop/mobile, light/dark. New/changed visible strings use ru/en/uz contracts. Run fresh typecheck and targeted gate, then green conflict-free master delivery and baked production verification. No real acceptance/revision/purchase during verification.

Scope: registry URL layout/tooltip and unified revision dialog entry behavior, necessary UI copy and focused regressions. Existing inspection, authorization, safety and confirmed review submission contracts remain enforced. No unrelated changes or production source patches.
