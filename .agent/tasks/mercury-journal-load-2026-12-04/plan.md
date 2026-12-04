# Mercury loader in the acceptance journals — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Load VSDs (vet documents) from Mercury straight into either acceptance journal as rows. VSDs are grouped into waybills, the physical check defaults to OK, and quenching is offered to management only.

**Architecture:** A pure module (`journal-load.ts`) groups VSDs, maps a VSD plus a check to a row for the target journal, and maps a row back to a quench check. A server module (`journal-load.server.ts`) lists loadable VSDs, writes rows under the document row lock, claims each VSD conditionally, and creates a batch and the quench command in the same transaction. Three thin routes and one dialog component sit on top. `process-incoming` (the /mercury flow) reuses the same locked writer.

**Tech Stack:** Next.js 16 route handlers, Prisma 7 (`$transaction`, `updateMany` claim), Zod 4, next-intl, shadcn Dialog, node:test via tsx.

**Spec:** `.agent/tasks/mercury-journal-load-2026-12-04/spec.md`

## Global Constraints

- Journals: `incoming_raw_materials_control` (raw) and `incoming_control` (product); `isAcceptanceDocumentTemplate(code)`.
- Loadable statuses: `new`, `acknowledged`, `process_failed`. A VSD is loadable if it has no row, or if its row was in THIS document and is gone.
- Writers load (`canWriteJournal`, not control group, document `active`). Quench happens only if all three hold: `withdraw` was sent, the actor is management (`hasFullWorkspaceAccess` and not control group), and `autoProcessMode !== "off"`.
- Every query is scoped by `getActiveOrgId(session)` + `buildingWhere(doc.buildingId)`; `orgLockedResponse`; plan feature `mercury` (`checkPlanFeature`).
- Error responses: `{ error, code }` with `code` in `not_found | already_loaded | reason_required | document_closed | not_acceptance_journal | not_connected | row_missing | withdraw_off`.
- UI text goes in `ru`/`en`/`uz`, then `npm run i18n:types`. Do not put "/settings/" or "cron" in texts (`plain-language.test.ts`).
- UI style: one accent `#5566f6`, soft fills `bg-[var(--app-veil)]` instead of box borders, no gradients or glows.
- Fast checks only: `npm run typecheck`, `npm run test:changed`, eslint on changed files.

## Review Focus

1. The same VSD is loaded twice (double click, two tabs, two people). Expected: one row, and the second request gets `already_loaded`. Covered by the DB smoke in Task 7.
2. A VSD with no TTN, no delivery date or no volume. Expected: it groups under «без номера», the row is still written, and the batch quantity is 0. Covered by pure tests in Task 1.
3. A journal row is deleted after loading. Expected: the VSD is loadable again in that document, and «Погасить» on /mercury resets it to `new` and answers 409. Covered by a pure test in Task 1 and the DB smoke in Task 7.
4. An organisation with points: a point A document must not list or load point B VSDs. Covered by the DB smoke in Task 7.
5. Production without `MERCURY_API_KEY`. Expected: «Обновить» ends with `lastSyncError` shown, not a silent empty list. Covered by the DB smoke in Task 7, run with `MERCURY_MODE=live`.

---

### Task 1: Pure loader logic

**Files:**
- Create: `src/lib/mercury/journal-load.ts`
- Modify: `src/lib/mercury/vsd-to-acceptance-row.ts` (loosen `buildBatchInfo`/`buildAccompanyingDocs` params to `Pick<VetDocument, …>`)
- Test: `src/lib/mercury/journal-load.test.ts`

