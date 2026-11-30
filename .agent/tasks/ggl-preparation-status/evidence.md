# Evidence

- AC1: `onlySlotId` scopes the default DB query and injected batches. Manual prepare and assign-target pass the selected ID. Manual preparation exceptions propagate after reverting the preparing claim. `raw/regression-tests.log` covers selected-slot isolation and error propagation.
- AC2: `waitForPlannerPreparation` refreshes the overview and repeats preparation for that slot every 15 seconds, up to four minutes. The component owns an AbortController from the initial request and aborts on unmount or replacement. Tests cover waiting through dispatcher results, successful readiness, timeout, abort, terminal status and errors.
- AC3: Timer updates elapsed time only. After the initial response the donor stage stays current (step 2), and only readiness completes it. Pending responses use toast.info and a translated pending message. ru/en/uz and contract updated.
- AC4: 16 focused tests passed (including existing order/approval tests). Shared final checks are in `../similarweb-tab-cache/raw/typecheck-final.log` and `../similarweb-tab-cache/raw/test-gate-fresh.log`. Targeted eslint reports zero errors and two pre-existing warnings in the planner's auto-run effect and an unused orders import.

No external messages, model calls or purchases during verification. The background dispatcher remains asynchronous; timeout explicitly leaves the task pending for cron to resume.
