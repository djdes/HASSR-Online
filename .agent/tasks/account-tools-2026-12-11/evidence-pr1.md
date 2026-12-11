# Evidence — PR1 (AC1–AC7), 2026-12-11

Local check: own PostgreSQL 16 (127.0.0.1:55432, fresh `prisma db push` + `prisma/seed.ts`), `next dev` on :3100,
Playwright scripts (raw/e2e-pr1-*.json, screenshots raw/01…11). SMTP, DaData and RAMM are not configured locally:
the e-mail channel reports «Не подключено», the INN lookup answers 503 and the requisites step is reported in `failed`
(both expected without keys; production has them).

| AC | Verdict | Proof |
|----|---------|-------|
| AC1 must-change password | PASS | Root create with the box on → `User.mustChangePassword = t`; owner signs in, `/dashboard` → `/set-password` (raw/04-set-password.png); the issued password is refused (`sameAsIssued`, stays on the page); a new one saves → `/login?email=…`, flag `f`, audit `security.password-first`; sign-in with the new password reaches `/dashboard`. Root «Пароль» dialog has the same box (`mustChange`, default on). |
| AC2 send access | PASS | Done card «Отправить вход» and employee «Вход» (raw/03, raw/06): channels with availability, per-channel result; audit `root.employee.login-access` `{channels, result}` without the link. Unit: e-mail has org/login/button, no «Пароль:»; Telegram/SMS notice has no link (src/lib/login-access.test.ts). |
| AC3 INN | PASS | INN saved to the organization (`7707083893`), audit has `inn`; «Заполнить» calls `/api/public/inn-lookup` and shows its answer; requisites step runs `refreshOrganizationLegalProfile` and is reported when DaData is absent. Bad checksum → `field: inn` (unit). |
| AC4 sets + positions | PASS | «Сохранить как набор» → `PlatformSetting root.account-recipes`, chip shown after reload; one position unticked → 23 of 24 created (audit `excludedPositions: 1`, DB 23 positions). Unit: replace by name, cap, defensive parse. |
| AC5 bulk | PASS | CSV with 3 rows (one with 5 errors) → preview with row errors; 2 created one by one (positions/areas/docs present, `mustChangePassword = t`), the bad row skipped; «Скачать доступы (CSV)» → header + 2 rows (raw/10, raw/11). Unit: header aliases, errors, CSV quoting, formula guard. |
| AC6 clone | PASS | «Клонировать» (same owner, documents on) → new org in the same account, owner member; 23 positions, 11 areas, 16 equipment, 7 documents, 0 users (raw/08, raw/09). |
| AC7 ownership | PASS | «Сделать владельцем» on an active cook → `Account.ownerUserId` = cook, cook `owner` member and role `manager`, previous owner `manager` member; toast «… — владелец (1 организация)» (raw/07). |

Checks: `npm run typecheck` clean; unit tests root-account (18 incl. recipes), root-account-bulk (5), login-access (3)
pass; guard tests password-forms-post, number-input-mode (fixed `proposal-accept.tsx` from master: `inputMode`),
platform-access, one-accent, borderless, neutral-palette pass.
