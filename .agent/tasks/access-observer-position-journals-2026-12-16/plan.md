# Access audit, «Наблюдатель», position journals — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Employees see only the journals their position gives them (site, bot, Mini App), a
read-only «Наблюдатель» role with chosen menu sections, and an explicit «авто» checkbox for
position journals.

**Architecture:** The journal ACL derives an unmigrated person's journals from their position
(`journalsAuto ?? no rows`), so every consumer (pages, bot, Mini App, obligations) follows.
The observer is a role preset; the session reads it as management, a proxy + server-session
guard refuses all writes, and the menu/pages follow a section list resolved from the person
or the organization. Position «auto» is a nullable column that wins over rows for access and
leaves task routing alone.

**Tech Stack:** Next.js 16 App Router, Prisma 7 / PostgreSQL, next-auth 4 (JWT), grammy,
next-intl, node:test via tsx.

**Spec:** `.agent/tasks/access-observer-position-journals-2026-12-16/spec.md`

## Global Constraints

- UI text in ru/en/uz at once, then `npm run i18n:types`; no hard-coded Russian in components.
- New UI: fills, no box borders on cards/buttons, single accent `#5566f6`, check dark theme.
- Zod 4, sonner toasts, `getActiveOrgId(session)`, `await params`.
- Observer write refusal text: «Наблюдатель только смотрит — изменения недоступны», code `observer_read_only`.
- Observer default sections: `["journals", "productionControl", "monitoring"]`.
- No-position default journals: `hygiene`, `med_books` (`DEFAULT_POSITION_JOURNAL_CODES`).
- Do not change task-routing rules beyond skipping observers.

## Review Focus

- A legacy position (journalsAuto null) with rows only from the journal side: its unmigrated
  people now see only those rows — expected per spec; test in Task 2 (`follows picked`).
- Observer who is also a member of another organization: preset is user-level, guard applies
  in every org — test in Task 3 (`evaluateObserverRequest` has no org input).
- Observer opening `/` or `/home` after login: must land on the first allowed section, not a
  redirect loop — test in Task 3 (`observerHomeHref` never returns `/home`).
- Toggling «авто» on a position whose people had personal checklist-builder access: kept —
  test in Task 6 (`setPositionJournalsAuto keeps checklist builder`).
- Matrix row saved empty: 400, nothing written — test in Task 6 (route rule helper).

---

### Task 1: Schema

**Files:** Modify `prisma/schema.prisma`.

- [ ] Add `journalsAuto Boolean?` to `JobPosition` (doc comment: null = legacy, auto when no rows).
- [ ] Add `observerSections Json?` to `User` and to `Organization`.
- [ ] `npx prisma generate` succeeds.

### Task 2: Preset `observer` and journal ACL derivation

**Files:** Modify `src/lib/permission-presets.ts`, `src/lib/position-journals.ts`,
`src/lib/journal-acl.ts`; tests `src/lib/journal-acl.test.ts` (extend),
`src/lib/position-journals.test.ts` (extend), `src/lib/permission-presets.test.ts` (extend if exists).

**Interfaces — Produces:**
- `OBSERVER_PRESET = "observer"`; `isObserverMember(user: { permissionPreset?: string|null; isRoot?: boolean|null }): boolean`.
- `isPositionJournalsAuto(journalsAuto: boolean | null | undefined, rowCount: number): boolean`.
- `type FollowedJournals = { kind: "all" } | { kind: "list"; codes: string[] }`;
  `followedPositionJournals(position: { journalsAuto: boolean | null; codes: string[] } | null): FollowedJournals`.
- `decideJournalAcl(actor, op, acl: { migrated: boolean; row: AclRow | undefined; followed?: FollowedJournals } | null)`.

- [ ] Tests: observer → read true, write/finalize false (even with role owner); unmigrated +
  followed all → all ops true; unmigrated + list [a] → read/write a true, finalize false, b false;
  no position → list hygiene, med_books; `isPositionJournalsAuto(null,0)=true`,
  `(null,2)=false`, `(true,2)=true`, `(false,0)=false`.
- [ ] Implement; `loadAcl` selects `jobPosition { journalsAuto, journalAccess { template { code } } }`;
  `getAllowedJournalCodes` returns null for followed all, codes for list, null for observer.
- [ ] Run tests; commit.

### Task 3: Observer access rules (pure)

**Files:** Create `src/lib/observer-access.ts`, `src/lib/observer-access.test.ts`.

**Produces:**
- `OBSERVER_DEFAULT_SECTIONS: NavSectionKey[]`; `parseObserverSections(raw: unknown): NavSectionKey[] | null`
  (null for non-array/empty after filtering); `resolveObserverSections(userRaw: unknown, orgRaw: unknown): NavSectionKey[]`.
- `OBSERVER_WRITE_ALLOWLIST`; `OBSERVER_READ_ONLY_ERROR`, `OBSERVER_READ_ONLY_CODE`.
- `evaluateObserverRequest({ method, pathname, sections }): { action: "allow" } | { action: "deny"; status: 403; error; code } | { action: "redirect"; location: string }`.
- `observerHomeHref(sections): string`; `observerSectionAllowsPath(sections, pathname): boolean`.

- [ ] Tests: POST `/api/journal-documents/x` deny; POST `/api/security/password` allow;
  GET `/api/anything` allow; GET `/settings/users` with ["journals"] → redirect to `/journals`;
  GET `/journals/hygiene` allow; GET `/home` → redirect; GET `/settings/security` allow;
  GET `/unknown-page` allow; POST page `/journals/hygiene` deny; `resolveObserverSections(null, null)`
  = default; `(["staff","bogus"], ["journals"])` = ["staff"]; `([], ["journals"])` = ["journals"].
