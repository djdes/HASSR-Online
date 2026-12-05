# Problems: ppk-custom-items-2026-12-04

Verifier pass on `c88e8d3a7` (code `6abd36ab7`, base `e11b57fc6`), 2026-12-05.
Overall: **FAIL**. AC1 fails. AC2–AC10 pass. AC11 (delivery) is pending.

Paths starting `verifier/` are under `/tmp/claude-0/s/222020490294/scratchpad/verifier/`.

---

## P1. AC1 FAIL: a 51st custom item is accepted (200) through the merge path, and a stored custom item silently drops out with its text and files

- **Criterion.** AC1: «В режиме правки «Добавить пункт» в любом разделе добавляет пункт в конец раздела с номером
  по положению. Пустое название и длиннее 300 знаков не сохраняются (клиент; API → 400); 51-й свой пункт — 400.»
  - Also contradicts spec decision 1 («Не больше 50 своих пунктов на область»).
  - Also contradicts decision 6: a custom item leaves the program only through «Удалить из программы» (data kept) or «Удалить навсегда».
  - Also contradicts the route's own contract (`src/app/api/production-control/structure/route.ts:73-75`: «Свой пункт, которого нет в новой структуре, остаётся»).
  - This is also a **data-loss** defect.
- **Status.** FAIL.
- **Why not proven.**
  - The limit of 50 is checked only on the request payload (`superRefine`, `src/lib/ppk/structure-layout.ts:437`).
  - PUT then adds back the stored custom items that are missing from the payload (`keepCustomItems`, `src/lib/ppk/structure-layout.ts:376-379`, called at `src/app/api/production-control/structure/route.ts:85`).
  - The merged list goes through `normalizePpkLayout`, which silently keeps the first 50 custom items and drops the rest (`src/lib/ppk/structure-layout.ts:167`).
  - So a payload with ≤ 50 custom items, whose union with the stored ones is over 50, is written with 200. The overflow is cut from the stored items, which come last in the merge.
- **Minimal reproduction** (local stand; probe `verifier/probes/limit-merge-probe.cjs`, log `verifier/limit-merge.log`):
  1. Tab 1 loads `GET /api/production-control/structure` (standard structure).
  2. Tab 2 sends `PUT /structure` with 50 custom items (200), then `PUT /structure/items/c-r00000000049 {text}` (200), then uploads a file to `item:c-r00000000049` (201).
  3. As a contrast, a `PUT` with all 50 stored items plus 1 new one returns 400 «Своих пунктов — не больше 50». This is correct.
  4. Tab 1, now stale, sends `PUT /structure` with its standard structure plus 1 new custom item `c-stale0000001`.
- **Expected vs actual.**
  - Expected: 400 «Своих пунктов — не больше 50», with nothing written.
  - Actual: **200**. The structure has 50 custom items. `c-stale0000001` is in, and `c-r00000000049` is gone without «Удалить навсегда».
  - Its text («Важный текст пункта») and its file stay in the DB but can no longer be reached: `PUT /structure/items/c-r00000000049` returns 404, «Удалить навсегда» returns 404, and the file list for `item:c-r00000000049` returns 400. The orphaned file keeps using the organization's storage.
  - Two editors adding items at the same time hit the same path. For example, 30 items in one tab and 25 in a stale tab means 5 items silently dropped.
- **Affected files.**
  - `src/app/api/production-control/structure/route.ts:85`
  - `src/lib/ppk/structure-layout.ts:376-379` (with `:167` and `:437`)
  - test: `src/app/api/production-control/structure/route.test.ts`
