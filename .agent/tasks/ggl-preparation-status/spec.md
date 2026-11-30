# GGL preparation status (frozen)

- AC1: Manual prepare/assign-target prepares the requested slot rather than an unrelated earlier slot in the batch. Preparation errors are returned, not swallowed.
- AC2: After a pending preparation response, the UI continues bounded polling of that slot and refreshes the overview; it marks completion only when isGglSlotReadyForApproval is true. Polling stops on unmount, errors, terminal slot status or timeout.
- AC3: Elapsed time does not mark donor review as complete. A pending response has a pending notification, not a successful completion claim. Changed copy is localized.
- AC4: Regression tests cover polling and scoped preparation; typecheck and targeted gate pass.

No automatic purchase or direct model calls. Continue using the existing AI dispatcher and approval gates.
