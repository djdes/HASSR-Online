# Evidence — own journals: who fills, export, inspection, QR and Telegram (release 4 of 4)

Task: `own-journals-reach-2026-12-08`. Spec: `spec.md` (frozen before implementation, AC1–AC9).
Code under test: branch `claude/stoic-johnson-3xk7d9` on top of `origin/master` `2624d57ad`.
Checked at: 2026-12-08T08:02Z.

## Commands rerun on the current code

| Check | Command | Result | Artifact |
|---|---|---|---|
| Types | `npm run typecheck` | no errors, exit 0 | `raw/typecheck.log` |
| Tests (gate) | `npm run test:gate` — full mode: 36 changed code files, above the threshold of 25 | pass 8796, fail 0, exit 0 | `raw/test-gate.log` |
| Unit tests of the feature and the design rules | `node --import tsx --test` over `own-journals`, `own-journal-export`, `inspector-own-journals`, `own-journal-links`, `own-journal-sign-in`, `proxy` and `one-accent`, `borderless`, `neutral-palette` | pass 90, fail 0 | `raw/unit-tests.log` |
| Lint | `npx eslint` over the 37 changed and new `src` files | no errors, no warnings | `raw/lint.log` |
| Production build | `NODE_OPTIONS="--use-openssl-ca --max-old-space-size=6656" NEXT_DIST_DIR=.next-verify npm run build` | built, exit 0; the four new routes are in the route list | `raw/build.log` |
| Browser, production build | `node .agent/tasks/own-journals-reach-2026-12-08/raw/browser-pass.cjs` against `next start` on `.next-verify` (started with `CRON_SECRET=local-pass TELEGRAM_BOT_USERNAME=wesetup_local_bot`) and a local PostgreSQL with the demo company | 108 of 108 checks pass, twice in a row | `raw/browser-pass.json`, `raw/browser-pass.log`, `raw/browser-pass-run1.log`, screenshots `raw/*.png`, downloaded files `raw/journal-*.xlsx`, `raw/journal-*.pdf`, `raw/inspector-*.pdf` |
| Bot | the real `/start` handler of the bot on an offline `grammy` bot (`raw/bot-start.ts`, called by the browser pass) | 9 cases, replies recorded | `raw/bot-start.json` |
| Long PDF | `node --import tsx .agent/tasks/own-journals-reach-2026-12-08/raw/long-pdf.ts` | 140 records → 4 pages, a page label on each | `raw/long-pdf.log`, `raw/journal-long.pdf` |

Before the build the same script passed 108 of 108 against `next dev`.

About the build: the heap limit is lowered to 6.5 GB because with the session's default the build process is killed by the kernel on this 16 GB machine. Only the local Node option differs; `next.config.ts` and the build script are untouched.

Screenshots stay local (`.agent/**/*.png` is ignored). The text of every downloaded PDF is kept as `*.pdf.txt` (`pdftotext -layout`); of the PDF files themselves three are kept (`journal-rows.pdf`, `journal-days.pdf`, `journal-long.pdf`), the others were removed after the run to keep the folder small. `browser-pass.json` lists every check with its detail.

The pass creates what the demo company lacks — two positions, a second organization, two objects, an inspector link, Telegram chat ids for two people — and removes all of it at the end; the tariff, the people's positions and the per-object mode are restored (checked after the last run: 0 own journals, 0 objects, 0 positions, 1 organization, tariff `pro`).

## Acceptance criteria

