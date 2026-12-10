# Evidence — СЕТАП в письмах, КП и договорах; телефоны; стиль писем; «ООО «Тест»»; «заморозка»

Builder evidence against the frozen spec (spec.md). Raw files are in `raw/`.

## AC1 — brand «СЕТАП» (en/uz «SETAP»)

- Shared email layout (`src/lib/email.ts`): letterhead wordmark + «Ваш электронный ХАССП», footer «© 2026 СЕТАП · …»,
  default From «СЕТАП <noreply@wesetup.ru>» (also `mailing/transport.server.ts`); headings drop «— СЕТАП/WeSetup» from subjects.
- i18n ru/en/uz: scopes `email`, `rootOrganizationManagement.mail/serviceEmails/contacts.login`, `rootClientDocuments`,
  `rootMailingKindFields.message`, `rootEmails.templates`, `journalPdf.partnerFooter`, staff QR print headings, referral share
  texts, reports/archive readme, `telegram.bot` — 0 «WeSetup» left in these scopes (`raw/grep-wesetup-after.txt`).
- Letters in code: client documents (КП/счёт/договор letters, package), mailing kinds and presets, partner, lifecycle, balance,
  billing, abandoned orders, support replies (chat + Telegram), review requests, magic link, platform test mail, CRM notice,
  payment description, Telegram notification bot and MAX bot replies, push title, vCard, checklist PDF footer, blank copyright.
- КП, all 7 layouts: PDF text and metadata, web pages, email, file names (`SETAP-KP*.pdf` ASCII, «СЕТАП» in UTF-8 names).
- Contracts: `CONTRACT_TEMPLATE_VERSION = "2026-12-10"` names the service «СЕТАП» (subtitle, clause 1.1, appendix 1 item);
  `contractBrand()` keeps «WeSetup» for version 2026-11-09; 2026-10-29 module untouched. Test
  `brand: new contracts name the service «СЕТАП», contracts of version 2026-11-09 keep «WeSetup»`.
- Invoices and closing documents: item names and PDF texts/metadata. Closing document lines are stored at issue — old ones keep their text.
- Remaining «WeSetup» in letter/document modules: legacy contract text, the 2026-11-09 brand switch, header `X-WeSetup-Mailing`,
  the heading regex (`raw/grep-wesetup-after.txt`). Site/SEO pages, cabinet UI and the software-registry package are out of scope.

## AC2 — both phones (495 first, then mobile)

- `COMPANY_PHONES_LINE` = «+7 (495) 109-65-43, +7 (925) 305-80-77» (`company-contacts.ts`).
- Email letterhead and footer: both `tel:` links (test «шаблон: бланк КП…»); welcome email support line; `{supportPhone}` in client templates.
- Client-email signature card and text part: company phones, the sender's own phone no longer printed (`client-email.test.ts`).
- КП: letterhead, contacts, signer and footer of all layouts; web views render one `tel:` link per phone (`phoneParts`).
  Default КП message signs «С уважением, имя\n+7 (495) …, +7 (925) …».
- New contracts: seller phone = both numbers, clause «телефоны …» (contract test). Lifecycle, trial feedback, billing texts use both.

## AC3 — style

- New shared layout: white letterhead (wordmark, tagline, phones/site on the right, hidden on mobile), dotted route line,
  dark 27px title (no gradient), body 17px, footer with route line, wordmark, phones, e-mail, site, Telegram, copyright.
- «Письма клиенту»: a «Подпись: https://…» line becomes a button (first primary, others light, consecutive lines grouped);
  bare URLs shown without protocol and shortened; text part keeps the URLs; signature is a card (initials, name, position, phones, e-mail).
- Plain-text part: `tel:` links no longer repeat the number in brackets.
- Screenshots: `raw/mail-before.png` (old gradient band, raw URLs) vs `raw/mail-after.png`, `raw/mail-after-mobile.png` (380px).
  КП PDFs first pages: `raw/kp-*.png` (letterhead with both phones, «СЕТАП», freeze term).

