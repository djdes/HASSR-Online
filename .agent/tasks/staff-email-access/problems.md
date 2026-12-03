# Findings addressed during implementation
- Existing User.email stores unique prefixed logins; replacing it would break the existing login. Added contact-email fallback only after canonical unique login lookup.
- Contact email is not globally unique in the schema. Issuance checks email and contactEmail globally and repeats under a PostgreSQL advisory lock; authentication rejects multiple active alias candidates.
- sendInviteEmail returns false on SMTP failure rather than throwing. API preserves the credential update and explicitly returns emailSent=false; UI reports failed delivery separately.
- Existing sensitive mail redaction applied only to the outgoing journal. Redacted dev body logging and sensitive SMTP error diagnostics as well; regression tests cover failures.
- Initial test gate could not find Bash in the Windows PATH. Reran the unmodified gate with Git Bash directories in PATH.
- Full Windows gate: 8068 pass, 19 fail. Detailed rerun showed CRLF-sensitive source assertions/CSS generators, Windows-vs-POSIX paths in deploy/office tests, and Node 25 libuv abort in IndexNow CLI. Normalized tracked source/script line endings locally (no content diff) and reran failing files; Linux-only failures remain. Baseline and tests were not weakened. Added a PR-only Linux Node 22 verification workflow; verdict remains pending its checks.