**Interfaces — Produces:**
- `LOADABLE_VSD_STATUSES = ["new","acknowledged","process_failed"] as const`
- `type LoaderVsd = { id; uuid; number; productName; volume; unit; batchNumber; productionDate; expiryDate; deliveryDate; issueDate; consignorName; consignorInn; manufacturerName; accompanyingDocs; transportInfo; processingDueAt; localStatus }`. Dates are `YYYY-MM-DD`; `processingDueAt` is an ISO string.
- `type VetDocumentRecord`: the Prisma `MercuryVetDocument` scalar subset used by both mappers.
- `loaderVsdFromRecord(r: VetDocumentRecord): LoaderVsd`
- `vetDocumentFromRecord(r: VetDocumentRecord, enterpriseGuid: string | null): VetDocument`, moved here from `process-incoming.ts`.
- `isLoadableIntoDocument(vsd: {localStatus; journalDocumentId; journalRowId}, doc: {id: string; rowIds: ReadonlySet<string>}): boolean`
- `waybillNumber(docs: string | null | undefined): string | null`
- `type Waybill = { key; consignorName; waybillNumber; deliveryDate; overdue: boolean; items: LoaderVsd[] }`
- `groupIntoWaybills(vsds: readonly LoaderVsd[], now: Date): Waybill[]`. The key is `(consignorInn || consignorName) | waybillNumber | deliveryDate`. Sort waybills by deliveryDate desc, then by consignor; keep items in input order.
- `type LoadItemCheck = { decision: "accept"|"reject"; transportOk; documentsOk; packagingOk; organolepticOk: boolean; deliveryDate?; deliveryHour?; deliveryMinute?; productTemperature?; reason?: string }`
- `journalRowFromVsd({ templateCode, vsd: VetDocument, check: LoadItemCheck, responsibleTitle, responsibleUserId, responsibleName? }): AcceptanceRow`
- `type VsdFormFill = { vetDocumentId; number; deliveryDate; productName; manufacturer; supplier; manufacturerSupplier; accompanyingDocs; batchInfo; expiryDate }` + `vsdFormFill(vsd: LoaderVsd): VsdFormFill`
- `attachVsdToRow(clientRow: unknown, vsd: VetDocument): AcceptanceRow`. Normalises through `createAcceptanceRow`. It gives the row a fresh id, drops `batchId/batchCode/supplyDocument*`, and sets `mercuryVsdUuid/Number` from the VSD.
- `type ConsignmentCheck = { decision: "ACCEPT"|"REJECT"; transportConditionOk; packagingOk; documentsOk: boolean; productTemperature: string|null; discrepancyReason: string|null }` + `rowToConsignmentCheck(row: AcceptanceRow): ConsignmentCheck`

- [ ] **Step 1: Write failing tests** (`journal-load.test.ts`)
  - `waybillNumber("ТТН №260908-1") === "260908-1"`, `waybillNumber("1 260908-1 2026-09-08; 6 77 2026-09-08") === "260908-1"`, `waybillNumber("ТН № 55") === "55"`, `waybillNumber(null) === null`.
  - groupIntoWaybills: same INN+TTN+date → 1 waybill with 2 items; other TTN → separate; newest date first; `overdue` true when an item's `processingDueAt < now`; a VSD with no docs and no date → `waybillNumber: null`.
  - isLoadableIntoDocument: `new`/no row → true; `acknowledged` with its row in this doc → false; `acknowledged` linked to this doc with the row gone → true; linked to another doc → false; `processing`/`processed`/`irrelevant` → false.
  - journalRowFromVsd raw: `transportCondition` follows `transportOk`; packaging/organoleptic follow the check; `expiryDate` comes from the VSD; `note` contains `ВСД № 2600000001`, the batch info and the reason; `acceptanceDecision` is explicit; `mercuryVsdUuid` is set; `deliveryDate` uses `check.deliveryDate`, else the VSD's.
  - journalRowFromVsd product: `documentCompliance === "Не соответствует"` when `documentsOk` is false; `correctiveActions === note === reason`; `productTemperature` is passed through.
  - rowToConsignmentCheck: accept → `ACCEPT`, no reason. A reject row → `REJECT` with the reason taken from correctiveActions (falling back to note). A raw row with organoleptic unsatisfactory and no explicit decision → `REJECT`.
  - vsdFormFill / attachVsdToRow: the VSD fields are filled; attach keeps the client's edited product name and drops a client `batchId`.
