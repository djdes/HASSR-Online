# Problems: ppk-structure-edit-2026-12-04

This is a fresh verifier pass on HEAD `448af7148`, branch `claude/great-franklin-wu3cfg`. HEAD is the feature commit `93722f631` merged with origin/master `9f5e2940a`.

**Overall: FAIL.** AC3 and AC9 are FAIL. AC8 is UNKNOWN. AC10 is UNKNOWN because delivery is still pending. AC1, AC2, AC4, AC5, AC6 and AC7 are PASS.

The problems are listed worst first. All verifier scripts and logs named below are in `/tmp/claude-0/s/222020490294/scratchpad/verifier/`.

---

## 1. AC3: FAIL (product defect: some drag-moves between sections are never saved)

**Criterion (spec AC3):** «Порядок и перенос. Перетаскивание (мышь, палец, клавиатура) и меню «Выше / Ниже / Перенести в раздел» меняют порядок и раздел пункта; разделы 1–3 меняются местами; «Приложения» остаются последними; номера пересчитываются (1.1…, «Приложение №k»), пустой раздел не печатается и не нумеруется; адреса окон прежние.»

Spec decision 1 adds two requirements that apply here:
- «перетаскивание меняет порядок внутри раздела и переносит пункт в другой раздел, включая пустой»
- «Каждое действие сохраняется сразу (без отдельной кнопки «Сохранить»); ошибка — уведомление и откат»

**Status:** FAIL

**What is broken.** Some drags move an item into another section and release it where `onDragOver` has already placed it. In that case:
- The editor shows the move.
- No PUT is sent.
- The status line stays «Изменения сохраняются сразу» and no error appears.
- After «Готово» or a reload, the item is back in its old section, so the user's change is silently lost.

This happens in two situations:
- **Always**, for a drop into an empty section. The editor's own hint for an empty section says «Перетащите сюда пункт».
- For a release just below the last row of the previous section.

Everything else in AC3 is proven by unit tests and live runs:
- menu moves (Выше / Ниже / Перенести в раздел)
- section up/down
- «Приложения» stay last
- renumbering
- an empty section is not numbered and not printed
- window URLs are unchanged

Mouse drops onto a row of the target section are saved, and so are keyboard moves.

**Root cause** (`src/components/production-control/structure/structure-editor.tsx`):

1. `handleDragOver` (line 226) applies the cross-section move during the drag with `show(moveLayoutItem(current.current, id, to, …))`. After this, `current.current` already holds the moved layout.
2. `handleDragEnd` (lines 229–248) starts from `let next = current.current;`. It only replaces `next` when a within-section move is still left (`from !== to`). Two cases leave nothing to do:
   - Empty section: `ids = [id]`, so `from = to = 0`.
   - Release at the end of a section: `over` is the section drop area, so `to = ids.length - 1`, which equals `from`.
   In both cases it calls `save(next)` with the very object that is on screen.
3. `useLayoutSaver.save` (line 132) then returns early on `if (!reset && next === current.current) return;`, so no request is sent.

**Minimal reproduction** (local stand, manager account):

Empty section:
1. Remove every «Приложения» item, either in the editor or with one PUT that sets `hidden: true` on all `appendix` items.
2. Open `/production-control`, then click «Изменить структуру».
3. Drag the section-3 item «Необходимые медицинские осмотры, обследования, вакцинации сотрудников» (id `3-4`) by its ⠿ handle onto the empty «Приложения» box, and release.
4. The editor now shows it as «Приложение №1».
5. Check the result:
   - The network log has no `PUT /api/production-control/structure`.
   - `GET /api/production-control/structure` still has `3-4` in `prp`.
   - After «Готово», the overview shows it back in section 3.

End of a section: start from the standard structure. Drag «Приложение №1» (`app-1`) and release it slightly below the last row of section 3 (3.7). The result is the same: no PUT, and the server and overview keep it in `appendix`.

These cases are scripted:
- `dnd-probe.cjs`, cases B and B2
- `dnd-probe-end.cjs`, case D with fraction 1.15

The logs are `dnd-probe.log` and `dnd-probe-end.log`. A screenshot is in `dnd-out/B-after-drop.png`.

**Expected vs actual:**
- **Expected:** PUT 200 on release. The API and the overview after «Готово» show the item in the new section.
- **Actual:** 4 out of 4 lost moves, all with `writes sent on drop: []`.

