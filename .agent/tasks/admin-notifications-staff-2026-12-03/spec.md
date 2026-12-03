# Admin notification recipients and organization staff editing

Status: FROZEN before implementation (2026-12-03).

## Scope
Fix the reported disclosure of platform registration/invoice notifications, add employee editing to the ROOT organization card, and make the position popup input backgrounds consistent.

## Acceptance criteria
- AC1: Platform email and Telegram recipients are checked against active platform roles. For the current policy, only admin@wesetup.ru and alexey@wesetup.ru can receive platform administrative notifications; organization managers/owners and sales flags cannot bypass this restriction, nor can legacy environment recipients.
- AC2: Remove broad automatic sales-role grants based on matching company names/requisites. Existing customer access accidentally granted by that mechanism is revoked through an idempotent audited deployment repair, preserving intentional platform team roles.
- AC3: A platform administrator can open and save an employee editor from the organization card: name, phone, contact email, position and organization role, active state. Server checks administrator privilege, organization membership, protects ROOT/account owner and self access, validates input, audits edits, and invalidates sessions on access changes. Platform permissions are never granted by the employee editor.
- AC4: Position popup editable inputs use a consistent white surface in the light theme, including the pictured position name and headcount fields. Dark theme retains readable themed surfaces.
- AC5: New UI copy is present in ru/en/uz, generated translation contracts are current. Typecheck and the targeted test gate pass on current code; fresh verification and raw results are recorded.

## Validation
Behavioral recipient tests including legacy env and revocation; mocked employee API tests for authorization, scope, validation and persistence; existing affected tests; current typecheck and targeted gate. Inspect source and render editor in light/dark when feasible without mutating customer records. Production read-only investigation may be used; no test notifications to customers.

## Delivery
Commit task artifacts, update branch with origin/master, create a PR and squash merge once mergeable and green. No schema changes intended.