### AC1 — Who fills: PASS
- The constructor shows «Заполняют: все с доступом» by default; the window offers «Все, у кого есть доступ» and «Только выбранные должности» with the organization's positions: `builder.fillers-default`, `fillers.everyone-chosen`, `fillers.positions-offered` (`01-builder-settings.png`, `02-who-fills-dialog.png`).
- A chosen position is saved in the sheet and written to the audit log: `fillers.saved`, `fillers.audit`; two positions are stored in the order of the directory: `fillers.two-in-directory-order`; the window reopens on the saved choice: `fillers.dialog-reopens-on-chosen`.
- The change is a step of undo and redo: `fillers.undo`, `fillers.redo`.
- An employee (role operator, no `journals.manage`) whose position is not chosen: the journal is absent from the list API and the list page (which carries the «today» card) — `limit.cook-list-api`, `limit.cook-list-page`; its page is «Такой страницы нет» — `limit.cook-page-404` (a cabinet page under the streamed layout answers 200 with the not-found screen; the API answers are real 404); a record cannot be started — `limit.cook-record-404`; reading and export — `limit.cook-read-404`, `limit.cook-export-404`.
- After the position is added the same employee gets the journal in the list with today's state, opens the page and saves a record: `allow.patch`, `allow.cook-list-with-today`, `allow.cook-page`, `allow.cook-record`. Excluded again: correcting a record → 404 (`limit.cook-correct-404`), a draft started while allowed cannot be saved → 404 (`limit.cook-draft-404`).
- A person with `journals.manage` is not limited: `limit.manager-not-limited`, `manager.corrects`, `manager.violation-record`.
- The journal page shows managers who fills, and does not show it to the employee: `page.manager-sees-fillers`, `page.manager-sees-position` (`04-download-menu.png`), `allow.cook-page`.
- A position that no longer exists: dropped on the next save — `gone.dropped-on-save`, `gone.cleared-on-save`; until then the journal stays closed for the employee (`gone.cook-still-404`), the manager sees a hint on the page (`gone.manager-hint`, `03-journal-positions-gone.png`) and the constructor shows «все с доступом» (`gone.builder-shows-everyone`).
- A copy keeps the setting: `copy.keeps-settings`.
- A schedule reminder is not planned for an excluded person and is planned once the position is allowed (dry run of the reminder job): `schedule.created`, `limit.reminder-skips-excluded` (recipients `[]`), `allow.reminder-planned` (the employee).
- Pure logic: unit tests «без должностей журнал ведут все…», «с должностями — только они; человек без должности журнал не ведёт», «того, кто ведёт журналы, настройка не ограничивает», «при сохранении остаются существующие должности, без повторов, в порядке справочника», «в базу лист уходит без незаданных настроек…» (`src/lib/own-journals.test.ts`).

### AC2 — Excel: PASS
- `GET /api/journals/own/[id]/export?format=xlsx&month=YYYY-MM` returns a workbook: `xlsx.file` (`raw/journal-rows.xlsx`).
- Above the table: organization, «СИСТЕМА ХАССП», title, period, frequency — `xlsx.header`, `xlsx.columns`; the table has the sheet's columns (№, date and time, sections over criteria, «Итог, %», responsible) and values, numbers as numbers — `xlsx.columns`, `xlsx.values`.
- A violation is tinted, a good answer is not: `xlsx.violation-tinted` (fill `FFFDE4E1`). Corrections are listed under the table: `xlsx.corrections`.
- «По дням месяца»: criteria by days with the total and responsible rows — `xlsx.days` (`raw/journal-days.xlsx`).
- The month asked for is the month in the file; a month without records gives the header and «За этот месяц записей нет.»: `xlsx.month-on-screen` (`raw/journal-rows-empty.xlsx`).
- Access as for reading: an employee who may read downloads both files (`export.reader-allowed`), an excluded one gets 404 (`limit.cook-export-404`), another organization's journal → 404 (`export.foreign-404`). The tariff feature is not required: `free.export-works`.
- Pure logic: 17 unit tests of `src/lib/own-journal-export.ts` (two-row head, values as on the sheet, violation marks, corrections, scoring off, the days form, an empty month, the file name).

### AC3 — PDF: PASS
- `format=pdf` returns an A4 file: `pdf.file`, `pdf.portrait-a4` (595.28×841.89; `raw/journal-rows.pdf`, page as picture `05-pdf-rows.png`).
- Header of the sheet (organization, «СИСТЕМА ХАССП», title, «Начат», «СТР. 1 ИЗ 1»), frequency, the table: `pdf.header`, `pdf.table`; corrections and the page label: `pdf.corrections-and-pages`.
- Russian, Uzbek (Latin with ʻ and Cyrillic қ ғ ҳ ў) and English letters are printed: `pdf.letters`.
- «По дням месяца» and a wide journal (6 criteria columns) are landscape: `pdf.days-landscape`, `pdf.wide-landscape` (841.89×595.28; `raw/journal-days.pdf`, `06-pdf-days.png`, `raw/journal-wide.pdf.txt`).
- Unknown format, missing format, malformed month → 400, unknown journal → 404: `export.errors`.
- English cabinet: the labels of the file are English, the journal's own words stay as typed: `english.pdf` (`raw/journal-rows-en.pdf.txt`).
- Page numbers on every page: a month of 140 records built with the same functions (`raw/long-pdf.ts`) gives 4 pages, each with its «СТР. N ИЗ 4» and the table head repeated (`raw/long-pdf.log`, `raw/journal-long.pdf`). The files downloaded in the browser are one page long.