| Case | Editor shows | Server has | Overview after «Готово» |
|---|---|---|---|
| B: `3-4` → empty appendix | `appendix` | `prp` | `prp` |
| B2: `1-9` → empty `plan` | `plan` | `primary` | not logged |
| D: `app-1` → below 3.7 (fraction 1.15) | `prp` | `appendix` | `appendix` |
| D: `2-1` → below 1.9 (fraction 1.15) | `primary` | `plan` | `plan` |

In the same runs, these control cases were saved with PUT 200:
- drop onto the 2-1 row: 5 of 5
- release on the lower part of the last row (fraction 0.8): 2 of 2
- keyboard across the section border: 2 of 2

**Affected files:**
- `src/components/production-control/structure/structure-editor.tsx`: `useLayoutSaver.save` and `handleDragEnd`.
- The live check that missed this is `.agent/tasks/ppk-structure-edit-2026-12-04/raw/stand/live-check.cjs`. It is a builder-owned raw artifact, and I left it unchanged.

**Smallest safe fix.** Let the drag-end save bypass the identity guard. No-op drags are already filtered by `sameItems(next, origin)`.

```ts
// useLayoutSaver
const save = useCallback(
  (next: PpkLayout, reset = false, force = false) => {
    if (!reset && !force && next === current.current) return;
    show(next);
    pending.current = { layout: next, reset };
    void flush();
  },
  [flush, show],
);

// handleDragEnd
if (sameItems(next, origin)) show(origin);
else save(next, false, true);
```

After the fix:
1. Rebuild. The stand serves a production build, so the fix is only visible after a rebuild.
2. Add two cases to the live check:
   - (a) a drag into an empty section
   - (b) a release just below the last row of the previous section
3. In both cases, assert:
   - PUT 200
   - the item's section from the API
   - the item's section on the overview after «Готово»

Optionally, move the drag-end decision into a pure helper and give it a unit test.

**Corrective hint:** `onDragOver` already writes the cross-section move into `current.current`, so `save(current.current)` at drag end is skipped by the identity check. Compare against the drag origin instead (this is already done with `sameItems`) and force the save. Then re-run the live drag cases for an empty section and for the end of a section.

---

## 2. AC9: FAIL (drag-move broken live; the committed live script cannot run from its path)

**Criterion (spec AC9):** «Вживую. На локальном стенде (Postgres + сборка): режим правки на ПК и телефоне (390 px) в светлой и тёмной теме, переименование, удаление, возврат, перенос перетаскиванием и меню, сброс — со снимками; PDF после правки отражает изменения.»

**Status:** FAIL

**Why it is not proven:**
- **The scripted live check misses the AC3 defect.** It passes on my rerun (66/66: desktop and 390 px, light and dark, rename, remove, restore, menu move, mouse/keyboard/touch drags, reset, PDF, cook 403, no console errors). But on the same stand, drags into an empty section and to the end of the previous section are lost (see AC3). The script's drag cases only cover moves that still change the order at drop time:
  - mouse within a section
  - mouse `app-6` → top of section 3, which ends in a within-section reorder
  - keyboard within the appendix
  - touch within section 1

  So the script passes while «перенос перетаскиванием» is broken for cases the spec names.
- **The committed script cannot be run from its committed path.** Running `node .agent/tasks/ppk-structure-edit-2026-12-04/raw/stand/live-check.cjs …` loads the repo's Playwright 1.65.0 and exits 1 at launch with:
  `browserType.launch: Executable doesn't exist at /opt/pw-browsers/chromium_headless_shell-1254/chrome-headless-shell-linux64/chrome-headless-shell`
  The installed Chromium is build 1243. A byte-identical copy (checked with `cmp`), run from the scratchpad with the global Playwright 1.63.0 via `NODE_PATH`, gives ALL PASS (66). This is a harness issue, not a product defect, but `evidence.md` does not say how to run the script.

