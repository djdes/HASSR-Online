<!-- repo-task-proof-loop:start -->
## Repo task proof loop

For substantial features, refactors, and bug fixes, use the repo-task-proof-loop workflow.

Required artifact path:
- Keep all task artifacts in `.agent/tasks/<TASK_ID>/` inside this repository.

Required sequence:
1. Freeze `.agent/tasks/<TASK_ID>/spec.md` before implementation.
2. Implement against explicit acceptance criteria (`AC1`, `AC2`, ...).
3. Create `evidence.md`, `evidence.json`, and raw artifacts.
4. Run a fresh verification pass against the current codebase and rerun checks.
5. If verification is not `PASS`, write `problems.md`, apply the smallest safe fix, and reverify.

Hard rules:
- Do not claim completion unless every acceptance criterion is `PASS`.
- Verifiers judge current code and current command results, not prior chat claims.
- Fixers should make the smallest defensible diff.
- For broad Codex tasks, bounded fan-out is allowed only after `init`, only when the user has explicitly asked for delegation or parallel agent work, and only when task shape warrants it: use bounded `explorer` children before or after spec freeze, use bounded `worker` children only after the spec is frozen, keep the task tree shallow, keep evidence ownership with one builder, and keep verdict ownership with one fresh verifier.
- This root `AGENTS.md` block is the repo-wide Codex baseline. More-specific nested `AGENTS.override.md` or `AGENTS.md` files still take precedence for their directory trees.
- Keep this block lean. If the workflow needs more Codex guidance, prefer nested `AGENTS.md` / `AGENTS.override.md` files or configured fallback guide docs instead of expanding this root block indefinitely.

Installed workflow agents:
- `.codex/agents/task-spec-freezer.toml`
- `.codex/agents/task-builder.toml`
- `.codex/agents/task-verifier.toml`
- `.codex/agents/task-fixer.toml`
<!-- repo-task-proof-loop:end -->

---

# HACCP-Online (WeSetup) — Agent Guide

## Project Overview

HACCP-Online (branded as WeSetup / Wesetup.ru) is a SaaS platform for electronic HACCP and SanPiN journals at food production facilities in the CIS market. It allows organizations to create, fill, and print regulatory compliance journals (temperature logs, hygiene checks, cleaning schedules, calibration records, etc.), manage staff, equipment, and integrate with external services like Telegram and TasksFlow.

The application is a Next.js 16 monolith deployed on a Linux VPS behind Nginx, managed by PM2.

## Technology Stack

| Layer | Technology |
|-------|------------|
| Framework | Next.js 16.1.6 (App Router) |
| Language | TypeScript 5 |
| UI Library | React 19.2.3 |
| Styling | Tailwind CSS 4 + `tw-animate-css` |
| Components | shadcn/ui (new-york style, CSS variables) |
| Icons | Lucide React |
| Database | PostgreSQL (via `pg` driver) |
| ORM | Prisma 7.4.2 with `@prisma/adapter-pg` |
| Auth | NextAuth.js 4 (JWT strategy, Credentials + Telegram providers) |
| Validation | Zod 4 |
| Toast notifications | Sonner |
| Charts | Recharts |
| PDF | jsPDF + jspdf-autotable |
| Excel | exceljs, xlsx |
| QR/Barcode | html5-qrcode, qrcode |
| Bot framework | grammy (Telegram bot) |
| IOT | Tuya Connector NodeJS |
| AI | Queue of the AI dispatcher (`docs/ai-dispatcher.md`): the site never calls a model directly |
| Runtime | Node.js 22+ |

## Project Structure

