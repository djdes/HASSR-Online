# Windows and cards stretched by a long line: site-wide sweep

Task: `stretched-windows-sweep-2026-12-08`. Frozen before implementation.
Owner's request (2026-12-08), after the fix of the «Шаблон скачивается» window (PR #457): «Поищи по сайту такие же проблемы и исправь».

## Why

In PR #457 the window was wider than itself: `DialogContent` is a one-column grid whose implicit `auto` column grows to the widest unbreakable line inside, and a journal name that should have been cut with an ellipsis (`truncate`) stretched the column from 410 to 637 px. The same mechanism is not specific to that window:

- 286 `<DialogContent>` usages share the primitive; about 180 of them keep the default one-column grid (the rest are `flex` columns, which do not grow this way).
- The same happens outside windows wherever a truncated line sits in a box that may grow to the line's width: an item of a `grid` without `grid-cols-N` (or with `auto`/`fr` tracks without `minmax(0, …)`), an item of a flex row without `min-w-0`, a shrink-to-fit box, or `truncate` on an inline element.

The visible result is always the same: text is not cut, the card/window/page gets a horizontal scrollbar or its right part (buttons, arrows) leaves the screen. It shows up with real long data: names of journals, objects, employees, files, e-mail addresses.

## Approach

1. Fix the shared primitive: `DialogContent`'s single column becomes `minmax(0, 1fr)` (`grid-cols-1` in the base class). A window that sets its own columns keeps them (`tailwind-merge`).
2. Find the remaining places with two independent passes and fix each with the smallest class change (`grid-cols-1` on a one-column grid, `minmax(0, …)` in arbitrary tracks, `min-w-0` on the flex/grid item, `block` for an inline `truncate`):
   - static pass `raw/analyze.cjs`: every element with `truncate` in `src/**/*.tsx`, walked up the JSX tree and through component boundaries;
   - browser pass `raw/sweep.cjs` + `raw/stress-inpage.js`: a production build with the seeded demo organisation, every reachable page at 390 and 1440 px; each truncated line gets a very long text appended and the script records whether a scroll container or the page became wider. Windows opened by buttons of the page are probed the same way.
3. A change is made only where it cannot alter a layout that fits today: `grid-cols-1` and `min-w-0` differ from the current behaviour only when the content is already wider than its container.

Rejected: a global rule `.grid { grid-template-columns: minmax(0, 1fr) }` — it changes intrinsic sizing of every grid on the site (grids inside flex rows, `grid-flow-col`) and cannot be verified; a lint test that fails the build on the heuristic of the static pass — the heuristic has false positives, the scripts stay as task artifacts.

## Acceptance criteria

- AC1 — Windows. The base class of `DialogContent` contains `grid-cols-1`; a source test guards it. In the browser, windows that overflowed under the stress probe before the change (list in evidence) do not overflow after it.
- AC2 — Static pass. Every place reported by `raw/analyze.cjs` on the code before the change (`raw/static-before.json`) is either fixed or listed in evidence as not a defect with the reason. On the code after the change the pass reports only those listed exceptions.
- AC3 — Browser pass. The sweep covers the public pages, the cabinet (demo manager) and the ROOT section at 390 and 1440 px. Every finding of the run before the change is either gone in the run after it or listed in evidence as not a defect with the reason (a table that scrolls by design, a fixed static label).
- AC4 — No regressions. Without the stress probe, no swept page or window has a horizontal overflow after the change that it did not have before it. The form state of the «Куда прислать шаблон?» window keeps its size (460×725 at 1440 px).
- AC5 — Checks. `npm run typecheck` and `npm run test:gate` pass. No visible text changes (no dictionary changes).
- AC6 — Delivery. The PR is merged into `master`, the deploy is green, the public pages are re-swept on production with no findings beyond the listed exceptions.

## Not in scope

Text with `whitespace-nowrap` that is not meant to be truncated (button labels); tables that scroll horizontally by design; windows built as `flex` columns unless a pass reports them; visual redesign of any screen; pages the passes cannot reach (they are covered by the static pass only).

## Implementation outline

