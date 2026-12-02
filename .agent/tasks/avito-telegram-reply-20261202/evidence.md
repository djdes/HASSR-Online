# Evidence — PASS

AC1 PASS: the bot extracts explicit text_link destinations from bot-authored reply messages. The regression reproduces the old Avito notification with no support tags and confirms no feedback report is created.
AC2 PASS: exact notification chat ID is used for lookup, API send and outbound CRM external key. Unknown chats and unauthorized actors cannot send. Platform admins and current sales/owner/configured notification recipients are accepted. API failures and missing acknowledgements do not produce success. Tested with injected dependencies; no customer message was sent.
AC3 PASS: 26 focused routing/service regressions passed, including existing feedback and online-chat flows. Targeted gate and fresh rerun: 331 passed / 0 failed across 73 related files. Initial and fresh npm run typecheck exited 0. ESLint exited 0. Pre-commit hooks passed without bypass.
AC4 PASS: new success/failure messages are in ru/en/uz; message-contract.d.ts regenerated. Locale normalization regenerated with repo tooling. No schema changes and no automatic resend of the screenshot text.

Fresh verification inspected current source, not previous completion claims. Raw logs are in raw/. PR #394 contains only the reply fix and its task artifacts. Source commit: 0bef723a9f7284de9d1165ff14322e349594e6d6.
