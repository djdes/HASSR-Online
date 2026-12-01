# SMS / WhatsApp evidence

Current implementation provides ROOT/platform-admin access only, site-user phone selection, manual numbers, segment/budget preview, explicitly confirmed one-phone tests, scheduling, a durable serialized queue, cancellation and history. Credentials use the existing integration encryption helper. Queue scheduling is installed as a minute cron during deployment.

The source audience excludes disabled/archived/demo/platform/root accounts and marketing opt-outs. Manual numbers also honor account opt-outs. Suppressions and current site-user eligibility are rechecked before a pending message is submitted.

Validation completed locally:
- 24 focused tests passed: SMS engine and platform access classification.
- The first full typecheck passed. A final incremental check follows the merge of the latest master.
- Initial full Windows gate: 8008 passes, 22 failures. Triage identified CRLF-sensitive source checks, generated CSS, Windows-vs-POSIX paths and bash execution. Working-copy line endings were normalized, CSS/catalog generators were run, and the affected source checks were rerun. No baseline failures were added or hidden.
- `SMS validation` runs full baseline-aware tests and type checking on Linux before this feature is merged. Deployment remains gated by the existing master workflow as well.
- Provider account verification via the existing RAMM v1 API returned 200 and confirmed access, balance and tariff fields, without sending messages.

Related projects: Magday PR #62 merged/deployed after 1233 tests and a full build. OrdersFlow PR #21 merged/deployed after 13 focused tests and a full build. Live OrdersFlow checks confirmed encrypted settings, account access, deduplication/budget preview, anonymous rejection, and no queued runs. There are currently no phone values in OrdersFlow user profiles; an account phone field was added rather than using restaurant guest phones.

Outstanding: Linux PR validation, final typecheck, WeSetup deployment, credential configuration and live read-only UI/API checks. No real test or bulk messages were sent during this task.
