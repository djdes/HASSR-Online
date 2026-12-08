# Evidence

Task `stretched-windows-sweep-2026-12-08`. Base: `origin/master` `485bbb590`. Spec: `spec.md` (frozen, Amendments 1–6).

Everything below was produced on the final code: one production build (`raw/build.log`, started 2026-12-08T23:08:01Z, compiled in 3.7 min, exit 0), served by `next start` with a local seeded database, and one complete browser pass over it (`raw/run-prod.sh`, finished 2026-12-08T23:38:19Z). That pass started from a new build, a new server and empty result files, so it is also the fresh verification pass of the proof loop.

## Verdict

| | Criterion | Status |
|---|---|---|
| AC1 | Windows | PASS |
| AC2 | Static pass | PASS |
| AC3 | Browser pass | PASS |
| AC4 | No regressions | PASS |
| AC5 | Checks | PASS |
| AC6 | Delivery | recorded in the PR after the deploy (it cannot be judged before the merge) |

## What the change is

49 changed source files (+94 −66 lines) and 3 new test files; no dictionary, schema or API change (`git diff --stat`; `src/i18n` untouched).

- Shared pieces:
  - `src/components/ui/dialog.tsx` — the single column of a window is `minmax(0, 1fr)` (`grid-cols-1` in the base class of `DialogContent`);
  - `src/components/ui/select.tsx` — a select that sizes itself by its value does not grow past its container (`max-w-full`);
  - `src/app/globals.css` — the two phone rules that force one column use `minmax(0, 1fr)` instead of `1fr`;
  - `src/components/journals/journal-responsive.ts` — `JOURNAL_DIALOG_GRID_CLASS` gets `grid-cols-1`.
- 48 grids in 40 files that had no column on phones get `grid-cols-1` (two of them also `minmax(0, …)` in their arbitrary tracks): cabinet pages and components, ROOT pages, the staff page. Among them the «Основная сфера» row of the organisation form (`organization-info-form.tsx`) and the plan lists of pest control and laboratory (`pest-client.tsx`, `lab-client.tsx`).
- Places that needed something other than a grid column: the item row of the plan form (`plan-form.tsx`), the long button of the HACCP group page, the step header of the pipeline editor, the row of three buttons in the plan cards of pest control and laboratory (it may wrap), the long command on the public page `/reestr-po`.
- Guard tests: `src/components/ui/dialog.test.ts`, `src/components/ui/select-width.test.ts`, `src/app/single-column-grids.test.ts`; `src/components/home/home-compact.test.ts` follows the new class of the home page.

## AC1 — Windows: PASS

- The base class of `DialogContent` contains `grid grid-cols-1`; `dialog.test.ts` guards it and that a window with its own columns keeps them (`raw/unit-tests.txt`: 12 tests, 0 failed).
- Browser, final build: 74 windows opened and measured (`raw/sweep-after-dialogs-shell.jsonl` 7, `raw/sweep-after-dialogs-cab.jsonl` 54, `raw/sweep-after-dialogs-pub.jsonl` 13). With the fix no window overflows under the stress probe and none has content cut by its edge.
- 42 of them are `DialogContent` windows; in each the fix was taken away in the open tab (`grid-cols-1` removed). Windows that overflow under the stress probe without the fix and do not overflow with it:
  - «Добавить оборудование», `/settings/equipment`, 1440 and 390 px (3 lines: the select value, the name and the position of the responsible employee);
  - «Настройки документа», `/journals/cleaning/documents/…` and `/journals/cold_equipment_control/documents/…`, 1440 px (the select value).
- The run on the previous build (`raw/windows-cab-previous-build.jsonl`; that build differs from the final code only by the two files of Amendment 6) opened more windows, because the click robot changes the local data from run to run: 85 windows, 42 with `grid-cols-1` taken away, the overflow came back in 8 (also «Настройки документа» of the hygiene and climate journals, «Добавление новой строки» of the hygiene and climate journals), no overflow with the fix, the same layout in all.
- Limit, stated plainly: the windows of the cabinet were reached by a click robot on 48 routes with at most 16 clicks per page (`raw/dialogs-cab.txt`), not all 286 usages of `DialogContent`. The rest is covered by the primitive itself, its test and the static pass.

## AC2 — Static pass: PASS

`raw/static-compare.txt` (from `raw/static-before.json` and `raw/static-after.json`, both made by `raw/analyze.cjs --selects`):

- before the change: 223 places in 86 files (92 truncated lines, 131 select fields);
- after the change: 29 places in 16 files (12 and 17), none that the before-list does not have; 70 files have no place left.

The 29 places that stay, each reviewed, none changed:

