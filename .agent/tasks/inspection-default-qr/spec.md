# Default inspector QR
Frozen before implementation.
AC1: Opening inspection and QR settings automatically makes a scoped inspector QR available for every existing/new organization or selected building, without an issue click. Repeated/concurrent loads reuse an active token; revoked/expired tokens are not resurrected.
AC2: Existing printing uses the same token; object-scoped users never receive an organization-wide default through fallback.
AC3: Authorized users can explicitly email the same public link encoded in the QR to a validated address. Server resolves the URL from a live token in the active organization and enforces point scope; rejects invalid/revoked/foreign tokens and rate-limits sends. Email failures are reported; token URLs are not logged.
AC4: UI text and email copy maintained in ru/en/uz together, generated contract updated. No schema or journal visibility changes.
AC5: Regression tests, typecheck and targeted gate pass on current code; fresh verification records raw results and verdict.
Assumption: provision lazily on authorized entry for the current scope, so all organizations get a ready QR without bulk creating undisclosed access records. Email contains the portal link encoded by the QR; print remains the existing authenticated A4 route.