- [ ] Implement (uses `sectionForPath` from `app-nav.ts`; section homes: first tab href with a
  fixed map for journals → `/journals`, staff → `/team`, monitoring → `/monitoring`, others first tab).
- [ ] Commit.

### Task 4: Session, proxy, guard, menu, banner

**Files:** `src/lib/auth.ts` (jwt + session callbacks), `src/types/next-auth.d.ts`,
`src/lib/server-session.ts`, `src/proxy.ts`, `src/lib/app-nav.ts` (`NavActor.observerSections`,
`visibleNav`, `navAllows`), `src/lib/app-nav.server.ts`, dashboard layout + new
`src/components/layout/observer-banner.tsx`; test `src/lib/app-nav.test.ts` (extend).

- [ ] Nav test: actor role owner, preset observer, sections ["journals"] → visible keys ⊆ {journals, news?}; no item href mapping to `staff`.
- [ ] jwt: when DB preset is observer → `token.observerSections = resolve(...)`, else null.
  session: fresh preset observer (home org, not partner/acting) → `role = "owner"`,
  `observerSections` set. server-session: `enforceObserverGuard` (deny → null session).
  proxy: after point scope, observer claim → `evaluateObserverRequest`; staff-restriction actor
  role → "owner" for observers.
- [ ] Banner strip in dashboard layout when `session.user.observerSections`.
- [ ] Commit.

### Task 5: Observer settings, assignment, exclusions

**Files:** Create `src/app/api/settings/role-presets/observer-sections/route.ts`,
`src/components/settings/observer-sections-card.tsx`, `src/components/staff/observer-sections-field.tsx`;
modify `src/app/api/staff/[id]/preset/route.ts`, `src/app/api/users/[id]/access/route.ts`,
`src/components/staff/staff-access-dialog.tsx`, `src/app/(dashboard)/settings/role-presets/page.tsx`,
`src/app/api/users/[id]/route.ts` (qrAccess), `src/lib/journal-obligations.ts`,
`src/lib/journal-routing.ts`, `src/lib/journal-eligible-employees.ts`.

- [ ] Preset route: body `{ preset, sections?: string[] | null }`; sections only when preset is
  observer (else cleared); observer → `qrAccess=false`, leaving → `qrAccess=true`; empty list 400.
- [ ] Observer-sections route: GET/PUT `{ sections }` (≥1 valid key), `admin.full`.
- [ ] UI blocks; obligations per-user sync returns [] for observers; eligibility helpers skip them.
- [ ] Commit.

### Task 6: Position «auto» — rules and server

**Files:** `src/lib/position-journals.ts`, `src/lib/position-journals.server.ts`,
`src/app/api/positions/route.ts`, `src/app/api/positions/[id]/route.ts`,
`src/app/api/settings/positions/[positionId]/journals/route.ts`, journal-side writers (4),
bootstrap paths (6), `src/lib/job-position-create.ts`; tests extend
`position-journals.test.ts`, `position-journals.server.test.ts`.

**Produces:**
- `positionJournalsChange({ creating, categoryKey, saved, savedAuto, auto, picked, enabled })` →
  `{ ok: true; journalCodes?: string[]; journalsAuto?: boolean } | { ok: false; error: "required" }`.
- `setPositionJournalsAuto({ organizationId, positionId }, client): Promise<{ userIds: string[] }>`.
- `freezeLegacyPositionJournalModes(organizationId, client): Promise<void>`.
- `positionGrantCodes(position: { journalsAuto: boolean | null }, codes: string[]): string[]` ([] when auto true).

- [ ] Tests: dialog rule (auto on unchanged → no change; turn on → `{journalsAuto:true}`;
  turn off with picks → `{journalsAuto:false, journalCodes}`; off with none → required);
  server: auto on unmigrates people, keeps rows and checklist builder; freeze sets true for
  no-row legacy, false for row legacy, leaves explicit.
- [ ] APIs per AC16; freeze before journal-side writes; bootstrap paths use `positionGrantCodes`.
- [ ] Commit.

### Task 7: Position «auto» — UI and texts

**Files:** `src/components/staff/position-journals-field.tsx`, `positions-page-client.tsx`,
`staff-dialogs.tsx`, `position-journals-summary.tsx`, `staff-access-dialog.tsx`,
`src/components/settings/journals-by-position-matrix.tsx` (+ page), positions/users pages,
access page journals card, i18n.

- [ ] Field: auto checkbox; on → value shown = all options, list disabled; off → all ticked.
- [ ] Row text, summary text, matrix «Авто» column, access card «все (авто)».
- [ ] Update «empty = all» texts. Commit.

### Task 8: Telegram and access fixes

**Files:** document + entry pages, `src/lib/bot/handlers/inline.ts`, `owner-stats.ts`,
`src/lib/manager-scope.ts`, `src/app/(dashboard)/mercury/page.tsx`, create `src/lib/role-grant.ts`
(+ test), invite routes, `users/[id]` PUT, `staff-create.ts`.

**Produces:** `canGrantManagerRole(actor: { role?: string|null; isRoot?: boolean|null }): boolean`;
`clampGrantedRole(actor, role: UserRole): UserRole`.

- [ ] Tests: head_chef → false, owner/manager/root → true; clamp manager→head_chef for head chef;
  `getAssignableJournalCodes(scope[a,b], [b,c])` = [b].
- [ ] Implement AC2–AC7. Commit.

### Task 9: Checks, evidence, delivery

- [ ] `npm run i18n:types`, `npm run typecheck`, `npm run test:gate` (full).
- [ ] Local Postgres + dev server: screenshots and API checks → `raw/`.
- [ ] `evidence.md`, `evidence.json`; fresh verification; PR; merge master; squash-merge.