```
Wesetup.ru/
├── src/
│   ├── app/                     # Next.js App Router
│   │   ├── (auth)/              # Public routes: /login, /register
│   │   ├── (dashboard)/         # Protected routes with sidebar layout
│   │   │   ├── dashboard/
│   │   │   ├── journals/
│   │   │   ├── settings/
│   │   │   ├── staff/
│   │   │   ├── batches/
│   │   │   ├── capa/
│   │   │   ├── reports/
│   │   │   ├── plans/
│   │   │   ├── competencies/
│   │   │   ├── changes/
│   │   │   ├── losses/
│   │   │   └── sanpin/
│   │   ├── api/                 # API routes (REST endpoints)
│   │   ├── blog/                # Public blog pages
│   │   ├── invite/              # Invite acceptance pages
│   │   ├── mini/                # Telegram Mini App entry
│   │   ├── root/                # Platform admin pages (ROOT only)
│   │   ├── task-fill/           # External task fill entry
│   │   ├── equipment-fill/      # Equipment QR fill entry
│   │   ├── journals-info/       # Public journal info pages
│   │   └── features/            # Public feature/marketing pages
│   ├── components/              # React components
│   │   ├── ui/                  # shadcn/ui primitives
│   │   ├── journals/            # Journal-specific components
│   │   ├── dashboard/           # Dashboard components
│   │   ├── settings/            # Settings components
│   │   ├── staff/               # Staff management components
│   │   ├── shared/              # Shared cross-page components
│   │   └── public/              # Public page components
│   ├── lib/                     # Core business logic and utilities
│   ├── types/                   # Global TypeScript declarations
│   └── i18n/                    # Localization dictionaries
├── prisma/
│   ├── schema.prisma            # Database schema
│   ├── seed.ts                  # Main seed (templates, root user, demo data)
│   ├── seed-job-positions.ts
│   ├── seed-articles.ts
│   ├── seed-demo-screenshots.ts
│   └── seed-haccp-demo.ts
├── scripts/                     # Automation, tests, crawlers, pollers
│   ├── telegram-poller.ts       # Telegram long-polling daemon
│   ├── test-bot-wizard.ts       # Bot smoke tests
│   ├── capture-screenshots.ts
│   └── deploy.sh
├── public/                      # Static assets
├── .github/workflows/deploy.yml # CI/CD pipeline
├── next.config.ts               # Next.js config (build markers, cache headers)
├── src/proxy.ts                 # Next.js 16 proxy (ex-middleware): route guards, redirects, no-cache headers
├── postcss.config.mjs           # Tailwind PostCSS config
├── components.json              # shadcn/ui config
└── tsconfig.json                # TypeScript config
```

### Route Groups

- `(auth)` — Public pages: `/login`, `/register` (3-step wizard with email verification).
- `(dashboard)` — Protected pages with sidebar layout. All routes here require authentication.
- `root/` — Platform admin pages accessible only to `ROOT` users. Non-root requests return 404 (not redirect) to avoid leaking existence.
- `api/` — REST API endpoints. Common pattern: `getServerSession(authOptions)` → role check → ACL check → Zod validation → Prisma query → `NextResponse.json()`.

### Key `src/lib/` Modules

| File | Purpose |
|------|---------|
| `db.ts` | Prisma singleton with `@prisma/adapter-pg` pool |
| `auth.ts` | NextAuth configuration (JWT, Credentials, Telegram providers) |
| `auth-helpers.ts` | `requireAuth()`, `requireRole()`, `requireRoot()`, `getActiveOrgId()`, `isImpersonating()` |
| `journal-acl.ts` | `hasJournalAccess`, `canWriteJournal`, `canFinalizeJournal` with 60-second LRU cache |
| `validators.ts` | Zod schemas for API input validation |
| `email.ts` | Nodemailer wrappers (verification, invite, welcome, alerts) |
| `telegram.ts` | Telegram message sending with retry, dedupe, and `TelegramLog` |
| `pdf.ts` | jsPDF document generation helpers |
| `permission-presets.ts` | «Роль» (permission presets), capabilities, read-only rules |
| `effective-actor.ts` | One «who acts and what may they do» for API keys, MAX, bot, Mini App |
| `user-roles.ts` | Role normalization helpers |
| `invite-tokens.ts` | 32-byte base64url invite tokens with SHA-256 hashing |
| `registration.ts` | 6-digit email verification code logic |
| `tuya.ts` | Tuya IoT device integration |
| `tasksflow-*.ts` | TasksFlow integration (sync, autolink, journal UI mapping) |
| `integration-crypto.ts` | AES-256-GCM encryption for third-party API keys |
| `today-compliance.ts` | Dashboard compliance scoring logic |

## Database Architecture

PostgreSQL with Prisma ORM. Key models:

