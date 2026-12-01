# SMM layout evidence

Frozen scope: spec.md. UI only; publication APIs, database and permissions unchanged.

- AC1: Consistent labelled filter controls, period heading/navigation; mobile advanced filters collapse behind a button and retain active values.
- AC2: Monday-first month padding, bounded desktop cells, stripped/clamped previews, groupingId crosspost grouping with per-channel actions preserved. Mobile uses a readable agenda instead of narrow month columns. Calendar helper tests 2/2; independent component harness validates per-day isolation, original post callback and selection IDs.
- AC3: Styled upload control, hidden native input, responsive media previews, search/loading/empty/error/retry feedback. Independent harness validates FormData upload, attach callback, reset and failed-upload retry.
- AC4: RU/EN/UZ dictionaries and generated contract updated. Design tests and helpers 14/14; actual Tailwind CSS plus app-theme/palette/borderless rendered in light/dark at 1440 and 390. PNGs inspected by builder. Final previews include a real decoded SVG fixture, not a broken image; mobile calendar cells captured separately.
- AC5: Targeted gate 305/0 at checkpoint, local typecheck running, fresh final review/CI/master/deploy pending. No completion claimed yet.

Actual CSS proof: visual-result.json and calendar/media PNGs; command `node .agent/tasks/smm-layout-20261201/verify-visual.cjs` compiles current CSS and real components. Only network/navigation are mocked. No live account sends, emails, paid AI or production data used.

An initial targeted gate run had one dashboard namespace failure; the isolated test then passed 2/2 and the complete targeted gate rerun passed 305/0 without changing that test or baseline. Initial visual harness locator errors were corrected to scope force-mounted inactive panels; native file input also received hidden/aria-hidden attributes to expose one accessible upload action.

Previous tasks and their local artifacts are historical and remain untouched by this implementation. Source commit and delivery evidence will be added after final checks.