### AC4 — «Скачать»: PASS
- The journal page has «Скачать» with «Excel» and «PDF»: `download.menu` (`04-download-menu.png`, dark `16-journal-dark.png`); on a phone it is a bottom sheet (`18-phone-download.png`).
- The files are of the month on the screen: the browser downloads `…&month=<shown month>` (`xlsx.file`, `pdf.file`), the previous month gives that month's empty file (`xlsx.month-on-screen`).
- For everyone who can read: the employee has the button (`allow.cook-page`) and gets the files (`export.reader-allowed`); on the free tariff too (`free.download-offered`, `free.export-works`).

### AC5 — «Пришла проверка»: PASS
- The constructor has «Показывать проверяющим», on by default: `builder.inspector-default-on` (`01-builder-settings.png`); a sheet stored without the field counts as shown — unit test «журнал показывается проверяющим, пока настройку не выключили».
- The portal lists the group «Свои журналы организации» with the number of records in the period: `inspector.link`, `inspector.group`, `inspector.row-counts` (`07-inspector-list.png`); a journal switched off is not listed: `inspector.hidden-copy-not-listed`.
- The totals and the summary PDF include them: `inspector.totals-include`, `inspector.summary-pdf` (`raw/inspector-summary.pdf.txt`).
- A row opens `/inspector/[token]/own/[id]`: the month sheets of the period, read-only (no entry row, no actions), the period picker, a PDF of the month: `inspector.sheet`, `inspector.read-only`, `inspector.period-picker`, `inspector.month-pdf` (`08-inspector-journal.png`, `raw/inspector-month.pdf.txt`).
- The view and the download are logged like the other pages of the portal: `inspector.logged` (audit kinds `own_journal_page`, `own_journal_pdf`).
- Switched off in the constructor → page and PDF 404, undo returns it: `inspector.switch-off-saved`, `inspector.hidden`, `inspector.switch-undo` (`09-builder-inspector-off.png`); archived → 404: `inspector.archived`; another organization's journal, a missing journal, a malformed month, an unknown link: `inspector.foreign-404`.
- A link of an object shows the journals of that object and of all objects, a journal of another object → 404: `point.link`, `point.own-and-common-only`; unit tests «ссылка на точку: журналы этой точки и журналы всех точек», «по ссылке точки — журналы этой точки и журналы всех точек».
- The portal keeps working on the free tariff: `free.inspector-still-reads`.

### AC6 — QR code: PASS
- «QR-код» on the journal page for a person with `journals.manage`, absent for the employee: `qr.window`, `allow.cook-no-qr-button`; the API is for managers only: `qr.manager-only` (403).
- The window shows the code and the link; nothing sticks out of the window and both buttons are on one row: `qr.window`, `qr.window-fits` (`10-qr-window.png`, dark `15-qr-dark.png`, phone `19-phone-qr.png`, `phone.qr-fits`).
- «Скачать PNG»: the downloaded picture is read back by a QR decoder and equals the journal address with `?fill=1`: `qr.png-opens-fill` (`raw/qr-site.png`, local).
- «Скопировать ссылку» puts the same address into the clipboard: `qr.copy-link`.
- «Печать» opens a sheet with the journal's title, the code and one line of instruction: `qr.poster` (`11-qr-poster.png`). The system print dialog itself is not driven by the script.
- A visitor who is not signed in goes to the sign-in page with the return address and, after signing in, lands in the fill window: `qr.anonymous-to-sign-in`, `qr.back-to-fill-window` (`13-after-sign-in-fill.png`); a journal address without `fill=1` gets no return address, as before: `qr.no-fill-no-next`. The rule is `ownJournalSignInHref` (4 unit tests) called from `src/proxy.ts`; `src/proxy.test.ts` passes.
- Free tariff: the API answers 402 and the page shows the tariff window: `free.qr-402`, `free.qr-opens-paywall` (`21-free-qr-paywall.png`).

### AC7 — Telegram: PASS
- With the bot configured the window has the tab «В Telegram» with the link `https://t.me/<bot>?start=oj_<journal id>` and its code; the downloaded picture decodes to the same link: `telegram.window` (`12-qr-telegram.png`, `raw/qr-telegram.png`). Without `TELEGRAM_BOT_USERNAME` the API returns no Telegram code and the window has no tabs — unit test «ссылка в Telegram есть, только когда бот настроен»; not opened in the browser.
- `/start oj_<id>` through the bot's real handler (`raw/bot-start.json`): a linked employee who may fill gets «Журнал «…». Нажмите кнопку ниже, чтобы внести запись.» with the button «Открыть журнал» to `/journals/own/<id>?fill=1` — `telegram.open-button`; a manager is not limited by positions — `telegram.manager-not-limited`.
- Not theirs (another position), archived, missing, another organization's → «Журнал не найден…» without a button: `telegram.not-theirs`.
- An unlinked Telegram gets the existing hint how to link: `telegram.unlinked-hint`.
- Other payloads behave as before (an unknown invitation, an unknown payload from a linked person): `telegram.other-payloads-as-before`; unit tests «чужие параметры журналом не считаются», «приглашение и привязка своего Telegram остаются собой, а журнал — не они».
- A message was not sent through Telegram itself: the handler ran on a bot whose outgoing calls are recorded instead of sent.

