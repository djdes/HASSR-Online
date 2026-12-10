# Demo VIP for a year; root creates accounts with presets and a password; passwords for users

Frozen 2026-12-10, before implementation.

Owner's request (verbatim): «Установи на этот demo аккаунт тариф вип максимальный на год. А так же дай возможность от админа
создавать пустые аккаунты с возможностью чекбоксами указать сферу, преднастроенные данные какие нибудь по максимуму, задавать
пароль. А так же любому пользователб просматривать текущий если возможность и устанавливать новый пароль.»

Interpretation:
- «Demo» = the «ООО «Демо»» account (demo@wesetup.ru) created by #482. «ВИП максимальный на год» = the top tier «ВИП», yearly
  period, paid until 2027-12-10 23:59:59 MSK. Points stay at 1: «ВИП» is already the highest tier, and 500 points would add
  millions of ₽ of fake MRR to the root dashboard (org-metrics counts planPoints). Production is changed by a one-shot deploy seed.
- «От админа» = ROOT super-admin (`requireSuperRoot`, the same right as editing employees in /root). «Пустой аккаунт» = a new
  organization + owner login + tariff account, with no journal records unless the admin ticks the demo-history preset.
- «Чекбоксами указать сферу» = one or more spheres of `ORG_SPHERES`; the first ticked one is the organization type; the journal
  set is the union of the spheres' sets.
- «Преднастроенные данные по максимуму» = every preset the product already has, each a checkbox: journal set by spheres,
  positions with journal access (onboarding presets), object/rooms/workshops/equipment (venue template, `onboarding-templates`),
  journal documents for the current period created now and every month (autoJournalCodes + `ensureDocumentsFor`),
  sample staff without logins, and filled journals for the last 7 days (the demo seeder).
- «Любому пользователю просматривать текущий (если возможно) и устанавливать новый пароль»: the current password cannot be shown
  to anyone — only a bcrypt hash is stored; the UI says so. Two readings are both covered: every user can set a new password
  for himself (/settings/security), and the ROOT super-admin can set a new password for any user of any organization (/root card).

## Acceptance criteria

- AC1 (demo VIP year): a one-shot deploy seed (PlatformSetting guard, `--dry-run`, wired into `scripts/deploy/run.sh`) sets the
  account and organization of demo@wesetup.ru to plan `vip`, cycle `year`, paid until 2027-12-10T20:59:59Z; does nothing if
  the user is missing; changes nothing else. The create path of the demo seed uses the same plan/cycle/end. Unit test + local DB run.
- AC2 (root create account — API): `POST /api/root/accounts`, super-admin only (others 404), validates (zod v4): organization
  name, login e-mail (free, case-insensitive), owner name, optional phone, password (8–200), ≥1 sphere, preset flags, tariff
  (trial | standard | premium | vip, cycle month | year, points 1–500, paid-until date for paid tiers). Creates in one
  transaction organization + owner (role manager, verified e-mail, journalAccessMigrated) + account (plan, end, cycle, points)
  + owner membership, then applies the ticked presets, writes an audit record, returns ids and per-preset counts.
  Busy e-mail → 409; invalid body → 400 with a field code.
- AC3 (presets): pure helpers (unit-tested): journal set of several spheres = union of `defaultEnabledCodesFor` (health check
  stays off); positions of several spheres = union by name with merged journal codes; venue template per sphere (or none);
  auto-journal codes = preset auto codes ∩ enabled set; paid-until default = +1 month / +1 year. The venue template part of
  `/api/settings/onboarding-template` moves to a shared server function used by that route (behaviour unchanged) and by the
  root creation. Demo history runs first on the fresh organization and replaces sample staff and the venue template.
- AC4 (root create account — UI): `/root/organizations/new` (super-admin), reached by «Создать аккаунт» on the root clients
  page. Form: name, e-mail, owner name, phone, password with show/hide + «Сгенерировать», sphere checkboxes, preset checkboxes
  (defaults: everything but sample staff and demo history), tariff fields. After success: a card with login, password, login
  link, «Скопировать» and links to the organization card and «Войти как». All texts in ru/en/uz, `npm run i18n:types`.
- AC5 (passwords): (a) /settings/security has a «Пароль» card for every user: explains the current password cannot be shown;
  current + new + repeat with show/hide; user without a password sets one without the current; refused while ROOT
  impersonates; rate-limited; after change all sessions end and the user goes to /login. API `POST /api/security/password`.
  (b) /root organization card: «Пароль» next to «Изменить» for every non-root employee (super-admin): set a new password
  (show/hide, generate, copy), the note that the current one cannot be shown; the user's sessions end; audit record. API
  `POST /api/root/organizations/[id]/employees/[userId]/password`. No password is logged or stored in plain text.
- AC6 (checks): typecheck, lint of changed files, `npm run test:changed` (gate), new unit tests pass; local PostgreSQL run of the
  account creation with every preset and of both seeds; screenshots of the new screens; evidence.md/evidence.json; fresh
  verification on current code records the verdict.
