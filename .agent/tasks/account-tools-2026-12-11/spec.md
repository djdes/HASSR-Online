# Account tools: from a sale to a working cabinet (owner request 2026-12-11)

Owner: «Сделай все кроме 10,11,12 и в прод» — items 1–9 and 13 of the proposal list made after
`root-accounts-passwords-2026-12-10` (create account in /root, password card, root sets a password).

Delivered in two PRs: PR1 = AC1–AC7 (admin tools), PR2 = AC8–AC11 (sales and demo).

## Constraints

- Repo is public: no secrets, no plain passwords in git, logs, audit records, e-mails or SMS. A sign-in link is
  one-time (`MagicLinkToken`, hash only).
- Root tools are super-admin only (`requireSuperRoot`, platform rules `superadmin`), others get 404.
- One schema change: `User.mustChangePassword Boolean @default(false)` (safe column, `prisma db push`).
- UI texts in ru/en/uz + `npm run i18n:types`; design rules (one accent, no box borders, no glow).
- Reuse: `createRootAccount`, `createOrganization` (`copyFromOrganizationId`), `applyOrgTemplate`,
  `createMagicLink`, `/api/public/inn-lookup`, `refreshOrganizationLegalProfile`, `createCrmTask`,
  `createInvoiceOrder`, `seedDemoOrganizationData`.

## Acceptance criteria — PR1

- AC1 (item 7, own password at first login): `User.mustChangePassword`. Root «Новый аккаунт» and root «Пароль»
  have a checkbox «Попросить задать свой пароль при первом входе» (on by default) that sets it. While it is set
  (and ROOT is not impersonating) every dashboard page redirects to `/set-password`: new + repeat, no current
  password needed; saving clears the flag, ends all sessions and sends the user to `/login`.
- AC2 (item 6, send sign-in access): `POST /api/root/organizations/[id]/employees/[userId]/login-access`
  `{channels: email|telegram|sms}` creates a one-time sign-in link valid 7 days and sends it: e-mail (СЕТАП
  letter: organization, login, button «Войти в кабинет», how to set the password; no password inside),
  Telegram (only if the user has linked Telegram), SMS (only to a mobile number, through the SMS service;
  «не подключено» reported, not thrown). Returns per-channel result; audit without the link. UI: «Отправить
  вход» in the done card of «Новый аккаунт» and «Вход» per employee in the root organization card.
- AC3 (item 3, by INN): «Новый аккаунт» has «ИНН» + «Заполнить»: `/api/public/inn-lookup` fills the
  organization name, the director as owner name and ticks the sphere from ОКВЭД. The INN is saved to the
  organization and the ЕГРЮЛ snapshot is loaded after creation (`refreshOrganizationLegalProfile`, best-effort,
  reported in `failed`).
- AC4 (item 5, saved sets): sets in `PlatformSetting` `root.account-recipes` (name, spheres, presets, tariff,
  excluded positions); `GET/POST/DELETE /api/root/accounts/recipes`. The form shows the sets (apply / delete),
  «Сохранить как набор», and a «Должности» list (union of the ticked spheres) where positions can be unticked;
  creation skips unticked positions.
- AC5 (item 4, bulk): `/root/organizations/new/bulk`: template CSV, upload .xlsx/.csv (≤ 100 rows: name*,
  e-mail*, owner*, phone, INN, spheres, password), preview with row errors, common spheres/presets/tariff,
  «Один владелец для всех» (one owner, every organization in his account, plan points = organizations), «Отправить
  вход на почту». Creates row by row, result table and «Скачать доступы (CSV)»; a failed row does not stop the rest.
- AC6 (item 4, clone): root organization card «Клонировать»: new name; owner = the same account owner (new
  point of the network) or a new owner (e-mail, name, password); copies journal set and automation, positions
  with journal access, premises and equipment (checkbox), creates current documents (checkbox); no people, no
  records.
- AC7 (item 13, ownership): root organization card «Сделать владельцем» for an active non-root employee:
  account owner changes, the new owner becomes `owner` member of every organization of the account, the old one
  stays as `manager`; refused when the person already owns another account or the organization has no account;
  audit.

## Acceptance criteria — PR2

- AC8 (item 8, demo reset): presentation organizations (demo@, test@): «Сбросить» on /root clears everything
  in the organization except the owner, the account, the tariff and the membership (new empty organization,
  owner moved, old one deleted through the existing delete path) and «Заполнить за 7 дней» fills it with demo
  data; confirmation dialog; audit.
- AC9 (item 2, personal demo for a lead): CRM contact card «Демо-кабинет»: sphere, name, e-mail, 14 days;
  creates an `isDemo` organization with demo data (expires through the existing purge), links the contact,
  optional sign-in link to the e-mail. Root organization card of a demo: «Перевести в рабочий» — tariff, delete
  journal records (default on), delete sample staff (default on); positions, premises, equipment and settings stay.
- AC10 (item 9, first 14 days): for organizations created ≤ 14 days ago (not demo, not platform): steps «вошёл»,
  «Telegram», «первая запись», «сотрудники»; a block on «Здоровье клиентов»; the CRM cron creates one task per
  stuck step (no sign-in on day 3, no record on day 7), deduped.
- AC11 (item 1, КП → cabinet): the web КП (`/kp/<token>`) gets «Подключиться»: INN (autofill), organization,
  e-mail, name, phone, objects, period, consent. Creates the cabinet (sphere of the КП, presets), invoice by
  the КП prices, sign-in link to the e-mail with «set your password», CRM task to the sender; one cabinet per
  КП link, rate limit per IP, a known e-mail gets «войдите» and a CRM task instead of a second cabinet.

## Checks (both PRs)

typecheck, ESLint of changed files, `npm run test:changed`/gate (full suite when escalated), unit tests of the
new pure modules, source-scanning guard tests, local PostgreSQL run of every new server path, HTTP checks of
access (anonymous / client / root), screenshots, `evidence.md` / `evidence.json`, fresh verification.