- `Organization` — Tenant root. Contains subscription, locale, disabled journals, auto-journal codes.
- `User` — Employee or manager. Scoped to one org. Fields: `role`, `isRoot`, `isActive`, `archivedAt`, `journalAccessMigrated`, `telegramChatId`.
- `JobPosition` — Custom job titles per org (management/staff categories with sort order).
- `WorkShift` — Daily shift schedule enabling "assign task to position, not person".
- `JournalTemplate` — Metadata and JSON field definitions for each journal type.
- `JournalEntry` — Individual filled journal row (legacy dynamic form journals).
- `JournalDocument` + `JournalDocumentEntry` — Document-based grid journals (employee × day matrices, e.g., hygiene logs).
- `JournalObligation` — Per-user daily task queue for mobile/Telegram assignment.
- `Area` / `Equipment` / `Product` — Reference data scoped by org.
- `Batch` / `CapaTicket` / `LossRecord` / `ProductionPlan` / `ChangeRequest` / `StaffCompetency` — Operational modules.
- `TasksFlowIntegration` / `TasksFlowUserLink` / `TasksFlowTaskLink` — External task manager sync.
- `Notification` — In-app notification queue with deduplication.
- `AuditLog` / `TelegramLog` / `JournalExternalLog` — Observability tables.
- `EmailVerification` / `InviteToken` / `BotInviteToken` — Token tables with hashing.

Prisma uses `cuid()` primary keys. Multi-tenancy is enforced by scoping every query to `organizationId`.

## Authentication & Authorization

### Three-Tier Access Model

1. **ROOT** (`User.isRoot = true`): Platform superadmin in the synthetic `platform` org (`PLATFORM_ORG_ID=platform`). Sees `/root/*`. Can impersonate any organization.
2. **Management** (`role` in `{owner, manager, head_chef, technologist}`): Sees all journals and users in their org. Bypasses per-journal ACL.
3. **Employee** (`cook`, `waiter`, etc.): After `journalAccessMigrated=true`, only sees journals explicitly granted via `UserJournalAccess` rows. Before migration, has implicit access to all journals.

### Impersonation

ROOT clicks "Войти как X" → `POST /api/root/impersonate` writes `AuditLog` + client calls `useSession().update({ actingAsOrganizationId })`. The JWT callback stores `actingAsOrganizationId`. Dashboard shows a red sticky banner. **Always use `getActiveOrgId(session)`** in server code — never `session.user.organizationId` directly — to respect impersonation context.

### Session

NextAuth JWT strategy with 1-year max age. Custom cookie names prefixed with `haccp-online`. Telegram sign-in via `initData` HMAC verification (no auto-provisioning).

## Build and Development Commands

```bash
# Setup (first time)
cp .env.shared .env
npm install
npx prisma generate
npx prisma db push
npx tsx prisma/seed.ts

# Development
npm run dev              # Next.js dev server

# Build
npm run build            # Production build
npm run lint             # ESLint (Next.js core-web-vitals + typescript)

# Database
npx prisma generate      # Regenerate Prisma client
npx prisma db push       # Push schema changes (no migrations — prototype mode)
npx prisma studio        # Visual DB editor

# Seeds and scripts
npx tsx prisma/seed.ts
npx tsx prisma/seed-job-positions.ts
npx tsx scripts/telegram-poller.ts   # Run bot poller locally
npm run test:bot         # Run bot wizard smoke tests

# Checks (fast targeted mode by default — seconds, not 15 minutes)
npm run typecheck        # incremental tsc --noEmit (tsconfig.typecheck.json + tsconfig.typecheck.tsbuildinfo)
npm run test:changed     # targeted tests for changed files + 1-hop reverse imports (~3–15s)
npm run test:gate        # runs test:changed by default; auto-escalates to full suite on core changes or >25 files
npm run test:gate:full   # forces full 904+ file suite (TEST_FULL=1, ~12–15 min locally)
npm run verify           # pre-push check: typecheck + test:changed (VERIFY_FULL=1 for full suite)
npm test                 # raw full suite via tsx over src/**/*.test.ts (do NOT use for routine fixes)
# One file: node --import tsx --test src/lib/role-access.test.ts
```

## Testing Strategy

