# Evidence — PR2 (AC8–AC11), 2026-12-11

Local check: own PostgreSQL 16 (127.0.0.1:55432) with the PR1 data, `next dev` on :3100, Playwright
(raw/e2e-pr2.json, screenshots raw/21…32, gitignored). SMTP, DaData and platform requisites are not configured
locally: sign-in e-mails report «не ушло», the invoice is reported as not issued and the requisites step is
reported in the manager's task (all expected without keys; production has them).

| AC | Verdict | Proof |
|----|---------|-------|
| AC8 reset | PASS | Presentation org «ООО «Демо»» (demo@) got an extra area and employee, then «Сбросить» with «Наполнить данными» → new org, old one deleted, both extras gone, VIP until 2027-12-10 and the account kept, owner moved (`sessionVersion` +1); 12 sample staff, 34 documents, 538 rows. «Сбросить» again without data → empty org (0 positions/areas/documents), VIP kept (raw/25, 26, 30, 31). Client org → 409; anonymous and a non-root owner → 404. |
| AC9 personal demo | PASS | CRM card «Демо-кабинет» → `isDemo` org until 25.12 (14 days), demo data (12 staff, 34 documents, 538 rows), owner `mustChangePassword`, contact linked, account manager set (raw/23, 24). «Перевести в рабочий» (Стандарт) → `isDemo=false`, plan on org and account, sample staff and demo rows removed, documents recreated with blank rows only, positions/premises kept (raw/27–29). Purge keeps an active lead demo and removes expired/undated ones; an expired lead demo is removed with its owner and account, the contact is unlinked and a second demo for the same lead works. |
| AC10 first 14 days | PASS | «Первые 14 дней» on «Здоровье клиентов» (raw/32): steps per new org; the presentation cabinet is excluded. Placeholder rows (`_autoSeeded`) are not a first record; one filled cell is. Day-8 org without sign-in → one task «Не вошёл в кабинет: …» (with date and steps done), second run creates 0 (dedupe). Cron runs it in MSK 9–19 within the first 5 minutes of the hour. |
| AC11 КП → cabinet | PASS | `/kp/<token>` «Подключиться» (raw/21, 22): consent required; created → cabinet of the КП sphere, owner `mustChangePassword`, legal consent `kp-connect`, claim stored, task «Подключился по КП» to the sender with plan/objects/invoice/e-mail status and failed steps in words. Same link again → «exists» with a masked e-mail, no second cabinet; another link with a known e-mail → «known» + task «Хочет подключиться»; bad token → 404; 4th validated request from one IP in 10 min → 429; root/staff → 403. |

Fixes found by this run (in the PR): failed setup steps in the КП task were raw codes → Russian words; an expired
lead demo left the CRM contact pointing at a deleted org (new demo refused) → purge unlinks, creation ignores a
dead link; «первая запись» counted the blank rows a document creates itself → only rows a person filled; the
presentation cabinet showed up as a new client after every reset → excluded.

Checks: `npm run typecheck` clean; ESLint on all new/changed files clean; unit tests activation (6), lead-demo (5),
presentation-reset (2), proposal/connect (5), demo-organization pass; guard tests (platform-access, one-accent,
borderless, neutral-palette, number-input-mode, password-forms-post, crm, legal-consent, rate-limit) pass.
