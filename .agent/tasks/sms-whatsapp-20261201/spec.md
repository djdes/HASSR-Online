# Frozen specification: SMS / WhatsApp

Authorized by the owner on 2026-12-01: add a separate SMS/WhatsApp section, including registered site users, in WeSetup, OrdersFlow and Magday Manager.

AC1: Platform administrators only; use existing ROOT/platform access enforcement on every API operation. No tenant can inspect the platform audience.
AC2: Read active, non-archived, non-demo, non-platform, non-root site users' own phone fields; honor marketingOptOut and SMS suppressions; normalize and deduplicate mobile numbers.
AC3: Read-only preview shows eligible recipients, segment count and budget. Recheck audience before launch and validate the user's confirmed recipient count.
AC4: Neutral SMS by default, brand SMS and WhatsApp; explicit one-phone test; scheduling, persistent history and cancellation. No real messages during development or verification.
AC5: Persistent queue with serialized processing, provider IDs and accepted/delivered distinction. Ambiguous requests must not be automatically resent. Crash recovery must avoid duplicates.
AC6: Credentials are server-only, never committed, encrypted when stored. Account verification must not send messages.
AC7: Use the existing design-system skill, root navigation and mailing cron. Preserve email/Telegram/push mailings.
AC8: Focused tests plus typecheck/test gate; fresh verification with current evidence; merge/deploy only after checks pass and verify live without sending.

Implementation uses a RAMM domain/provider/queue with a project-specific Prisma storage adapter, platform API and root UI. Store queue state durably, not in process memory. No destructive schema changes.
