# «Доступ к QR» + position journals — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a per-employee «Доступ к QR» switch (on by default) enforced on every QR fill surface, and journals that come from the employee's position (picker with defaults hygiene + med_books, propagation to the people of the position).

**Architecture:** pure rules in `src/lib/position-journals.ts` (defaults, code validation, routing exception, summary text), DB glue in `src/lib/position-journals.server.ts` (rewrite position rows, propagate to users, sync on position change), an opt-in `requireQrAccess` in `resolveQrFillActor` plus QR roster filters, and three small client pieces (`QrAccessSwitch`, `PositionJournalsSummary`, `PositionJournalsField`) used by the add / edit / access / position windows.

**Tech Stack:** Next.js 16 route handlers, Prisma 7, Zod 4, React 19 client components, next-intl, node:test via tsx.

**Spec:** `.agent/tasks/qr-access-position-journals-2026-12-15/spec.md`

## Global Constraints

- Default journals of a new position: `["hygiene", "med_books"]`, only those not in the org's `disabledJournalCodes`; `commission` → `[]`.
- Propagated rows: `canRead: true, canWrite: true`; an existing `canFinalize` is kept; new rows `canFinalize: false`.
- Empty journal set never propagates; PATCH refuses non-empty → empty.
- QR refusal: HTTP 403, `errorCode: "equipmentFill.errors.qrAccessOff"`.
- Every visible string in `src/i18n/messages/{ru,en,uz}.json`, then `npm run i18n:types`.
- No box borders on new surfaces (fill `bg-[var(--app-veil)]` / `#f5f6ff`), single accent `#5566f6`, both themes.
- Do not change `src/lib/journal-acl.ts`.

## Review Focus

1. A position whose people are managers (management roles bypass ACL): propagation must still write rows without breaking anything — test that `planUserJournalSync` treats them like everyone else.
2. Moving a person from a configured position to an unconfigured one: they must end with `journalAccessMigrated = false` and no rows (else they would see nothing) — test in `position-journals.server.test.ts`.
3. A QR-off person who already holds a valid object PIN pass cookie: the save must still be refused (`resolveObjectActor` → `requireQrAccess`) — covered by the refusal unit test on `qrAccessRefusal` + call-site review.
4. An org with hygiene disabled: a new position gets only `med_books` (or nothing) — test in `position-journals.test.ts`.
5. Routing for an unmigrated person on an unconfigured position after another position gets hygiene: still eligible for hygiene, not for e.g. `cleaning` — test of `keepsDefaultJournalTasks`.

---

### Task 1: Pure rules — `src/lib/position-journals.ts`

**Files:** Create `src/lib/position-journals.ts`, `src/lib/position-journals.test.ts`.

**Interfaces — Produces:**
- `DEFAULT_POSITION_JOURNAL_CODES: readonly ["hygiene", "med_books"]`
- `defaultPositionJournalCodes(categoryKey: string, disabledCodes: ReadonlySet<string>): string[]`
- `cleanJournalCodes(raw: readonly unknown[], known: ReadonlySet<string>): { ok: true; codes: string[] } | { ok: false; unknown: string[] }` (trim, dedupe, keep order)
- `keepsDefaultJournalTasks(user: { journalAccessMigrated: boolean; jobPositionId: string | null }, templateCode: string, configuredPositionIds: ReadonlySet<string>): boolean`
- `positionJournalsPreview(codes: readonly string[], nameOf: (code: string) => string, visible?: number /* 3 */): { names: string[]; more: number }`

- [ ] Step 1: tests — defaults (staff → both; commission → []; hygiene disabled → `["med_books"]`); `cleanJournalCodes` (dedupe, unknown code reported); `keepsDefaultJournalTasks` (true for unmigrated / no position / unconfigured position on `hygiene` and `med_books`; false for migrated, for configured position, for `cleaning`); preview (5 codes → 3 names + more 2; sorted by display name).
- [ ] Step 2: run `node --import tsx --test src/lib/position-journals.test.ts` → FAIL (module missing).
- [ ] Step 3: implement.
- [ ] Step 4: same command → PASS.

### Task 2: Data + server — column, defaults, propagation, APIs

**Files:**
- Modify: `prisma/schema.prisma` (`User.qrAccess Boolean @default(true)` next to `qrPinHash`), run `npx prisma generate`.
- Create: `src/lib/position-journals.server.ts`, `src/lib/position-journals.server.test.ts`.
- Modify: `src/lib/job-position-create.ts`, `src/app/api/positions/route.ts`, `src/app/api/positions/[id]/route.ts`, `src/app/api/settings/positions/[positionId]/journals/route.ts`, `src/lib/staff-create.ts`, `src/app/api/staff/route.ts`, `src/app/api/users/[id]/route.ts`, `src/app/api/users/[id]/access/route.ts`.