**Minimal reproduction:**
1. Run `node /home/user/HASSR-Online/.agent/tasks/ppk-structure-edit-2026-12-04/raw/stand/live-check.cjs /tmp/claude-0/s/222020490294/scratchpad/stand/data.json <out>`. It exits 1 with the launch error above.
2. Run the same file copied outside the repo (`/tmp/claude-0/s/222020490294/scratchpad/verifier/live-check-copy.cjs`) with `NODE_PATH=/opt/node-tools/node_modules`. It exits 0 with 66 PASS.
3. Run `dnd-probe.cjs` and `dnd-probe-end.cjs` against the same stand. Drag-moves B, B2 and D are not saved, as described under AC3.

**Expected vs actual:**
- **Expected:** every drag-move the spec names works live and is captured with screenshots, and the committed script runs as documented.
- **Actual:**
  - 4 of 4 drag-moves were lost live.
  - The committed path exits 1.
  - The evidence gives no runnable invocation.

**Affected files:**
- `src/components/production-control/structure/structure-editor.tsx` (the defect)
- `.agent/tasks/ppk-structure-edit-2026-12-04/raw/stand/live-check.cjs` (coverage and invocation; builder-owned)

**Smallest safe fix:**
1. Apply the AC3 fix and rebuild.
2. Add the two drag cases to the live check, with PUT 200, the API section and the overview section after «Готово», plus at least one screenshot.
3. Rerun the live check against the new build.
4. Record the exact runnable command in the evidence: either from outside the repo with the global Playwright, or after installing the Chromium build that matches the repo's Playwright.

**Corrective hint:** AC9 can pass once the live check covers a drag into an empty section and a release at the end of a section, and passes against a build that contains the fix. Write down the command that actually runs it.

---

## 3. AC8: UNKNOWN (`npm run build` could not complete in this container)

**Criterion (spec AC8):** «Проверки. ru/en/uz, `npm run i18n:check`; `npm run typecheck`; `npm run test:changed` (с новыми тестами: нормализация и разрешение структуры, API, статусы, PDF); `eslint` по изменённым файлам; `npm run build`.»

**Status:** UNKNOWN

**Why it is not proven.** Everything except the build is proven now:

| Check | Result |
|---|---|
| `npm run i18n:check` | 0 |
| `npm run typecheck` | 0 |
| `npm run test:changed` | 0; escalated to the full suite, 8323 pass, 0 fail |
| `eslint` over the 27 changed .ts/.tsx files | 0 |
| new tests | 61/61 pass |

`npm run build` failed three times on memory before it finished. None of the attempts reported a compile error. I built into `NEXT_DIST_DIR=.next-prodcheck` so the stand's `.next` stayed untouched.

Two things point to a working build but do not prove it:
- The stand serves `.next` with BUILD_ID 20:46:18, a production build of the feature sources. It is not a command result of this pass, and it predates the merge of origin/master into HEAD.
- `raw/build-tail.log` shows `BUILD_EXIT=0`.

**Minimal reproduction** (16 GB RAM, no swap; the stand `next start` on :3005 uses about 0.7 GB):

| Attempt | Exit | Output |
|---|---|---|
| 1: `NEXT_DIST_DIR=.next-prodcheck npm run build` | 1 | `Next.js build worker exited with code: null and signal: SIGKILL`; dmesg: memory cgroup OOM, node anon-rss 12.98 GB |
| 2: same, warm webpack cache copied from `.next/cache` | 137 | `Killed` (cgroup OOM, about 12 GB) |
| 3: `NODE_OPTIONS='--use-openssl-ca --max-old-space-size=6144'` + same | 1 | `FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory`, then `Next.js build worker exited with code: null and signal: SIGABRT` |

The logs are `build.log`, `build2.log` and `build3.log`.

**Expected vs actual:**
- **Expected:** exit 0.
- **Actual:** out of memory each time (exits 1, 137, 1).

**Affected files:** none known; the cause is the environment. The build must cover HEAD (after the fix), not only the feature commit.

**Smallest safe fix.** No code change. The AC3 fix needs a rebuild anyway for the live recheck:
1. Stop the stand.
2. Run `npm run build` into the default `.next` with its warm `.next/cache`. This is the setup that produced the `.next` the stand serves now.
3. Keep the log with its exit code as a raw artifact.
4. Restart `next start` for the AC9 rerun.

**Corrective hint:** Build HEAD after the fix with nothing heavy running and the warm `.next/cache`. Record the command, the exit code and the tail of the log.

---

## 4. AC10: UNKNOWN (expected: pending delivery)

**Criterion (spec AC10):** «Выдача. Изменения в `master` через PR (squash), выкладка запущена.»