## AC4 — «ООО «Тест»»

- `src/lib/presentation-org.ts` (data, bcrypt cost-12 hash only), `prisma/seed-test-org-2026-12.ts` (PlatformSetting `once:test-org:v1`,
  `--dry-run`, skips when test@wesetup.ru exists, one transaction: organization, manager, account VIP until 2036-12-31 23:59:59 MSK,
  owner membership, marker; no emails), wired into `scripts/deploy/run.sh` after the platform-notify seed (timeout 180, warn on failure).
- Unit test `src/lib/presentation-org.test.ts` (3 tests pass).
- Local PostgreSQL 16 run (`raw/seed-test-org-local.txt`): dry-run, create, second run «already done», marker removed + user exists →
  «already exists — nothing to create», DB rows as expected, `bcrypt.compare(password from the task, stored hash) → true`
  (the password itself is not written in the repo).

## AC5 — «заморозка»

- `SUMMER_FREEZE_TERM` (`plan-catalog.ts`) in: detailed КП payment terms (`content.ts`), design view notes (`design.ts`),
  short/faq/letter price notes (`sheets.ts`, every branch incl. networks), full/brief «Индивидуальные условия» and cold offer (`sheets-setup.ts`).
- Tariffs block (site `/pricing`, home, cabinet): `landingComponents.tariffs.note.summerFreeze` in ru/en/uz,
  test «paid plans carry the individual summer-holiday freeze term on the site and in the cabinet».

## AC6 — checks

- `npm run i18n:types` — regenerated `message-contract.d.ts`.
- `npm run typecheck` — exit 0; ESLint on changed files — exit 0 (`raw/checks.txt`).
- Affected tests (343 files): 2285/2286 pass, the one failure fixed and rerun green (`raw/affected-tests.txt`).
- Full suite (the gate escalates: >25 code files): first run 4 new failures, all fixed (placeholder-org rule — the org name moved
  to the prisma seed; КП link preview/PDF name expectations); second run 8918 pass / 0 fail (`raw/gate-full.txt`).

## Fresh verification (after merging origin/master 7376ad706, HEAD 4cf35bc8e)

- `npm run typecheck` exit 0; `npm run test:gate` (full) 8918 pass / 0 fail (`raw/gate-full.txt`).
- Direct check on current code (`raw/verify-current.json`): 42 КП combinations (7 layouts × list/individual prices × standard/premium/vip)
  all contain the freeze term, +7 (495) 109-65-43 and +7 (925) 305-80-77, no «WeSetup», and render a PDF; the shared email layout has both
  phones, «СЕТАП», no «WeSetup», no gradient band; contract 2026-12-10 says «СЕТАП», 2026-11-09 and 2026-10-29 keep «WeSetup».

Verdict: PASS for AC1–AC6.

## Addendum — AC4′ «ООО «Демо»» (demo@wesetup.ru)

- Prod deploy of #481 logged `[test-org] test@*** already exists … nothing to create` → owner picked the demo variant.
- `prisma/seed-demo-org-2026-12.ts` (git mv of the test-org seed): org «ООО «Демо»», `once:demo-org:v1`, log tag `[demo-org]`;
  `src/lib/presentation-org.ts`: email demo@wesetup.ru, user «Руководитель», new bcrypt hash (cost 12) of the owner's password;
  `scripts/deploy/run.sh`: the old test-org step replaced by the demo step (timeout 180, warn on failure).
- `src/lib/presentation-org.test.ts` + `journal-responsibles-org.smoke.test.ts`: 91 pass / 0 fail.
- Local PostgreSQL 16 (`raw/seed-demo-org-local.txt`): dry-run, create, second run «already done»; rows: org «ООО «Демо»» restaurant
  vip 2036-12-31 with account, user demo@wesetup.ru manager, migrated, verified, active; account vip; member owner; marker
  `once:demo-org:v1`; `bcrypt.compare(owner's password, stored hash) → true`.
- `grep` for the plain password over the repo: no matches.
