# Staff email access
Frozen before implementation.
AC1: Manager can issue and email staff credentials using an entered password or a fresh generated password. Explicit send action only; SMTP failure is reported separately from credential persistence. No plaintext secrets in logs.
AC2: Ordinary /login accepts the staff contact email/password as well as existing unique login. Canonical unique email takes precedence; ambiguous aliases never authenticate. Inactive/archived staff cannot use aliases.
AC3: Issuance rejects an email used by another user across organizations, without exposing identity or modifying that user. Existing QR and prefixed login continue working.
AC4: Personal QR page offers an email sign-in link including when PIN is absent. New visible text translated in ru/en/uz with generated types.
AC5: Regression tests, typecheck and targeted gate pass in a fresh verification.
Scope: existing credentials API, staff access dialog, shared verifier and QR page. No schema or core auth configuration changes; no account linking or membership migration.
Assumption: one employee across several buildings keeps one user account; a duplicate email belonging to another user must be resolved by a manager rather than automatically linked.