| Field | Value |
|---|---|
| Status | UNKNOWN |
| Reason | Pending delivery. PR #428 is open and not merged, and nothing is deployed. Delivery comes only after AC1–AC9 are PASS. |
| Reproduction | n/a |
| Expected vs actual | Expected: squash-merged to master and deploy started. Actual: open PR. |
| Affected files | none |
| Fix | After AC1–AC9 are PASS: merge origin/master into the branch, rerun `npm run typecheck` and `npm run test:gate`, push, then squash-merge. |

**Corrective hint:** Do not merge until a fresh verification gives PASS on AC1–AC9.

---

## Non-blocking observations (not AC failures)

- **A semantically standard layout can stay stored as a record.** `isDefaultPpkLayout` (`src/lib/ppk/structure-layout.ts`) compares the raw `items` array order of the normalized layout with the default. One example: move every section-2 item to another section and back through the menu with «Перенести в раздел». Each item goes to the end of the array, so the structure looks exactly standard (`looksStandard: true`) but `isDefaultPpkLayout` returns `false` (array tail `2-8, 2-9, 2-10`). As a result, a record is stored and «Вернуть стандартную структуру» stays enabled. Spec decision 5 says «Структура, равная стандартной, хранится как отсутствие записи». The fix is to compare per-section visible order plus titles and hidden flags instead of the raw array. Checked with `default-edge.check.ts`.
- **The reset success toast fires too early.** `resetAll()` (`structure-editor.tsx` line 320) shows «Структура программы — снова стандартная» before the DELETE answers. If the DELETE fails, the user sees the success toast and then the error toast with a rollback.

---

## Fixes applied by the builder (for the next verification pass)

1. **AC3: drag-moves into an empty section and to the end of a section.** In `structure-editor.tsx`, `useLayoutSaver` now has `commit()`, which shows and queues the save without the "nothing changed" identity guard. `save()` keeps the guard for menu actions and calls `commit()`. `handleDragEnd` calls `commit(next)` whenever the items differ from the drag origin (`sameItems(next, origin)` still filters no-op drags).
2. **AC9: live check.**
   - `raw/stand/live-check.cjs` runs from its repo path. If the Playwright that `require` finds lacks its browser build, it falls back to `/opt/pw-browsers/chromium` (or `$PW_CHROMIUM`).
   - It has four new drag cases, each asserting PUT 200, the editor section, the API section, and the overview section after «Готово»:
     - `3-4` into an empty «Приложения»
     - `1-9` into an empty section 2
     - `app-1` released below 3.7
     - `2-1` released below 1.9
   - The extended check was run against the old build before the fix. It failed exactly these 12 new checks ("запроса нет") and passed the other 71 (`raw/live-check-pre-fix.log`).
3. **AC8: build.** The stand was stopped and `npm run build` ran into the default `.next` with its warm cache (log `raw/build-tail.log`).
4. **Observation: standard layout stored as a record.**
   - `normalizePpkLayout` now groups items by the document's section order and keeps the order within each section. A structure that looks standard is therefore `isDefaultPpkLayout` and is stored as no record.
   - New unit test: «нормализация: порядок массива между разделами не важен…» covers your section-2 out-and-back case.
5. **Observation: early reset toast.** `resetAll()` now waits for the save queue (`whenIdle`) and shows «Структура программы — снова стандартная» only if the server confirmed the standard layout (`isSaved`).

---

## Verification pass 2

This is a fresh verifier pass on HEAD `38bca0ba4`, branch `claude/great-franklin-wu3cfg`. The product code is identical to `a41e21838`. The merge base is still origin/master `9f5e2940a`.

**Overall: PASS for AC1–AC9.** AC10 is pending delivery: PR #428 is open, and it must be squash-merged before the task is done. Details are in `verdict.json`. Verifier scripts and logs are in `/tmp/claude-0/s/222020490294/scratchpad/verifier2/`.

The checks ran on this verifier's own build of HEAD:
1. The stand was stopped.
2. `npm run build` ran into the default `.next`: exit 0, «Compiled successfully in 3.2min».
3. `next start -p 3005` was restarted on that build.

### Earlier problems: status now