**Interfaces — Produces:**
- `type PositionJournalsDb = Pick<typeof db, "journalTemplate" | "jobPositionJournalAccess" | "user" | "userJournalAccess">`
- `loadPositionJournalCodes(organizationId: string, client?: Pick<typeof db, "jobPositionJournalAccess">): Promise<Map<string, string[]>>`
- `writePositionJournals(p: { organizationId: string; positionId: string; codes: string[] }, client: PositionJournalsDb): Promise<{ ok: true; userIds: string[] } | { ok: false; missing: string[] }>` — rewrites the position rows; non-empty → `grantExactJournals(users of the position, codes)`; returns user ids to invalidate after commit.
- `grantExactJournals(userIds: string[], codes: string[], client): Promise<void>` — `user.updateMany(migrated=true)`, `userJournalAccess.deleteMany(notIn)`, `updateMany(in → canRead/canWrite true)`, `createMany(skipDuplicates)`.
- `syncUserToPosition(p: { organizationId: string; userId: string; positionId: string }, client): Promise<void>` — non-empty → `grantExactJournals([userId], codes)`; empty → migrated=false + delete rows.
- `createJobPosition(orgId, { name, categoryKey, plannedHeadcount?, journalCodes? }, client?)` → `{ ok: true; position; journalCodes: string[] }`.
- API: `POST /api/positions` body `journalCodes?: string[]` → `{ position: { ...position, journalCodes } }`; `PATCH /api/positions/[id]` body `journalCodes?: string[]` → `{ position: { ...updated, journalCodes } }`, 400 `{ code: "journals-required" }` for non-empty → empty, 400 for unknown codes; `GET /api/users/[id]/access` adds `user.qrAccess: boolean`, `position: { id; name; categoryKey; journalCodes: string[] } | null`, `canEditPositions: boolean`; `PUT /api/users/[id]` and `POST /api/staff` accept `qrAccess?: boolean`.

- [ ] Step 1: fake-client tests for `writePositionJournals` (rows rewritten; users of the position get exactly the set, `canFinalize` kept, manager included, root skipped; empty set touches no user; unknown code → `{ ok: false, missing }`) and `syncUserToPosition` (configured → strict with set; unconfigured → unmigrated, rows gone).
- [ ] Step 2: run them → FAIL.
- [ ] Step 3: schema + generate; implement server helpers; wire APIs (transactions with `db.$transaction(async (tx) => …)`, then `invalidateJournalAcl` per returned user). Matrix PUT uses `writePositionJournals`. Users PUT: on `nextPosition` call `syncUserToPosition` after the update and invalidate. `createStaffMember` gets `qrAccess?: boolean` (default true).
- [ ] Step 4: tests PASS; `npm run typecheck` PASS.

### Task 3: Routing safety

**Files:** Modify `src/lib/journal-routing.ts` (`getEligibleEmployees`), `src/lib/journal-eligible-employees.ts`.

**Interfaces — Consumes:** `keepsDefaultJournalTasks`, `DEFAULT_POSITION_JOURNAL_CODES` from Task 1.

- [ ] Step 1: `getEligibleEmployees`: select `journalAccessMigrated`; when the template code is a default code and `allowedPositions.size > 0`, load the org's configured position ids (`jobPositionJournalAccess.findMany({ where: { organizationId }, distinct: ["jobPositionId"] })`) and accept users for which `keepsDefaultJournalTasks` is true (after the override check).
- [ ] Step 2: `getEligibleEmployeesForJournal`: same exception as an `OR` branch (`journalAccessMigrated: false` and (`jobPositionId: null` or `notIn` configured)).
- [ ] Step 3: typecheck; behaviour pinned by Task 1 tests.

### Task 4: QR enforcement

