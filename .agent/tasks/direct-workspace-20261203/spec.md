# Frozen specification

Scope: WeSetup, integrate existing ad studio and Direct reporting in /root/yandex-direct, adding live campaign management without replacing either existing feature.

- AC1: Accessible tabs expose creation/analysis/transfer (existing AdStudio), live campaigns, and statistics. Existing /root/ad-campaigns remains functional.
- AC2: Live campaigns come directly from the configured Direct account, with pagination, status/state and provider clarification, refresh, explicit loading/error/empty states.
- AC3: Owner can rename, suspend and resume supported campaigns. Resume requires explicit confirmation. Backend validates IDs, expected state/name and provider item results; no retries of mutations; current remote campaign is read before mutation. Non-owners cannot mutate. Tokens never reach clients and mutations are audited.
- AC4: All new UI strings in ru/en/uz, generated contract current; meaningful unit tests, typecheck and targeted gate pass in a fresh verification pass. No real paid mutation during development.

Use official campaigns v501 API for live management, including unified campaigns. Existing creation flow retains its own budget and moderation safeguards. No schema changes. Live management includes name/state; targeting and budgets remain configured before transfer in the editor or via Direct for existing campaigns.