**1. AC3 (drag-moves into an empty section or to the end of a section were never saved): RESOLVED.**
- **Code.** `useLayoutSaver.commit()` shows and queues the save without the identity guard. `handleDragEnd` calls `commit(next)` whenever the items differ from the drag origin. A no-op drag still only calls `show(origin)`.
- **Live check.** Its 4 new drag cases pass 16/16 (PUT 200, editor, API, and overview after «Готово»):
  - empty «Приложения»
  - empty section 2
  - release below 3.7
  - release below 1.9
- **Earlier failing probes, rerun unchanged.** All now send a PUT, and the server and overview agree:
  - `dnd-probe.cjs` B (`3-4` into an empty appendix) and B2 (`1-9` into an empty plan)
  - `dnd-probe-end.cjs` D (4/4, fractions 0.8 and 1.15)
- **Control cases still pass.** A 5/5, keyboard C 2/2.
- **New probe cases, all pass:**
  - keyboard drag into an empty section
  - touch drag on the phone (390 px) into an empty section
  - Esc after crossing sections restores the item and sends nothing
  - a failed save (routed 500) rolls a cross-section drag back to the saved structure

**2. AC9 (drag broken live; the committed live script could not run from its path): RESOLVED.**
- `node .agent/tasks/ppk-structure-edit-2026-12-04/raw/stand/live-check.cjs <data.json> <out>` from the repo root exits 0 with ALL PASS (83). It uses the repo's Playwright with the `/opt/pw-browsers/chromium` fallback.
- I reviewed the screenshots for desktop light and dark, phone light and dark, the bottom sheet, and the drop into an empty section.
- The PDF after edits reflects the changes.

**3. AC8 (`npm run build` not proven): RESOLVED.**

| Check | Result |
|---|---|
| `npm run build` on HEAD | exit 0 |
| `npm run typecheck` | 0 |
| `npm run i18n:check` | 0 (108/108) |
| `eslint --max-warnings=0` over the 27 changed `.ts/.tsx` files | 0 |
| PPK unit tests | 62/62 |
| `npm run test:changed` | 0; escalated to the full suite, pass=8324, fail=0 |

After the full suite, the tracked PDFs of `english-version-1375e736` were restored, and the tree is clean.

**4. AC10: still UNKNOWN (expected).** PR #428 is open (head `38bca0ba4`, `merged_at` null), and master is still `9f5e2940a`.

**Observation, a standard-looking layout stored as a record: RESOLVED.**
- `default-edge.check.ts` now prints `isDefaultPpkLayout: true`; it was `false` before.
- A unit test covers the case: «нормализация: порядок массива между разделами не важен…».

**Observation, early reset toast: RESOLVED.** Checked with `reset-fail-probe.cjs`:
- A reset whose DELETE is routed to 500 shows the error toast and no success toast, and keeps the custom structure.
- A real reset shows «Структура программы — снова стандартная» only after the 200.

### Also verified in this pass

These are things the builder's script did not assert directly.

**AC1**
- An own title shows in «Следующий пункт», on the item page (h1 and `<title>`), in the item window, and in the classic view.
- In the PDF, the own title appears in both the contents and the body heading.
- A section renamed in the editor UI to a genuinely new title shows correctly.
- API title limits: 300 characters plus spaces is accepted (200), 301 gives 400, and a blank title restores the standard one.

**AC2**
- Hiding the next item moves «Следующий пункт» on.
- The docs signal stops counting a hidden document that has text.
- The whole PDF drops the hidden items.
- Block records and knowledge documents are unchanged.
- «Вернуть в программу» works in the item **window**, not only on the full page.

**AC3**
- «Ниже» and «Раздел ниже» work.
- «Перенести в раздел» works into an empty section.
- All 32 overview links stay `/production-control/item/<id>` after reordering.
- An empty section gets no number and is not printed.

**AC5, AC6**
- AC5 HTTP probe: 12/12.
- AC6 broken-record probe: 19/19.

### New non-blocking observation (evidence only, not a product defect)

The standard title of section `plan` is already «План ХАССП». This has two consequences:
- The live check's section rename to «План ХАССП» is a no-op: no PUT is sent, so its own-section-title checks pass trivially.
- `structure-pdf.test.ts`'s assertion `toc.includes("2. План ХАССП")` does not prove that own section titles print.

Section renaming was verified independently in this pass. Next time, use a non-standard title in both places.