| Place | Why it is not a defect |
|---|---|
| `mini-nav.tsx:91` | tab of the mini app bar; the tab is `.mini-nav-tab` (`flex: 1 1 0; min-width: 0` in `mini-theme.css`), which the static pass cannot see |
| `mini-role-bar.tsx:120` | `.mini-role-action` lies in a `repeat(auto-fit, minmax(140px, 1fr))` track of the same stylesheet |
| `header.tsx:344` | label of the search button, shown only from `lg`, where the button is `lg:w-[220px]` |
| `header.tsx:496` | `DropdownMenuItem asChild`: the link itself is the flex row of a menu with a width |
| `header.tsx:295` | `CurrentPointSwitcher`: its class constant is `min-w-0 max-w-[min(40vw,420px)]` |
| `mobile-tab-bar.tsx:161` | the tab's class comes from a local `cn(...)`: `flex min-w-0 flex-1 flex-col` |
| `profile-sheet.tsx:158`, `:174` | row class from the constant `CHIP_ROW` (a flex row of the sheet) |
| `poster-sheet.tsx:435`, `:445` | a label mock with a fixed inline width of 334 px |
| `building-chips.tsx:111` | chip class from a function: `inline-flex max-w-full` |
| `mobile-view-axis-toggle.tsx:119` | three fixed labels «Сегодня / По сотрудникам / Таблица»; the attempted change was taken back because it cut a label that wraps today (Amendment 4) |
| `assignment-dialog.tsx:362` | select of the day of month (1–31) |
| `acceptance-document-client.tsx:587`, `:594`, `:774`, `:781`; `perishable-rejection-document-client.tsx:1670`, `:1690`, `:2083`, `:2103`; `uv-lamp-runtime-document-client.tsx:775`, `:788`, `:807`, `:820` | selects of hours and minutes (two digits) |
| `audit-plan-document-client.tsx:194`, `equipment-calibration-document-client.tsx:914`, `equipment-maintenance-document-client.tsx:1137`, `sanitation-day-document-client.tsx:447` | selects of the year (four digits) |

## AC3 — Browser pass: PASS

Coverage of the final pass (`raw/summary.txt`, `raw/summary.json`): 0 errors, 0 pages with a status other than 200.

| Part | File | Pages × width | Windows | Truncated lines and select values probed |
|---|---|---|---|---|
| Cabinet (demo manager) | `sweep-after-cab.jsonl` | 426 (213 routes at 1440 and 390 px) | — | 4415 |
| Public pages | `sweep-after-pub.jsonl` | 156 (78 routes; 18 redirect duplicates skipped) | — | 72 |
| ROOT | `sweep-after-root.jsonl` | 104 (52 routes) | — | 886 |
| Mini app | `sweep-after-mini.jsonl` | 16 (390 px) | — | 184 |
| Windows: shell | `sweep-after-dialogs-shell.jsonl` | 2 | 7 | 15 + 45 |
| Windows: cabinet | `sweep-after-dialogs-cab.jsonl` | 94 | 54 | 1009 + 19 |
| Windows: public | `sweep-after-dialogs-pub.jsonl` | 20 | 13 | 22 + 18 |

"Before" is the same page in the same tab with the fix taken away (`withoutFix` of every row, `raw/revert-inpage.js`), and for the public pages also the production site before the change (`raw/sweep-before-pub-prod.jsonl`, `raw/sweep-before-pub-dialogs-prod.jsonl`).

Findings of the "before" side that are gone with the fix:

- cut by the edge of the screen with the data the page has today (not a stress text), 390 px:
  - `/journals/points` — the card of an object is 344 px wider than the screen, «Добавить журнал» and the remove buttons are out of reach;
  - `/settings`, `/settings/organization` — the «Основная сфера» select reaches 161 px beyond the screen;
  - `/settings/journal-pipelines/hygiene` — the move and delete buttons of a step are 76 px beyond the screen;
  - `/settings/haccp-group` — the button «Изменить в программе производственного контроля» is cut by 39 px on each side;
  - `/production-control/sanitation/pest-control`, `/production-control/sanitation/lab` — the plan cards are 17 px wider than the screen;
  - `/settings/journal-responsibles`, `/settings/journal-difficulty` — the journal cards are 3 px wider than the screen;
  - `/reestr-po` (public; the same on production before the change) — the card with the `curl` command is 49 px wider than the screen;
- overflow under the stress probe that comes back without the fix: 19 page × width in the cabinet (`/batches/new`, `/capa/new`, `/changes/new`, `/losses/new`, `/plans/new`, `/settings/journal-difficulty`, `/settings/journal-responsibles` at both widths; `/home`, `/journals/points`, `/settings`, `/settings/organization`, `/settings/organization/office` at 390 px), `/root/proposals` and `/root/seo/competitors` at 390 px, `/mini/staff` at 390 px, and the windows of AC1.

Findings that stay with the fix, all rows of short fixed labels that are laid out in one line on purpose (not changed, Amendments 4 and 5):

| Where | What |
|---|---|
| `/pricing`, `/settings/subscription`, 390 px | tariff tabs «Бесплатный / Стандарт / Премиум / ВИП» (the same finding on production before the change) |
| journal document pages, 1440 and 390 px | view toggle «Сегодня / По сотрудникам / Таблица» |
| `/settings/api`, 1440 px | client tabs «Claude / ChatGPT / …» |
| `/production-control`, 390 px | chip navigation of the sections, scrolls sideways by design |
| `/root/translations`, 1440 px | filter «Все / Изменённые / Без перевода / Устарели» |