- **Unit tests**: Co-located as `*.test.ts` under `src/` (including `.server.ts` / `.client.tsx` sibling mapping to `*.test.ts`). Node.js built-in `node:test` / `assert`, run through `tsx`.
- **Smart targeted gate (`scripts/test-changed.mjs`, `npm run test:changed` / `npm run test:gate`)**:
  - For normal fixes and features (≤ 25 changed code files and no core files touched), `npm run test:changed` and `npm run test:gate` inspect `git diff`, select changed `*.test.ts`, co-located `*.test.ts` (stripping `.server`/`.client`), and 1-hop reverse-import tests across `src/`, completing in **3–15 seconds** instead of 15 minutes.
  - **Auto-escalation to full suite (`mode=full`)**: Automatically runs all 904+ test files when `TEST_FULL=1` / `--full` is passed, `[full-tests]` is in the commit message, `> 25` code files changed, or core files are modified (`package-lock.json`, `prisma/schema.prisma`, `tsconfig*.json`, `tests/.legacy-failures.txt`, `src/lib/db.ts`, `src/lib/auth.ts`, `src/lib/auth-helpers.ts`, `src/lib/user-roles.ts`, `src/lib/journal-acl.ts`).
- **Git hooks**: `pre-commit` runs `scripts/check-secrets.sh` and `scripts/test-related.sh` (`node scripts/test-changed.mjs --staged`, seconds); `pre-push` is a fast no-op (`exit 0`). Do not bypass hooks with `--no-verify`; a failing test must be fixed, not skipped.
- **Smoke tests**: `scripts/test-bot-wizard.ts` validates the Telegram bot registration wizard end-to-end.
- **Screenshot capture**: `scripts/capture-screenshots.ts` for visual regression evidence.
- **CI (`.github/workflows/deploy.yml`)**: `gate` runs `node scripts/test-changed.mjs --ci-plan` immediately after checkout. On normal pushes (`mode=changed` or `mode=none`), the `Type-check` job runs `npm run typecheck` + `npm run test:changed` in one pass while the 4 test shards (`1/4..4/4`) skip `npm ci` and finish in ~10s. Full 4-shard execution runs automatically only when `mode=full`.
- **Production verification**: HTTP probes against `127.0.0.1:3002` (`scripts/post-deploy-check.sh`), automatic rollback on failure (`scripts/deploy-rollback.sh`), PM2 status checks, `.build-sha` / `.build-time` verification.

## Code Style Guidelines

- **UI text**: Russian (user-facing strings).
- **Code and comments**: English.
- **Path alias**: `@/*` maps to `./src/*`.
- **Next.js 16 params**: Page `params` are Promises — always `await params` before destructuring.
- **Toasts**: Use `sonner` (`toast.success()`, `toast.error()`). Never use the deprecated shadcn `toast` component.
- **Zod**: Version 4 syntax (not v3).
- **Prisma queries**: Always scope by `organizationId` or use `getActiveOrgId(session)`. Never query across orgs.
- **Fire-and-forget notifications**: Email and Telegram sends must be wrapped in `try/catch` so they never fail the main operation.
- **File naming**: kebab-case for utilities, PascalCase for components.

## Deployment

### CI/CD Pipeline

File: `.github/workflows/deploy.yml`
Trigger: push to `master` or manual `workflow_dispatch` on `master` (runs on any other branch or tag are rejected).

Architecture & Steps:
1. **Parallel start**: `upload` and `gate` start simultaneously on push to `master`. `deploy` depends only on `upload` (`needs: [upload]`), so production deployment is not delayed by test runners. If either `gate` or `deploy` fails, `notify-failure` sends an alert to Telegram.
2. **Smart CI Gate (`gate`)**:
   - Runs `node scripts/test-changed.mjs --ci-plan` right after checkout (before `npm ci`).
   - **Normal push (`mode=changed` / `mode=none`)**: Shards `1/4..4/4` skip `npm ci` and exit in ~10s. The `Type-check` job installs dependencies once, runs `npm run typecheck`, and runs `npm run test:changed` (taking a few seconds).
   - **Core / large push (`mode=full`)**: Triggered when core files (`package-lock.json`, `prisma/schema.prisma`, `src/lib/db.ts`, `src/lib/auth*`, `tsconfig*.json`), `> 25` code files, `[full-tests]` commit tag, or manual `workflow_dispatch` are used — all 4 shards `1/4..4/4` run the full test suite in parallel.