**Files:** Modify `src/lib/journal-roster.ts` (add `QR_ROSTER_WHERE = { ...ORG_ROSTER_WHERE, qrAccess: true }`, `QR_SIGNER_WHERE = { ...ORG_SIGNER_WHERE, qrAccess: true }`), `src/lib/journal-fill.ts` (`listFillEmployees` option `qrOnly?: boolean`), `src/lib/qr-fill-actor.ts` (param `requireQrAccess?: boolean`, export pure `qrAccessRefusal(employee: { qrAccess: boolean }, requireQrAccess: boolean): QrFillActorResult | null`), test `src/lib/qr-fill-actor.test.ts` (pure function only); call sites: `src/app/journal-fill/[orgId]/[code]/route.ts` (list `qrOnly`, submit `requireQrAccess`, auth-mode self user with QR off → message), `src/lib/journal-fill-submit.ts`, `src/lib/qr-object-pass.ts` (`resolveObjectActor` + `livePinFingerprint` require QR), `src/app/api/qr-fill/pass/route.ts`, `src/app/api/qr-fill/pin-request/route.ts`, `src/app/api/kiosk/unlock/route.ts`, `src/app/api/kiosk/roster/route.ts`, `src/app/equipment-fill/[equipmentId]/page.tsx`, `src/app/room-fill/[roomId]/page.tsx`, `src/app/api/equipment-fill/[equipmentId]/route.ts` + `fryer/route.ts`, `src/app/api/room-fill/[roomId]/route.ts`, `src/lib/uv-lamp-runs.ts` (`listLampOperators`), `src/lib/offline/pack.server.ts`.
Untouched on purpose: `health-qr-flow.ts` subjects, `cron/health-qr-missing`, `q/login`, `kiosk/inspection`, `kiosk/unlink`, PPK `acknowledgements/pin`, `offline/envelope.server.ts`, `offline/voucher.server.ts`, `kiosk/pins-bulk`.

- [ ] Step 1: test `qrAccessRefusal` (off + required → 403 with the code; off + not required → null; on → null).
- [ ] Step 2: FAIL → implement → PASS; typecheck.

### Task 5: UI building blocks + data to the pages

**Files:**
- Create: `src/components/staff/qr-access-switch.tsx` (`QrAccessSwitch({ checked, onChange, disabled?, testId? })`, the `Switch` row look of the access window, label + state hint), `src/components/staff/position-journals-summary.tsx` (`PositionJournalsSummary({ position: { id; name; categoryKey; journalCodes? } | null; journalNames: Record<string, string>; canEdit: boolean; isNew?: boolean })`), `src/components/staff/position-journals-field.tsx` (`PositionJournalsField({ options: JournalOption[]; value: string[]; onChange; unset?: boolean })` wrapping `JournalMultiSelect`).
- Modify: `src/components/staff/staff-types.ts` (`StaffPosition.journalCodes?: string[]`, `StaffEmployee.qrAccess?: boolean`, `StaffPageProps.journalCatalog?: JournalOption[]`), `src/app/(dashboard)/settings/users/page.tsx` (load codes via `loadPositionJournalCodes`, enabled catalog, `qrAccess`), `src/app/(dashboard)/settings/positions/page.tsx` (codes, catalog, `searchParams.edit`, namespaces + `journals`).

### Task 6: Windows

**Files:** Modify `src/components/staff/staff-dialogs.tsx` (add flow step 2: summary + QR switch + `qrAccess` in body, created positions keep `journalCodes`; edit employee: summary follows the select, new-position note, QR switch → `patch.qrAccess`; `StaffEditPositionDialog`: `PositionJournalsField`, sends `journalCodes` when changed, refuses empty), `src/components/staff/staff-access-dialog.tsx` (drop journal block + ACL PUT; QR switch; summary), `src/components/staff/positions-page-client.tsx` (picker in `PositionDialog`, defaults on create, category → commission clears, `initialEditId`, row journal count), `src/components/staff/staff-page-client.tsx` (pass catalog / canEdit / `qrAccess` patch type; «QR выключен» mark in rows), `src/components/staff/access-page-client.tsx` (texts only).

### Task 7: Texts

**Files:** `src/i18n/messages/{ru,en,uz}.json`, regenerate `src/i18n/message-contract.d.ts`.
Keys: `staffManagement.qrAccess.{label,hintOn,hintOff,offMark}`, `staffManagement.positionJournals.{title,more,unset,unsetField,fieldHint,required,configure,management,newPosition,commission}`, `staffPages.positions.row.journals`, `equipmentFill.errors.qrAccessOff`; reworded `staffManagement.dialogs.addFlow.accessInstructions`, `staffPages.access.journals.description`.

### Task 8: Verify and deliver

- [ ] `npm run typecheck`, `npm run test:gate` (full suite — schema change), new tests listed in AC11.
- [ ] Local Postgres + `next dev`: screenshots (light/dark) of the four windows; API checks of propagation and QR refusal → `raw/`.
- [ ] `evidence.md`, `evidence.json`; fresh verification; `problems.md` if anything fails.
- [ ] Merge `origin/master`, push, PR with deploy note, subscribe, squash-merge when green.