- [ ] **Step 2:** `node --import tsx --test src/lib/mercury/journal-load.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement `journal-load.ts`. It builds on `vsdToAcceptanceRow` + `applyPhysicalCheck`. For a raw journal row, `note = [accompanyingDocs, batchInfo, reason].filter(Boolean).join("; ")`.
- [ ] **Step 4:** Rerun the same test plus `vsd-to-acceptance-row.test.ts` → PASS.

### Task 2: Outbox filters and read errors

**Files:** Modify `src/lib/mercury/sync.ts`.

**Interfaces — Produces:** `runMercuryOutbox(options?: { limit?; now?; integrationId?: string; readsOnly?: boolean })`. For non-command rows, a client-creation failure, a `failed` decision, or a `retry` after `outcome.kind === "error"` writes `MercuryIntegration.lastSyncError = reason`. A successful page clears it, as it already does.

- [ ] **Step 1:** Add the filters to the `findMany` `where`; add the `lastSyncError` writes, each in its own `try/catch`.
- [ ] **Step 2:** `npm run typecheck` → clean; `node --import tsx --test src/lib/mercury/*.test.ts` → PASS.

### Task 3: Server service + access guard

**Files:**
- Create: `src/lib/mercury/journal-load.server.ts`, `src/lib/mercury/journal-load-access.server.ts`
- Modify: `src/lib/mercury/process-incoming.ts` (delegate the write)

**Interfaces — Produces:**
- `class JournalLoadError extends Error { code: JournalLoadErrorCode }` + `journalLoadErrorStatus(code): 400|404|409`
- `listLoadableVetDocuments({ organizationId, document: { id, buildingId, config } }): Promise<LoaderVsd[]>`. Candidates are rows in the loadable statuses where `journalRowId` is null OR `journalDocumentId` is this document. They are filtered with `isLoadableIntoDocument`, ordered by `deliveryDate desc`, and capped at 200.
- `type LoadItem = { vetDocumentId: string; check?: LoadItemCheck; row?: unknown; command?: { decision: ConsignmentDecision; actualVolume: number|null; discrepancyReason: string|null } }`
- `loadVetDocumentsIntoJournal({ organizationId, documentId, actor: {id, name}, items, withdraw }): Promise<{ loaded: Array<{ vetDocumentId; rowId; batchId; batchKey }>; queued: number }>`. Everything runs inside `withDocumentConfigLock`:
  - check that the document belongs to the org, is `active` and is an acceptance journal;
  - re-read each VSD in the tx, check its point (`doc.buildingId` null, or the VSD's own point null or equal);
  - check `isLoadableIntoDocument`, else `already_loaded`;
  - build the row: `check` → `journalRowFromVsd`, `row` → `attachVsdToRow`;
  - reject with no `reason`/`command.discrepancyReason` → `reason_required`;
  - claim with `tx.mercuryVetDocument.updateMany({ where: { id, organizationId, localStatus: { in: LOADABLE }, journalRowId: <value read> } })`; a count of 0 → `already_loaded`;
  - create the batch with `generateBatchKey`, pre-checking for a code collision (up to 5 tries); status is `received` or `rejected`, quantity is `volume ?? 0`, unit is `unit ?? "kg"`;
  - set `row.batchId/batchCode`;
  - update the VSD: link fields, `buildingId ?? doc.buildingId`, `processedById`, `processDecision`, `processError: null`, `localStatus: withdraw ? "processing" : "acknowledged"`;
  - when withdrawing, create the `processIncomingConsignment` command via `tx.mercuryOutbox.create` (payload as in today's `process-incoming`, check from `command ?? rowToConsignmentCheck(row)`);
  - append the rows and extend `products`/`manufacturers`/`suppliers`;
  - after the tx, `logAudit` `mercury.journal_load` (`.catch`).
- `refreshMercuryForPoint({ organizationId, buildingId, deadlineMs = 12000, passDelayMs = 1500 }): Promise<{ done; lastSyncAt: string|null; lastSyncError: string|null }>`:
  - take the integration's enabled enterprises with `buildingWhere(buildingId)`;
  - call `enqueueEnterpriseSync` for each one that has no `pending|submitted` non-command row for its `enterpriseId`;
  - loop `runMercuryOutbox({ integrationId, readsOnly: true })` until no `pending|submitted` read is left, or the deadline passes.
- `withdrawJournalVetDocument({ organizationId, vetDocumentId, actor }): Promise<{ queued: true }>`:
  - the VSD must be `acknowledged|process_failed` with a row, else `not_found`;
  - if the row is missing from the config, reset the VSD conditionally to `new` with no links and throw `row_missing`;
  - otherwise run `rowToConsignmentCheck` (a REJECT with no reason → `reason_required`), claim `updateMany` to `processing`, and create the command, all in one tx.
- `journalMercuryAccess(session, documentId, source)`: `{ ok: true, access: { organizationId, document: {id, buildingId, status, templateCode, config}, isManagement, integration: {id, enabled, autoProcessMode, lastSyncAt, lastSyncError} | null } } | { ok: false, response }`. It checks the session, `orgLockedResponse`, org and point (404), the acceptance template (404), control group (403), `canWriteJournal` (403) and the plan feature (`limitResponse`).
- `processIncomingVetDocument`: same signature and return value. After `ensureActiveDocument` it calls `loadVetDocumentsIntoJournal` with a `check` built from `PhysicalCheckInput` (decision ACCEPT → accept, otherwise reject; reason = `correctiveActions || discrepancyReason`) and `command` = `{ decision, actualVolume, discrepancyReason }`.

- [ ] **Step 1:** Implement both files and the `process-incoming` delegation; `npm run typecheck` → clean.
- [ ] **Step 2:** `node --import tsx --test src/lib/mercury/*.test.ts` → PASS.

### Task 4: Routes

**Files:**
- Create: `src/app/api/journal-documents/[id]/mercury/route.ts`, `src/app/api/mercury/refresh/route.ts`, `src/app/api/mercury/documents/[id]/withdraw/route.ts`
- Modify: `src/app/api/mercury/documents/[id]/process/route.ts` (a `JournalLoadError` returns its own status and `code`)

**Interfaces — Produces:**
- `GET …/mercury` → `{ connected: boolean; canWithdraw: boolean; isManagement: boolean; lastSyncAt: string|null; lastSyncError: string|null; waybills: Waybill[] }`
- `POST …/mercury` body (Zod 4): `{ items: [{ vetDocumentId, check?: {decision, transportOk, documentsOk, packagingOk, organolepticOk, deliveryDate?, deliveryHour?, deliveryMinute?, productTemperature?, reason?}, row?: object }] (1..50, exactly one of check/row), withdraw?: boolean }`. It answers `{ ok: true, loaded, queued, withdrawn }`, or `409 document_closed` / `409 not_connected` / a `JournalLoadError`.
- `POST /api/mercury/refresh` body `{ documentId }` → `{ done, lastSyncAt, lastSyncError }`. Same access as the GET; returns 409 `not_connected` when the integration is off.
- `POST /api/mercury/documents/[id]/withdraw`: management only (403); plan feature; point check (as in the process route); `autoProcessMode === "off"` → 409 `withdraw_off`; otherwise → `{ ok: true }`.

- [ ] **Step 1:** Implement the three routes and the process-route mapping; `npm run typecheck` → clean.

### Task 5: Journal sources + page wiring

**Files:** Modify `src/lib/acceptance-sources.ts`, `src/lib/acceptance-sources.server.ts`, `src/lib/acceptance-sources.test.ts`, `src/app/(dashboard)/journals/[code]/documents/[docId]/page.tsx`.

**Interfaces — Produces:**
- `type AcceptanceMercury = { connected: boolean; pending: number; overdue: number; canWithdraw: boolean }`
- `type AcceptanceSources = { mercury: AcceptanceMercury | null; iiko: { connected: boolean } | null }`
- `loadAcceptanceSources({ organizationId, buildingId, templateCode, canWrite, canManage, now? }, deps)`. The rules:
  - Mercury needs `canWrite` and the plan feature. When the integration is enabled it returns `{connected:true, pending, overdue, canWithdraw: canManage && mode !== "off"}`, where pending/overdue count loadable rows with `journalRowId: null`.
  - When the integration is off, management gets `{connected:false, …0, canWithdraw:false}` and others get `null`.
  - iiko: only for `incoming_control` and `canManage`.
  - Neither applies → `null`.
- `showMercuryStrip(s)` = `connected && pending > 0`.
- `mercuryIntegration` dep now also selects `autoProcessMode`.
- page.tsx: for any `isAcceptanceDocumentTemplate` code it computes `canWrite = !controlGroup && canWriteJournal(aclActorFromSession(session), code)` and `canManage = hasFullWorkspaceAccess(user) && canWrite`.

- [ ] **Step 1: Update the tests first.**
  - A writer with an enabled integration gets `mercury.connected` and `canWithdraw:false`.
  - Management with mode `off` → `canWithdraw:false`.
  - Management when not connected → `connected:false`; staff when not connected → `mercury:null`.
  - `canWrite:false` → `null`.
  - The raw journal → `iiko:null`; `incoming_control` with management → `iiko.connected`.
  - The pending filter includes `journalRowId: null`.
- [ ] **Step 2:** Run → FAIL; implement; run → PASS (`node --import tsx --test src/lib/acceptance-sources.test.ts`).

### Task 6: UI — loader dialog, journal and /mercury

**Files:**
- Create: `src/components/journals/mercury-load-dialog.tsx`
- Modify: `src/components/journals/acceptance-document-client.tsx`, `src/app/(dashboard)/mercury/page.tsx`, `src/app/(dashboard)/mercury/incoming-vsd-client.tsx`, `src/i18n/messages/{ru,en,uz}.json`, `src/i18n/message-contract.d.ts` (generated)

**Interfaces — Consumes:** Task 4 routes, `Waybill`, `LoaderVsd`, `VsdFormFill`, `vsdFormFill`. **Produces:** `MercuryLoadDialog({ open, onOpenChange, documentId, mode: "load"|"pick", connected, canWithdraw, onLoaded?(r: {count; withdrawn}), onPick?(fill: VsdFormFill) })`.

- [ ] **Step 1: Dialog.**
  - Choose step: the waybill groups (soft fill, no outline). There is a group checkbox («Вся накладная») and one checkbox per item; pick mode allows a single choice.
  - «Обновить» posts to `/api/mercury/refresh` and then refetches. When the answer is not `done`, show a note and refetch once more after 5 s.
  - Show the last sync time and the sync error. When not connected, management sees «Подключить» (`/settings/integrations/mercury`).
  - Check step, per waybill: the date (default VSD date or today), the time (default now), transport and documents switches. Per item: temperature, packaging and organoleptic switches, accept/reject, and a reason (required on reject).
  - The «Погасить ВСД в Меркурии» checkbox (default on) appears only with `canWithdraw`. Staff see a hint that management quenches.
  - Submit → POST; error `code` → translated text; `already_loaded` → refetch.
- [ ] **Step 2: Journal client.**
  - The «Из Меркурия» menu item appears in both journals whenever `sources.mercury` is set; it opens the dialog.
  - The strip button opens the dialog.
  - The iiko item follows `sources.iiko`.
  - After a load: toast plus `router.refresh()`.
  - Both row dialogs (new row only, `sources.mercury.connected`) get «Заполнить из Меркурия»: a nested pick dialog fills the fields and shows a chip «Из ВСД № N» with «Отвязать». For management with `canWithdraw` there is also a quench checkbox.
  - Saving with an attached VSD → `POST …/mercury` with `items:[{vetDocumentId, row}]`; otherwise the old `persist`.
- [ ] **Step 3: /mercury.**
  - `page.tsx` also selects `journalRowId`, resolves the template code per `journalDocumentId` (one `findMany`), and passes `journalHref` and `withdrawEnabled` (mode ≠ off).
  - The client shows «Погасить в Меркурии» for VSDs with a row in `acknowledged|process_failed` (POST withdraw → toast → refresh). «Оформить приёмку» is shown only when there is no row. The link goes to `journalHref`.
- [ ] **Step 4: Texts.**
  - `journalAcceptance.mercury.*` (menu «Из Меркурия», button «Загрузить», hint) and `journalAcceptance.mercuryLoad.*`, `mercuryUi.incomingVsdClient.withdraw*`, in ru/en/uz.
  - Run `npm run i18n:types`.
  - Then `node --import tsx --test src/i18n/*.test.ts src/app/borderless.test.ts src/app/one-accent.test.ts src/app/neutral-palette.test.ts` → PASS. If borderless reports a stale file, run `npm run borderless` (a new neutral border colour).
- [ ] **Step 5:** `npm run typecheck` → clean; `npx eslint <changed files>` → clean.

### Task 7: Verify, evidence, docs, deliver

**Files:** `docs/MERCURY.md`, `.agent/tasks/mercury-journal-load-2026-12-04/{evidence.md,evidence.json,raw/*}`, a DB smoke script `.agent/tasks/mercury-journal-load-2026-12-04/raw/db-smoke.ts`.

- [ ] **Step 1: Local stack.** `SMOKE_ONLY=db npm run smoke:local` (or the steps in `scripts/smoke/run-local.sh`) brings up PG, the schema and seeds. Seed an integration, an enterprise, and VSDs with two items on one TTN, at two points.
- [ ] **Step 2: DB smoke.** It calls the service directly:
  - parallel double load → one row and `already_loaded`;
  - another point's VSD → `not_found`;
  - deleted row → loadable again;
  - withdraw with the row missing → `new`;
  - `refreshMercuryForPoint` under mock → VSDs appear; under `MERCURY_MODE=live` with no key → `lastSyncError` is set.
  Save the output to `raw/db-smoke.txt`.
- [ ] **Step 3: Browser check.** Run next dev with playwright (Chromium at `/opt/pw-browsers/chromium`):
  - the raw and product journals: open «Из Меркурия», select a waybill, check, «Внести», and the rows appear in the table;
  - the row dialog's «Заполнить из Меркурия»;
  - /mercury «Погасить»;
  - screenshots in light and dark themes go to `raw/`.
- [ ] **Step 4: Docs.** Describe the journal loader, «Обновить» and «Погасить в Меркурии» in `docs/MERCURY.md`.
- [ ] **Step 5: Checks and evidence.** Run `npm run typecheck`, `npm run test:changed`, then write evidence.md/json with a PASS/FAIL line per AC; then do a fresh verification pass.
- [ ] **Step 6: Deliver.**
  - Commit and push the branch, then open the PR (note what the deploy changes: no schema change).
  - Merge `origin/master` into the branch, rerun the checks, and squash-merge once it is green.