3. **Upload (`upload`)**: Production server pulls the commit tarball directly from GitHub and verifies its content digest against Actions (falling back to SCP if needed).
4. **Zero-downtime Server Deploy (`deploy`, 3 SSH steps)**:
   - Step 1/3 (`setup`): Preserves `public/uploads` symlink, backs up `.next/cache`, runs `npm ci` only if `package-lock.json` changed, runs `prisma generate`, writes `.build-sha`.
   - Step 2/3 (`build + verify`): Builds into isolated `.next-build` while the live site keeps serving from `.next`, verifies all client-reference manifests, and copies old static chunks so open tabs don't hit `ChunkLoadError`.
   - Step 3/3 (`db push + seeds + pm2 restart + prewarm`): Applies safe schema changes (`scripts/apply-safe-schema.cjs`), runs idempotent seeds, atomically swaps `.next-build` → `.next`, restarts PM2 (`haccp-online` + `haccp-telegram-poller`), prewarms routes (`scripts/prewarm-routes.sh`), and verifies health (`scripts/post-deploy-check.sh`) with automatic rollback to `.next-previous` on failure.

### Production deploy rules (master only)

Production runs only code that is on `origin/master`. Everyone may deploy, and only from master:

- **Normal path:** push to `master` and the workflow deploys it. To redeploy, use **Run workflow** with the `master` branch selected.
- **Never deploy anything else:** not a feature, release or old branch, not a tag, not a local or uncommitted working tree, not a release snapshot (e.g. `.codex-releases/...`). Do not hot-patch or rebuild other code on the server. A fix that is not in master will be overwritten by the next deploy, so commit and push it to master first.
- **Do not use Re-run on an old deploy run.** A re-run deploys that run's old commit with its old workflow file. Runs created before 2026-10-24 also lack the checks below, and runs from before 2026-10-16 still run `prisma db push --accept-data-loss`.
- **Manual deploy** (`scripts/deploy.sh`, SSH) is only for when Actions is unavailable, and only from a clean checkout of the current `origin/master`, e.g. `git worktree add ../wesetup-deploy origin/master`. The script refuses anything else.
- **Roll back** with `git revert` on master. The workflow refuses to deploy a commit older than the master commit production is serving.
- **Server catch-up agent** (`scripts/deploy-agent.mjs`, `docs/deploy-agent.md`): every 5 minutes the server compares its build with master; if the GitHub deploy of the master head failed before step 3/3 or never started, the server deploys that same commit itself with the step scripts from that commit's `deploy.yml`, under the shared lock `~/.wesetup-deploy.lock.d`, and reports to Telegram. It never touches a step 3/3 failure or a master that is not ahead of production. Pause it during manual work on the server with `touch ~/.wesetup-deploy-agent-off`.
- **Keep branches fresh.** A branch carries its own copy of `deploy.yml`, and "Run workflow" on a branch uses that copy. Base branches on a fresh master and delete them after merging.

### Production Environment

- **Server**: Linux VPS, Nginx reverse proxy
- **Process manager**: PM2
- **App port**: `3002`
- **Deploy path**: `/var/www/wesetupru/data/www/wesetup.ru/app`
- **The deployed directory is NOT a git checkout** — verify using `.build-sha`, not `git status`.

### Required Environment Variables

Critical env vars (see `.env.shared` for template):
- `DATABASE_URL` / `DATABASE_URL_DIRECT` — PostgreSQL connection
- `PLATFORM_ORG_ID=platform`
- `ROOT_EMAIL`, `ROOT_PASSWORD_HASH` (or `ROOT_PASSWORD` for dev)
- `NEXTAUTH_SECRET`, `NEXTAUTH_URL`
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` — SMTP relay (see `src/lib/email.ts`; empty `SMTP_HOST` in dev = emails only logged)
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_LINK_TOKEN_SECRET`, `TELEGRAM_WEBHOOK_SECRET`
- `EMAIL_VERIFICATION_TTL_MIN`, `TELEGRAM_LOG_RETENTION_DAYS`
- `INTEGRATION_KEY_SECRET` — for encrypting third-party API keys
- `TASKSFLOW_*` — TasksFlow integration endpoints

## Security Considerations

- **Passwords**: Stored as bcrypt hashes. Invite tokens store SHA-256 digests, never raw values.
- **Email verification codes**: bcrypt-hashed with attempt limiting and TTL.
- **External API tokens**: Organization-scoped bearer tokens (`Organization.externalApiToken`). Idempotency keys prevent double-writes (`JournalExternalIdempotency`).
- **Third-party credentials**: Encrypted with AES-256-GCM (`integration-crypto.ts`).
- **Telegram init data**: HMAC-SHA256 verified against bot token before login.
- **ACL cache**: `journal-acl.ts` uses a 60-second LRU. Call `invalidateJournalAcl(userId)` after ACL changes.
- **Non-root `/root/*` access**: Returns 404 (not redirect) to prevent information leakage.
- **Cache headers**: App pages carry strict `no-store` headers. Next.js static assets (`/_next/static/*`) are cached for 1 year.