## AC4 — No regressions: PASS

- Without the stress probe no page and no window of the final pass has a horizontal overflow (`baseline_overflow_pages` and `baseline_overflow_windows` are empty in every part of `raw/summary.json`), and nothing is cut by the edge of the screen or of a window (`cut_by_the_edge` is empty).
- `cut_only_with_fix` is empty in every part: the fix cuts nothing that was whole without it.
- 161 099 boxes were compared with and without the fix, animations and transitions switched off. They are equal everywhere except the entries below, and each of those is the fix acting on content that does not fit today, or a box that moves by itself:

| Page or window | Difference | Cause |
|---|---|---|
| `/journals/points` 390 | the page is taller | the 344 px overflow above: the names now wrap inside the card |
| `/settings`, `/settings/organization` 390 | a row 514 → 316 px | the «Основная сфера» select now fits the screen |
| `/plans/new` 1440 | a field 362 → 322 px | the priority slot is 190 px instead of 150 px: the select no longer lies over the delete button |
| `/plans/new` 390 | the page is 56 px taller | the item row takes two lines (the product field was 40 px wide, the select lay over the delete button) |
| `/settings/haccp-group` 390 | the page is 16 px taller | the long button wraps to a second line |
| `/settings/journal-pipelines/hygiene` 390 | the page is taller | the step title goes to its own line, the buttons are on the screen |
| `/production-control/sanitation/pest-control`, `/lab` 390 | the page is taller | the three buttons of a plan card wrap, the card fits the screen |
| `/settings/journal-responsibles`, `/settings/journal-difficulty` 390 | the page is taller | the 3 px overflow above |
| `/reestr-po` 390 | the page is taller | the `curl` command wraps |
| `/root/seo/competitors` 390 | the page is taller | truncated lines no longer stretch the cards past the screen |
| `/mini/staff` 390 | a column 317 → 316 px | the column was 1.5 px wider than its card |
| windows «Добавить мероприятие» (pest control) and «Добавить исследование» (laboratory), 390 | the window "moves" by 112 and 168 px | not a difference on the screen: the pass compares document coordinates, and a `position: fixed` window shifts in them with the scroll of the page under it. On the screen the window is at 0,24 and 390×820 with and without the fix, 0 of its boxes differ (`raw/window-position-check.txt`) |
| window «Попробуйте сами» on `/`, 1440 | a picture changes by 1–2 px | nothing of the change is in that window (0 elements reverted); the picture is scaled by a script while the window is open |

- The form state of the «Куда прислать шаблон?» window: 460×725 at 1440 px (client width = scroll width = 458, column 410 px), 390×787 at 390 px (`raw/form-window.txt`).

## AC5 — Checks: PASS

- `npm run typecheck`: exit 0 (`raw/typecheck.txt`).
- `npm run test:gate`, run alone on the final code: the gate escalated to the full suite (47 changed code files), `pass=8808, fail=0`, exit 0 (`raw/test-gate.txt`).
  - A gate run made while two browser streams were loading the machine failed in `src/lib/deploy-ctl.test.ts` (2 assertions on the timing of shell processes, `raw/test-gate-under-load.txt`). The file passes on its own, 15 of 15 (`raw/deploy-ctl-alone.txt`), and the change does not touch what it tests.
- ESLint over the changed and new files: 0 errors; 8 warnings, all in lines the change does not touch (`raw/eslint.txt`).
- No visible text changed: `git diff --stat -- src/i18n` is empty.

## AC6 — Delivery

Merge, deploy and the re-sweep of the public pages on production happen after this file is committed; their result is written into the PR description.

## How the pass was run, and its limits

- Tools: `raw/analyze.cjs` (static pass), `raw/sweep.cjs` with `raw/stress-inpage.js`, `raw/cut-inpage.js`, `raw/revert-inpage.js` (browser pass), `raw/summarize.py`, `raw/static-compare.py`, `raw/run-prod.sh`. Route lists: `raw/routes-*.txt`, `raw/dialogs-*.txt`.
- The local database is seeded demo data. The click robot of the windows pass presses real buttons of the local cabinet and changes that data from run to run (it removed journals from objects, filled the pest control and laboratory plans); nothing of that touches production.
- The demo manager of the local database accepted the «Мы обновили условия» sheet (`raw/accept-local.cjs`) before the windows of the cabinet were measured; until then every "window" of the cabinet the pass recorded was that sheet (`raw/after-dialogs-cab-consent-sheet.jsonl`, evidence for nothing). The page measurements of the cabinet made under the sheet were repeated without it in the final pass.
- Pages the pass cannot reach (states that need data the demo organisation does not have, steps behind a submit button) are covered by the static pass only.
- Screenshots are not committed (`.agent/**/*.png` is ignored); `raw/report-shots.cjs` and `raw/compose.cjs` rebuild the before/after picture of seven places on a phone.