1. Baseline: production build of `origin/master` in a separate worktree, browser pass → `raw/sweep-before-*.jsonl`; static pass with `--dialog-unfixed` → `raw/static-before.json`.
2. `src/components/ui/dialog.tsx` + test.
3. Fixes for the static and browser findings, file by file.
4. Production build of the branch, browser pass → `raw/sweep-after-*.jsonl`; static pass → `raw/static-after.json`; comparison script → evidence.
5. Checks, evidence, fresh verification, PR, merge, production re-sweep.

## Amendment 1 (2026-12-08, during implementation): how the browser pass is run

The acceptance criteria above stay as frozen. Two steps of the outline could not be done as written, and the reason is the environment, not the code:

- `next build` of this repository does not fit in the work container: the build worker was killed by the memory limit (`Memory cgroup out of memory`, 12.8 GB resident). The browser pass therefore runs against the development server (`next dev`, Turbopack) kept under a memory cap by `raw/serve.sh`; the CSS the pages get is the same Tailwind output.
- A complete "before" run of the cabinet and ROOT on `origin/master` needs a second full pass of the same server and does not fit either. The "before" side is covered this way:
  - public pages: the production site, which runs `origin/master` before this change (`raw/sweep-before-pub-prod.jsonl`, read-only: the probe changes only the DOM of the open tab);
  - cabinet, ROOT and windows: a targeted run of the `origin/master` worktree on the routes that render the changed files (`raw/sweep-before-targeted.jsonl`);
  - everything else: the static pass (`raw/static-before.json`), which does not depend on the data a page happens to show.
- AC3 is read accordingly: every finding of the "before" runs is gone or listed, and in addition every finding of the complete "after" run (`raw/sweep-after-*.jsonl`: public, cabinet, ROOT, mini app at 390 and 1440 px) is fixed or listed in evidence as not a defect with the reason.
- Windows are probed on the routes of the targeted run only (the button "monkey" of `raw/sweep.cjs` is slow and clicks blindly); the other windows are covered by AC1's source test and the static pass.

## Amendment 2 (2026-12-08, during implementation): the "before" side of the cabinet and ROOT, and what the first passes missed

Found while running the passes; the acceptance criteria stay as frozen.

- The first complete browser pass found a place the static pass had not reported (the cabinet home page). Two causes, both fixed in the tools and in the code:
  - the static pass stopped at wrapper components (`<Card>`, `<HomeContacts>`), at JSX kept in a variable and at context providers, and treated a root with `min-w-0` as the end of the walk. `raw/analyze.cjs` now enters wrappers that render `{children}`, follows variables to where they are rendered, sees through providers and Radix roots, and stops only at a width cap, a portal or a box taken out of the flow. `raw/static-before.json` and `raw/static-after.json` are made with this final version;
  - on phones the cabinet forces one column with `grid-template-columns: 1fr !important` (`globals.css`, two rules). `1fr` is `minmax(auto, 1fr)`, so the rule both stretched the column and overrode `grid-cols-1`. Both rules become `minmax(0, 1fr)`; `src/app/single-column-grids.test.ts` guards them.
- The targeted run of the `origin/master` worktree announced in Amendment 1 is replaced by an A/B probe on the same page (`AB=1` in `raw/sweep.cjs`), because two development servers do not fit in the container and two passes on one server starve each other. After the normal probe the script takes the fix away in the open tab — removes the class the change added from the elements it was added to (class strings that exist only in the changed code, `raw/changed-classes.json`), removes `grid-cols-1` from an open window, puts the old phone rule back — and probes again. What comes back is what the page did before the change, on the same data. The same step compares the box of every element inside `<main>` (or inside the window) with and without the fix: equal boxes mean the layout of what fits today did not move (AC4).
- Limits of the A/B probe, covered by the static pass only: class strings that also exist in unchanged code (4 strings, 8 of 39 changed places) are not taken away, to avoid counting places the change did not touch; the two arbitrary-track changes (`fr` → `minmax(0, fr)`) are reverted only for their phone column.


## Amendment 3 (2026-12-08, during verification): the final browser pass runs on a production build

Corrects Amendment 1; the acceptance criteria stay as frozen.