## Ключ подписи «Сетап помощника» (Android, `mobile/setup-helper`)

Ключ выпуска (с 1.2.0, сертификат SHA-256 `20b6bd34…dfecb4`) хранится в трёх местах и **никогда не кладётся в git** (репозиторий публичный):
- сервер wesetup.ru: `/var/www/wesetupru/data/secrets/setup-helper/` — `setup-helper-release.jks` + `setup-helper-release.env` (пароли), права 700, вне сайта и деплоя;
- рабочий компьютер: `C:\Users\Oleg\.wesetup-keys\`;
- секреты GitHub `SETUP_HELPER_KEYSTORE_BASE64`, `SETUP_HELPER_KEYSTORE_PASSWORD`, `SETUP_HELPER_KEY_ALIAS`, `SETUP_HELPER_KEY_PASSWORD` — ими CI подписывает выпуск.

Потеря ключа = на всех телефонах приложение переставлять вручную. Как выпустить версию — `mobile/setup-helper/README.md`, раздел «Подпись».

## Conventions for AI Agents

- **«В прод»** from the owner means: merge the task's PR into `master` (squash) without asking again; the push to `master` deploys it.
- **SEO, ПФ (`втоп.online`), Topvisor и GoGetLinks — обязательная база знаний в `docs/seo/`:** перед любым SEO-аудитом, подбором ключей, разбором позиций или закупкой ссылок обязательно прочитай [`docs/seo/README.md`](docs/seo/README.md), [`docs/seo/current-state.md`](docs/seo/current-state.md), [`docs/seo/gogetlinks-and-pf-reglament.md`](docs/seo/gogetlinks-and-pf-reglament.md) и [`src/content/seo-redirects.ts`](src/content/seo-redirects.ts). Все новые находки (срезы Topvisor, Вордстат, изменения в ПФ и приоритеты ссылок) сохраняй обратно в `docs/seo/current-state.md` и синхронизируй с [`src/lib/seo/seo-current-strategy.ts`](src/lib/seo/seo-current-strategy.ts), чтобы ИИ-диспетчер анализа вебмастеров (`wesetup_ggl_webmasters`) всегда учитывал актуальную стратегию.
- **Единое правило быстрой проверки для всех агентов (никаких 15-минутных полных прогонов на обычных задачах):**
  - **По умолчанию** перед коммитом, пушем и мерджем в `master` всегда запускай `npm run typecheck` и `npm run test:changed` (или `npm run test:gate` / `npm run verify`, которые теперь по умолчанию вызывают `scripts/test-changed.mjs`). Это прогоняет только затронутые тесты и обратные импорты за **5–20 секунд**.
  - **Запрещено** запускать полный `npm test` или `npm run test:gate:full` (904+ файлов, 15 минут) на мелких фиксах и обычных задачах. Полный прогон включается автоматически самим `test-changed.mjs` только при изменении ядра (`package-lock.json`, `prisma/schema.prisma`, `src/lib/db.ts`, `src/lib/auth*`, `tsconfig*.json`) или при `> 25` изменённых файлах кода (либо принудительно через `[full-tests]` в сообщении коммита / `npm run test:gate:full`).
- **Always deliver to `master`, without conflicts.** Finished work goes to production through `master` every time; do not leave it on a side branch. Before merging: `git fetch origin master`, merge `origin/master` into the task branch (never rebase or force-push a branch someone else uses), resolve any conflicts there (regenerate lockfiles, Prisma client and `i18n:types` output with the repo tools, never by hand), rerun `npm run typecheck` and `npm run test:gate` (targeted gate with auto-escalation), push, and only then merge the PR into `master` (squash). Merge only a PR that is mergeable and green; never merge with unresolved conflicts, never skip or disable a failing test. The owner's standing permission covers this merge, so do not ask again. Mention in the PR what the deploy changes (for example a new nullable column applied by `prisma db push`).
- **UI texts go through translations, in every language at once.** Any visible text (a new one or a renamed one, e.g. «К Вам пришла проверка» → «Пришла проверка») is changed in all dictionaries `src/i18n/messages/{ru,en,uz}.json` in the same commit, then `npm run i18n:types` regenerates `message-contract.d.ts`. Never hard-code a Russian string in a component and never leave one locale behind. Menu labels must fit on one line in the sidebar.
- **Design «Новая» (optional, `data-view-design="new"`, chosen next to Светлая/Тёмная in the theme menu; `lib/view-prefs.ts`).** The classic design stays as it was. New-design styling goes through the Tailwind variant `newd:` (globals.css), `useNewDesign()` for structural differences, and the generated palette below; never change the classic look when working on the new one.
- **Colours of «Новая»: black and greys, no indigo.** In the new design the light theme repaints the old indigo classes (`#5566f6`, `#4a5bf0`, `#3848c7`, `#f5f6ff`, `#eef1ff`, …) through the generated `src/app/neutral-palette.css` (`npm run palette:neutral`; `src/app/neutral-palette.test.ts` fails when it is stale). New code uses neutral colours directly: primary `#111114` (hover `#2c2d36`), selected/pressed `#ececef`, hover `#f1f1f4`/`#f4f4f6`, borders `#dcdde3`/`#e7e7ec`, muted text `#5f6170`/`#6a6c7a`. Accents (sparingly: icons in outlined squares, check marks, info): blue `#2f80c9` (border `#b6d6f0`, tint `#eef6fd`), pink `#d6408a` (border `#f2c1d9`, tint `#fdf2f7`); info strips light blue `#dcebf8` with an «i» icon. Each of these neutral colours has its dark-theme value in `app-theme.css` (block «Нейтральные цвета «Новой» темы в тёмной»): a new neutral hex goes there too, or it stays light-on-dark-unreadable in the dark theme.
- **One accent, the same in both themes, no decoration (owner, 2026-11-21; `src/app/one-accent.test.ts`).** Buttons and menu icons have one colour: the primary fill is `#5566f6` in the light and in the dark theme, menu icons take the single `[data-tone]` accent from `app-theme.css` and have no tile of their own. Other colours are only for status (success, warning, error, unread). Do not add per-item hues, gradients on buttons, badges, avatars or cards, coloured glow shadows (`shadow-[…rgba(85,102,246,…)]`), or icons that wiggle, pop or lift on hover; a light element on the brand fill must stay light in the dark theme. Check a new screen in both themes.
- **No box borders: surfaces differ by fill (owner, 2026-11-22, «как в приложении Claude»; `src/app/borderless.test.ts`).** In the cabinet a neutral grey box border (`border border-[#dcdfed]`, `border-[#ececf4]`, …) is made transparent by the generated `src/app/borderless.css` (`scripts/gen-borderless.mjs`; run `npm run borderless` after adding a new neutral border colour, the test fails when the file is stale). A card is a plain surface on the tinted canvas (`--app-canvas`); a box that lies on another surface gets the soft fill `--app-veil` (hover `--app-veil-hover`). A border stays only where it means something: form fields, tables and journal grids, pictures and colour swatches, selected / hovered / focused / invalid states, status colours. In new code do not outline cards, buttons, chips or empty slots, do not draw dashed boxes or a box inside a box, and do not put divider lines in menus; for a soft button or tile use `bg-[var(--app-veil)]`. A paid feature is marked «Премиум» (`navigation.shell.badges.pro`), a plain small caption without a pill. Opt out for one element: `data-keep-border`.
- Visible UI follows the project design system (`design-system` skill, `.claude/skills/design-system`): every screen must look like one product.
- For non-trivial refactors, `karpathy-guidelines` is the coding discipline to follow; for a new feature that touches existing code, lock the scope first (a frozen spec, see the proof loop above).
- The `.cursorrules` file in repo root repeats the key coding rules for Cursor.
- The local `CLAUDE.md` (not in git) holds operational notes: production probes, SSH access (the password stays in the local `.env`), architecture principles. Refer to it for deployment commands and troubleshooting.


## Работа с Git: обязательный `git fetch` и актуализация коммитов и веток

- **Перед началом любой работы в git-репозитории (и в начале сессии):** обязательно выполняй `git fetch --all --prune`, проверяй статус веток и свежие коммиты (`git status -sb`, `git branch -vv`, `git log --oneline -n 5 HEAD..origin/master`) и актуализируй локальную ветку (`git pull --rebase --autostash origin master`), чтобы никогда не работать поверх устаревшей ревизии и не создавать конфликтов с удалёнными коммитами и CI/CD.
- **Новые ветки** создавай только от актуального состояния `origin/master`.