### AC8 — Texts and look: PASS
- New texts are in `ru.json`, `en.json`, `uz.json` (constructor, journal page, QR window, export, inspector page, bot replies); `message-contract.d.ts` regenerated (`npm run i18n:types`), `npm run typecheck` passes on it.
- English screens: `english.builder`, `english.page`, `english.qr` (`20-english-qr.png`), `english.pdf`. The Uzbek screens were not opened.
- Design rules: `one-accent.test.ts`, `borderless.test.ts`, `neutral-palette.test.ts` pass (`raw/unit-tests.log`); new boxes use the soft fill; borders are only on the sheet grid, fields and the chosen row of the «Кто заполняет» window.
- Both themes by eye: `14-who-fills-dark.png`, `15-qr-dark.png`, `16-journal-dark.png`. Phone: `17-phone-journal.png`, `18-phone-download.png`, `19-phone-qr.png`; no sideways scroll: `phone.no-sideways-scroll`.
- No console errors on the pages of the pass: `console.clean` (answers 400–404 of the deliberate error probes are not counted).

### AC9 — Proof: PASS for everything checked before the merge
- Type check, gate, unit tests, lint, build and the browser path: the table above.
- Pure logic has unit tests: who may fill (`own-journals.test.ts`), the month's table for the files (`own-journal-export.test.ts`), the `/start` payload and who gets the journal from the bot (`own-journal-links.test.ts`), the inspector's list and period (`inspector-own-journals.test.ts`), the sign-in return (`own-journal-sign-in.test.ts`).
- Free tariff: `free.feature-off`, `free.export-works`, `free.qr-402`, `free.settings-402`, `free.qr-opens-paywall`, `free.download-offered`, `free.inspector-still-reads`, `free.limit-still-holds` (the positions keep limiting the employee when the feature is off).
- Squash-merge to `master` through a green PR and the deploy happen after this file is committed. Their record (pull request, merge commit, deploy run, production probe) is kept in the description of the pull request of this release, not here: one more commit with those facts would redeploy production for the sake of a note.
- Deploy note: no schema change, no new environment variable (the Telegram link uses the existing `TELEGRAM_BOT_USERNAME`). `src/proxy.ts` gets one rule: a GET of `/journals/own/<id>?fill=1` without a session goes to `/login?next=…`.

## Found and fixed during verification
- A visitor from the QR code who was not signed in lost the way back: the cabinet layout sends to `/login` without a return address. The rule now lives in the proxy and applies only to the journal address with `fill=1`.
- The first radio rows of «Кто заполняет» used a border colour the dark theme does not map; they now use the mapped look of the creation wizard.
- QR window: the tab track stretched to the full width and the three buttons wrapped onto two rows. The track is centred; «Скопировать ссылку» became an icon button in the link row. The link row then pushed the window wider than the screen (a long unbroken address in a grid cell); it now shrinks and ends with «…». `qr.window-fits` guards both.
- Checks corrected while writing the pass, not defects of the pages: a record save needs `updatedAt`; the audit action is `own_journal.edit`; a cabinet not-found page answers 200 with the not-found screen; the PDF header wraps the organization name; this headless browser reports the file name of any `filename*=UTF-8''…` download as `download` (the product's older downloads behave the same here), so the pass reads the `Content-Disposition` header; objects exist for an organization only in the per-object mode with two objects, so the pass turns it on for the object-link block.

## Not exercised
- The Uzbek screens: the words are in `uz.json` and the generated contract.
- A file longer than one page downloaded in the browser: the long file was built by the same functions outside the browser.
- A message really sent by Telegram and the code scanned by a phone camera: the handler ran offline, the pictures were read by a decoder.
- The system print dialog and printing from the mobile app (`printHtml` of the native bridge): the printed sheet's content was checked in the opened window.
- The window without a configured bot: unit-tested, not opened.

## Seen during verification, not part of this change
- On the free tariff a freshly opened cabinet page is covered by the tariff screen of the product, so the tariff window of the QR button was reached from a page opened before the tariff changed.
- `next dev` logs a development-only React warning («Encountered a script tag…») during the login transition. It is absent from the production build; the console check ignores that text.
