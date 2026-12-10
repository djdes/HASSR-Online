# СЕТАП в письмах, договорах и КП; единые контакты и стиль писем; тестовая организация; «заморозка» на лето

Frozen 2026-12-10, before implementation.

Original request (owner):
1. в шаблонах письмах договорах, КП и тд: ВЕЗДЕ "СЕТАП" а не wesetup — привести всё к единому виду.
2. Телефоны в письмах, контакты — везде номер 495, как на сайте, и дополнительно мобильный (в КП сейчас по-старому).
3. Видеопрезентация и остальные письма смотрятся плохо — улучшить, единый стиль.
4. Создать пустую тестовую организацию «ООО «Тест»», вход test@wesetup.ru и пароль, названный владельцем в задаче (в репозиторий не пишем — он публичный), — для показа, как всё заполнять с нуля.
5. Во всех КП и платных тарифах в индивидуальных условиях: «Возможность «заморозки» начислений оплат на период летних каникул».

Interpretation:
- «СЕТАП» is the brand word in outgoing texts (ru). en/uz dictionaries get the Latin «SETAP». Addresses stay as they are: wesetup.ru, admin@wesetup.ru, sales@wesetup.ru, @wesetup_support, file URLs. Code identifiers and comments are not texts.
- Contacts as on the site = `COMPANY_PHONES` from `src/lib/company-contacts.ts`: +7 (495) 109-65-43 first, then mobile +7 (925) 305-80-77. A manager's own phone (mailbox / КП sender / requisites) no longer replaces them in letters and КП.
- Already issued contracts are re-rendered from their snapshot with their own template version; their text must not change. Brand change in the contract text = new template version.
- The software-registry application package (`software-registry-docs.ts`) is a filed state-registry document under the registered name and is out of scope; cabinet UI texts (not letters/documents) are out of scope.
- Test organization: created by a one-shot deploy seed (production DB is only reachable from the deploy), empty (owner only, no staff, no entries), VIP access until 2036-12-31 so demos never fall to the free plan. The password is not committed in plain text (bcrypt hash only).

## Acceptance criteria

- AC1 (brand): rendered outgoing texts contain «СЕТАП» and no «WeSetup»: shared email layout (header, footer, default From name), all `email.*` dictionary texts, «Письма клиенту» templates, client-documents copy (КП/счёт/договор letters, package name), mailing kinds/presets, partner, lifecycle, balance, billing, inactivity, review-request letters; КП of all 7 layouts (PDF text, web page, email, file names, PDF metadata); contracts of the new template version (text, PDF/DOCX metadata, e-mail copy); new invoices and closing documents (item names, PDF text/metadata). Contracts of versions 2026-11-09 and 2026-10-29 render exactly as before.
- AC2 (phones): every letter (shared layout) and the client-email signature show both company phones (495, then mobile); `{supportPhone}` in templates = both phones; КП of all layouts show both phones in the letterhead/contact/signature/footer instead of a sender or requisites phone; new contracts carry both phones in the seller's requisites.
- AC3 (style): the shared email layout follows the «Письма»/КП letterhead: wordmark + «Ваш электронный ХАССП» and contacts on white, the dotted route line, the title as dark text (no gradient band), body, footer with brand, phones, e-mail and site. In «Письма клиенту» a line «Подпись: ссылка» becomes a button with that caption instead of a raw long URL (plain-text part keeps the URL); the signature is a card with name, position, both phones and e-mail. Screenshots of the «Видеопрезентация и PDF» letter before/after are in raw/.
- AC4 (test org): `prisma/seed-test-org-2026-12.ts`, wired into `scripts/deploy/run.sh` (one-shot, PlatformSetting guard, `--dry-run`), creates organization «ООО «Тест»» with an account (VIP until 2036-12-31) and owner user test@wesetup.ru whose password hash matches the password the owner gave in the task (the password itself is not written anywhere in the repo); does nothing if the user already exists; no plain password in the repo. Verified by a unit test of the pure part and a run against a local PostgreSQL if one can be started.
- AC5 (freeze): «Возможность «заморозки» начислений оплат на период летних каникул» is in the conditions of every КП layout (with and without individual prices, any paid tariff) and in the tariffs block (site pricing and cabinet subscription) as an individual condition of paid tariffs, in ru/en/uz.
- AC6 (checks): `npm run i18n:types`, `npm run typecheck`, `npm run test:changed` (gate) and the affected test files pass; evidence.md/evidence.json written; a fresh verification pass on current files records the verdict.

## Verification

Grep inventory before/after; tests that render letters, КП, contracts, invoices and assert brand/phones/freeze; legacy contract snapshot test unchanged; Playwright screenshots of letters; seed unit test (+ local DB run when possible).

## Addendum 2026-12-10 — AC4 moved to «ООО «Демо»»

On production test@wesetup.ru already existed (an older account, org `cmufrv2nw000mfkts0h9jpywp`), so the seed created nothing and
only set its marker. The owner chose variant (б): a new empty organization «ООО «Демо»», login demo@wesetup.ru, with the password
the owner gave in the follow-up message (not written in the repo, bcrypt hash only). The existing test@ account is left untouched.

- AC4′ (demo org): `prisma/seed-demo-org-2026-12.ts` (renamed from the test-org seed), wired into `scripts/deploy/run.sh` in place of
  the old step (one-shot, PlatformSetting key `once:demo-org:v1`, `--dry-run`), creates «ООО «Демо»» with an account (VIP until
  2036-12-31) and owner user demo@wesetup.ru (name «Руководитель») whose password hash matches the owner's password; does nothing if
  the user already exists; no plain password in the repo. Verified by the unit test and a run against a local PostgreSQL.