- A production build of the changed tree does fit in the container when the heap of the build is capped below the container limit (`NODE_OPTIONS="--use-openssl-ca --max-old-space-size=6656" npx next build --webpack`, `raw/build.log`: compiled in 7.7 min, exit 0). The statement of Amendment 1 that `next build` does not fit was true only for the default heap limit.
- The development server proved unusable for a complete pass: its memory grows with every compiled route and its persistent cache makes each restart begin at 6–9 GB, so pages failed in bursts. The runs made on it (`raw/discovery-*.jsonl`) are kept as history of how the places were found and are not evidence for any criterion.
- The evidence for AC3 and AC4 is the pass against `next start` of that build (`raw/run-prod.sh`, `raw/sweep-after-*.jsonl`): cabinet, public pages, ROOT, mini app and windows, each page probed as built and, in the same tab, with the fix taken away (Amendment 2). The production site before the change stays the "before" side of the public pages (`raw/sweep-before-pub-prod.jsonl`, `raw/sweep-before-pub-dialogs-prod.jsonl`).

## Amendment 4 (2026-12-08, during verification): what the first pass on the build showed

The acceptance criteria stay as frozen; two measures are added and one change is taken back.

- Taken back: `min-w-0` on the tabs of the journal view toggle (`mobile-view-axis-toggle.tsx`). On a phone its three fixed labels wrap to a second row (the cabinet's rule for tab lists) and are read in full; with the change they stayed in one row and «По сотрудникам» was cut to «По сотру…». That alters a layout that fits today (Approach, item 3), so the file is as on `master` again and the toggle is listed as an exception.
- The A/B step showed pages that are cut by the screen edge with the data they have today, not only under the stress text (`/journals/points` on a phone: a card 718 px wide on a 390 px screen). The browser pass therefore also records, on the content as it is, what the right edge cuts (`raw/cut-inpage.js`, field `cut` of every row, measured with the fix and without it): content of a page that crosses the right edge of the screen, or content of a window that crosses the window's edge, outside boxes that scroll or clip on purpose.
- That measure found the same mechanism with another source of the unbreakable line, which the passes built around `truncate` could not see:
  - the chosen value of a select (`SelectTrigger` is `whitespace-nowrap`, its value is `line-clamp-1`): on `/settings` on a phone the «Основная сфера» field reached 161 px beyond the screen. The static pass now also starts from every `<SelectTrigger>` (`--selects`) and the stress probe also fills select values; `raw/static-before.json` and `raw/static-after.json` are made with `--selects`. A select with a short fixed set of values (year, day of month, hours, minutes) is listed as an exception, not changed;
  - a long command in `<code>` on the public page `/reestr-po`: on a phone its card was 49 px wider than the screen. The phone rule of Amendment 2 makes the card fit; the command itself gets `[overflow-wrap:anywhere]`, the class the code base already uses for this.
- AC2 and AC3 are read with select values counted as truncated lines. For AC4 every page whose boxes differ with and without the fix is explained in evidence: either the fix acting on today's data (the page was cut before) or a box that moves by itself (an animated bar).

## Amendment 5 (2026-12-08, during verification): what the pass with the new measures showed

The acceptance criteria stay as frozen; four more places of the same mechanism are fixed and the final pass is repeated on a build that contains them.

- A select that sizes itself by its value (`SelectTrigger` without a width class is `w-fit`) grew past its container when the chosen value was long: on the "new record" forms (`/batches/new`, `/capa/new`, `/changes/new`, `/losses/new`, `/plans/new`) the stress value pushed the field out of the card. The primitive `src/components/ui/select.tsx` gets `max-w-full`: the field still grows with its value, but not wider than the box it stands in (`src/components/ui/select-width.test.ts`). `min-w-0` is deliberately not added to the primitive: in a row that fits today it would let a neighbour squeeze the value (Approach, item 3).
- `/plans/new`: the priority select stood in a 150 px slot while its longest value needs 183 px (202 px on a phone), so the field lay over the row's delete button with the data it has today. From 640 px the slot is 190 px. On a phone one line cannot hold the row at all (the product field was squeezed to 40 px), so there the row takes two lines: product and quantity, under them priority and delete (`max-sm:basis-[calc(100%-6.5rem)]` on the product field, `max-sm:flex-1` on the slot, `max-sm:w-full` on the select).
- `/settings/haccp-group` on a phone: the button «Изменить в программе производственного контроля» is `shrink-0` and one line, 468 px on a 390 px screen, cut on both sides. On phones it may shrink and wrap to a second line (`max-sm:h-auto max-sm:min-h-10 max-sm:shrink max-sm:py-2`); from 640 px it is as before.
- `/settings/journal-pipelines/<code>` on a phone: the step title is a native `<input className="… flex-1">` without `min-w-0`, so the row kept the input's default width and the move/delete buttons were 76 px beyond the screen. The input gets `min-w-0`; with it alone the title field would be 108 px on a 390 px screen, so on a phone the title goes to its own line under the number and the buttons (`max-sm:flex-wrap` on the row, `max-sm:order-last max-sm:basis-full` on the field, `max-sm:ml-auto` on the buttons). From 640 px the row is one line as before.
- The A/B step takes these four places away too (`raw/revert-inpage.js`: `max-w-full` of select fields, the slot width and the two-line row of the plan form, the wrap classes of the button, the phone classes and `min-w-0` of the step header, `[overflow-wrap:anywhere]` of the `/reestr-po` list), so AC3 and AC4 are judged for them the same way as for the grids.
- The two phone rows (plan form, step header) are the only places where the change is more than one class that acts on overflowing content: one class could not make them fit. Both differ from `master` only below 640 px, where the row does not fit today.
- Exceptions added by this pass, all rows of short fixed labels that sit in one line by design: the filter of the ROOT translation editor («Все / Изменённые / Без перевода / Устарели», `translation-editor.tsx:604`), next to the ones already listed (tariff tabs of `/pricing` and `/settings/subscription`, the journal view toggle, the client tabs of `/settings/api`, the chip navigation of `/production-control`).
- The first rebuild for this pass was killed by the container (`SIGKILL` of the build worker) because a browser pass against production ran at the same time. The build is therefore always run alone; `raw/build.log` is the log of the build that the final pass used. The final pass runs in two streams side by side (the cabinet; everything else) against the same server (`raw/run-prod.sh`).

## Amendment 6 (2026-12-08, during verification): the windows of the cabinet were not really opened

The acceptance criteria stay as frozen; a gap of the pass is closed and one more place is fixed.

- The seeded demo manager has not accepted the current terms, so the cabinet shows the «Мы обновили условия» sheet above every page. The sheet is `position: fixed` and does not take part in the layout of the page under it, so the page measurements stand; but it covered the buttons, and every "window" the pass recorded in the cabinet (119 of 119) was that sheet. The public windows were not affected. The terms are now accepted for that user in the local test database (`raw/accept-local.cjs`, the base URL is fixed to localhost; nothing is accepted on production) and the cabinet windows pass is run again: the shell's own buttons once (`raw/dialogs-shell.txt`), then the buttons of each page only (`BUTTON_ROOT=main` in `raw/sweep.cjs`), on a wider list of pages (`raw/dialogs-cab.txt`, 48 routes). The run that measured the sheet is kept as `raw/after-dialogs-cab-consent-sheet.jsonl` and is evidence for nothing.
- With real clicks the pass filled the pest control plan with its typical rows, and the page showed the same mechanism with a source no earlier pass looked for: a row of three text buttons («Сделано», «Изменить», «Удалить») that cannot wrap. On a phone the list is a grid without columns, so its cards were 17 px wider than the screen. `pest-client.tsx` and `lab-client.tsx` (the same markup) get `grid-cols-1` on the list and `flex-wrap` on the action row of the card.
- Because code changed after a complete pass, the whole pass is repeated on a build of the final code (`raw/build.log`), not only the changed pages. That repetition is the fresh verification pass of the proof loop: it starts from a new build, a new server and empty result files.
- A gate run made while two browser streams were loading the machine failed in `src/lib/deploy-ctl.test.ts` (2 assertions on the timing of shell processes, `raw/test-gate-under-load.txt`). The file passes on its own (`raw/deploy-ctl-alone.txt`) and the gate passes when run without the browser load (`raw/test-gate.txt`). The gate that counts for AC5 is the one run alone on the final code.
