# Own journals: who fills, export, inspection, QR and Telegram (release 4 of 4)

Task: `own-journals-reach-2026-12-08`. Frozen before implementation.
Owner's request (2026-12-08): «Иди в своём порядке, делай всё» — the fourth group of the approved list: «кто заполняет — по должностям, в самом журнале; выгрузка в Excel и PDF, включение в „Пришла проверка“; заполнение из Telegram и по QR-коду».

## Why

An own journal lives only on its page in the cabinet. Every employee with access to checklists sees every own journal of their objects, although a temperature log is the cook's and a cleaning log is the cleaner's. The journal cannot be handed over as a file. An inspector who opens «Пришла проверка» does not see it at all. To fill it, a person has to find it in the menu: there is nothing to scan at the fridge and no link to send in Telegram.

## Approach

- Three settings of the sheet (JSON, no schema change): `positionIds` (who fills), `inspector` (shown to inspectors, on unless turned off). Stored sheets without the fields behave as today: everyone fills, inspectors see the journal.
- One builder of the month's table (`own-journal-export.ts`, pure) feeds both files; Excel is written with `exceljs`, PDF with `jsPDF` + `jspdf-autotable` and the journal font, like the other journal files of the product.
- The inspector's portal gets own journals as one more group of its list and a page that shows the same sheet component read-only, month by month.
- The QR code leads to the journal's own page with the fill window (`?fill=1`); the person signs in as usual. The Telegram link is the bot's `/start` with a payload; the bot answers with the same «open in the app» button its reminders already use.

Rejected: a separate permission table per journal (positions cover the request and need no schema); filling without signing in by PIN, as standard journals do (a second fill path for every criterion type; the own journal's rules — conditions, evidence, norms — live in the cabinet's fill window); rendering the inspector's sheets as images of PDF pages (the HTML sheet already is the printed form).

## Acceptance criteria

- AC1 — Who fills. The constructor has «Кто заполняет»: «Все, у кого есть доступ» (default) or chosen positions of the organization. With positions chosen, a person without `journals.manage` whose position is not among them does not get the journal: it is absent from the list of own journals and the «today» card, its page answers 404, a record cannot be created or corrected (404). People with `journals.manage` are not limited. The journal page shows managers who fills. A position that no longer exists is dropped on save. A copy keeps the setting; the change is a step of undo. A reminder of the journal's schedule is not sent to a person the setting excludes.
- AC2 — Excel. `GET /api/journals/own/[id]/export?format=xlsx&month=YYYY-MM` returns a workbook of that month: organization, journal title, period and frequency above a table with the same columns and values as the sheet («Записи строками»: №, date and time, criteria, note when there is one, «Итог, %» when scoring is on, responsible; «По дням месяца»: criteria by days, total and responsible rows). Violations are tinted. Corrections are listed under the table. Access as for reading the journal (area and positions); the tariff feature is not required, as for reading and printing.
- AC3 — PDF. The same address with `format=pdf` returns an A4 file of that month: the header of the sheet (organization, «СИСТЕМА ХАССП», title, started, pages), frequency, the same table, corrections, page numbers on every page; Russian, Uzbek and English letters are printed (journal font). A wide journal and «По дням месяца» are landscape. An unknown format or a malformed month → 400.
- AC4 — «Скачать». The journal page has «Скачать» with «Excel» and «PDF» for the month on the screen, for everyone who can read the journal.
- AC5 — «Пришла проверка». The constructor has the switch «Показывать проверяющим» (on by default; a stored sheet without the field — on). The inspector's portal lists own journals that are not archived and are shown to inspectors (for a link of an object — journals of that object and of all objects) as the group «Свои журналы организации» with the number of records in the period; the totals and the summary PDF include them. A row opens `/inspector/[token]/own/[id]`: the journal's sheets for the months of the period (read-only, no entry row, no actions), a PDF of each month, the period picker. The view is logged like the other pages of the portal. A journal that is hidden, archived, of another organization or of another object → 404.
- AC6 — QR code. People with `journals.manage` have «QR-код» on the journal page: a window with a code that opens the journal with the fill window, «Скачать PNG», «Печать» (a sheet with the journal's title, the code and one line of instruction) and «Скопировать ссылку». A person who is not signed in is taken to the sign-in page and returned to the fill window.
- AC7 — Telegram. The same window shows a link and a code «Открыть в Telegram» when the bot is configured. `/start` with this payload: an employee whose Telegram is linked and who may fill the journal gets a message with the journal's title and the button that opens its fill window in the app; a journal that does not exist, is archived or is not theirs → «журнал не найден»; an unlinked Telegram → the existing hint how to link. Other `/start` payloads (invitation, linking) work as before.
- AC8 — Texts and look. Every new text in `ru.json`, `en.json`, `uz.json` (`npm run i18n:types`); one accent, no box borders beyond grids and fields, both themes, phone.
- AC9 — Proof. `npm run typecheck` and `npm run test:gate` pass; pure logic (who may fill, the month's table for export, the `/start` payload, the inspector's list) has unit tests; in a browser against the local database: positions limit an employee (list, page, API) and not a manager; both files download and contain the month's records; the inspector's portal lists the journal, opens its sheets and hides a journal switched off; the QR window shows the code and the link, an anonymous visitor returns to the fill window after signing in; free tariff. Evidence and a fresh verification are recorded; squash-merge to `master` through a green PR. Deploy note: no schema change, no new environment variable.

## Not in scope

Per-person lists of who fills; filling without signing in (PIN); export of several journals or several months in one file; photos inside files (a file shows «фото: N»); an own journal in the inspector's QR for a single document; changing the reminder texts.

## Implementation outline

1. `src/lib/own-journals.ts`: `positionIds`, `inspector` in the sheet schema; `ownJournalFillAllowed(sheet, viewer)`; `ownJournalForInspector(sheet, pointId)`.
2. `src/lib/own-journals.server.ts`: the viewer's position in `loadOwnJournal` / `listOwnJournals`; positions of the organization for the constructor.
3. `src/lib/own-journal-export.ts` (pure, tested): the month's table for both forms; `own-journal-xlsx.ts`, `own-journal-pdf.ts`; `GET /api/journals/own/[id]/export`.
4. Inspector: own journals in `loadInspectorJournals`; page `/inspector/[token]/own/[id]`; `GET /api/inspector/[token]/own/[id]/pdf`.
5. QR and Telegram: `own-journal-links.ts` (pure, tested); window on the journal page; `/start` payload in the bot.
6. UI of the constructor (who fills, inspectors), journal page («Скачать», «QR-код», who fills), i18n ×3, browser pass, evidence.