- **Smallest safe fix.** In `PUT`, reject the union before writing, instead of letting normalization cut it:

  ```ts
  const next = normalizePpkLayout(parsed.data);
  const stored = await storedLayout(auth.scope);
  const customIds = new Set([...customLayoutItems(next), ...customLayoutItems(stored)].map((item) => item.id));
  if (customIds.size > PPK_CUSTOM_ITEM_MAX) {
    return NextResponse.json({ error: `Своих пунктов — не больше ${PPK_CUSTOM_ITEM_MAX}` }, { status: 400 });
  }
  const layout = keepCustomItems(next, stored);
  ```

  - Alternatively, export the existing `customLimitMessage` from `structure-layout.ts` and reuse it.
  - Add a route test: stored layout with 50 custom items, payload = standard layout plus 1 new custom item. Expect 400 with the limit message, no write or delete of the layout record, and stored items unchanged.
  - Optionally assert the same for two partial sets whose union is over 50.
- **Hint.** The payload passes the schema because on its own it has ≤ 50 custom items. The overflow appears only after `keepCustomItems` adds the stored ones back, and `normalizePpkLayout` then truncates silently. Count the union and return 400 before any write.

---

## P2. Not a product bug: the committed live harness races the dialog close and fails on rerun

- **Criterion.** AC10, reproducibility of the evidence only. AC10 itself is PASS: the patched copy below passes 111/111 with screenshots.
- **Status.** Harness defect. It does not change the verdict.
- **Why not proven with the committed script.**
  - `.agent/tasks/ppk-custom-items-2026-12-04/raw/stand/live-check.cjs:484-485` presses Escape and calls `page.goto()` straight away.
  - `ItemDialog` closes with `window.setTimeout(() => router.back(), CLOSE_ANIMATION_MS)` (`src/components/production-control/structure/item-dialog.tsx:15`, `:47`; 160 ms).
  - The late `router.back()` aborts the new navigation.
- **Minimal reproduction.** Run the committed script against the stand with a separate out-dir.
  - Both runs stopped after 56 PASS with `page.goto: net::ERR_ABORTED` navigating to `/production-control/item/c-…` (exit 1).
  - Logs: `verifier/live-check.log`, `verifier/live-check2.log`.
- **Expected vs actual.** Expected `ALL PASS (111 checks)` on rerun. Actual: a crash at line 485.
- **Affected files.** `.agent/tasks/ppk-custom-items-2026-12-04/raw/stand/live-check.cjs:484-485`.
- **Smallest safe fix.** After `await page.keyboard.press("Escape");`, add
  `await page.waitForURL((url) => url.pathname === "/production-control", { timeout: 15_000 });` and a short settle before `page.goto(...)`.
  With exactly this change the script passed 111/111 (`verifier/live-check3.log`, `verifier/probes/live-check-patched.cjs`).
- **Hint.** Wait for the dialog's own delayed `router.back()` to land before navigating anywhere else.

---

## Notes (not blocking, no fix required for this task)

- **Unknown-id item page.** Renders «Такой страницы нет» via `notFound()` with HTTP 200, because `(dashboard)/loading.tsx` streams the response. An unknown standard id (`zzz`) behaves the same way, and this predates the task. The API returns real 404s. The modal for an unknown id renders nothing, the same as for standard ids.
- **Deleted items come back.** A stale-tab `PUT /structure` brings back a custom item that was deleted forever in another tab. It comes back empty (no text, no files), because PUT accepts any well-formed custom id (`structure/route.ts:85`).
- **Last-write-wins windows.** «Удалить навсегда» reads the layout outside its transaction (`structure/items/[id]/route.ts:99-106`), and `PUT /structure` is read-modify-write (`structure/route.ts:85-88`). A concurrent edit can be overwritten. This is the same pattern as before the task.
- **Dates in the item window.** «Сохранено <дата>» uses the organization's timezone, while file dates in `PpkFolder` use the browser's. Near midnight the same window shows 5 and 4 декабря (`verify-live3/screens/11-custom-item-modal-desktop-dark.png`). Cosmetic; `PpkFolder` predates the task.
- **Before delivery (AC11).** `origin/master` moved to `aad243423` (#429), which also changes `src/i18n/messages/{ru,en,uz}.json`, `src/i18n/message-contract.d.ts` and `prisma/schema.prisma`. `git merge-tree --write-tree HEAD origin/master` is clean. After merging, run `npm run i18n:types`, `npm run typecheck` and `npm run test:gate`.
