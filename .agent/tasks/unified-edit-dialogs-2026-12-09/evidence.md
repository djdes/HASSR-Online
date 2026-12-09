# Evidence: one window per action (2026-12-09)

Base: `origin/master` 197fa034e. The work was replayed onto master twice; the second time
master's #466 (room QR posters on «Помещения» and the object page) conflicted in
`settings/areas/page.tsx` and was merged keeping both: master's room-poster QR and the
full room card.

## AC1 Commission from staff — PASS
- `src/components/staff/staff-page-client.tsx`: the «Комиссия» column gets no
  `onAddPosition` (no «+ Должность») and no rename pencil; «Добавить» and the quick «+»
  open `CommissionDialog` (`setDlg({ kind: "commission" })`); the generic add-employee
  flow gets `addFlowPositions` without commission positions; the selection bar's
  «Изменить» on a commission member opens the employee card.
- `src/app/(dashboard)/settings/users/page.tsx` passes the enabled commission journals
  (`finished_product`, `perishable_rejection`); `CommissionDialog` shows a switch when
  both are on (`data-commission-journal-switch`).
- Browser (local app, demo org + commission position): `raw/shots/07-staff.png` — the
  column has no «+ Должность» (2 such buttons on the page, both in other columns);
  `raw/shots/08-staff-commission-dialog.png` — «Сторонняя бракеражная комиссия» with
  «Добавить из сотрудников» / «Новый человек»; switching to «Скоропортящаяся продукция»
  loads that journal's window («Бракеражная комиссия скоропорта…»).
- Tests: `commission-role-localization.test.ts` 4/4, `finished-product-dialogs.test.ts`
  5/5, `unified-edit-dialogs.test.ts` test 1; `point-wizard.test.ts` 7/7.

## AC2 Areas page = full room window — PASS
- `/settings/areas`: a workshop with its mirror room (`pickMirrorRoom`, unit-tested in
  `area-building.test.ts`) gets `AreaRoomEditButton` → `RoomEditorDialog`; creating a
  workshop (`AreaCreateButton`, `POST /api/areas` now also returns `room`) opens that card.
  Loose workshops keep `AreaDialog`.
- Browser: 5 pencils on the page; `raw/shots/06-areas-room-editor.png` shows the full card
  with the cleaner set earlier in the object wizard (same data, same window).

## AC3 Object page: 6 blocks — PASS
- `settings/buildings/[id]/page.tsx`: no UV block; lamps in «Оборудование» with model and
  resource meter (`data-point-lamp`); QR block `number={6}`. Guide texts updated ru/en/uz.
- Browser: `raw/shots/05-object-page-full.png` (blocks 1–6, `[data-testid="uv"]` count 0),
  `raw/shots/09-equipment-with-lamp.png` (lamp «УФ-лампа · Мойка · Модель: ДБ-30», 400 h
  left, warning).

## AC4 Detailed setup while creating an object — PASS
- `RoomEditorDialog` and `EquipmentDialog` got a draft mode (`onDraft`): same window,
  same validation, values go back to the wizard instead of the API; the room name is
  locked in the draft (the wizard finds the room by it).
- `point-wizard-client.tsx`: a settings icon on each selected room (typical and own, not
  in copy mode) and on each planned unit in the summary; `create()` posts rooms (kind
  from the draft), PATCHes each configured room with its draft
  (`/api/settings/rooms/:id`), posts equipment from drafts with the chosen room.
  `settings/buildings/new/page.tsx` loads staff for «Кто убирает / проверяет» and
  «Кто заполняет по QR» (QR fillers limited to people who can work on the new object when
  journals are kept per object).
- Browser run (`raw/e2e-wizard.cjs`): 5 room icons; the room card opens with the name
  locked; cleaner «Петрова Н.А.» saved → «настроено»; 2 unit icons; unit renamed to
  «Холодильник для мяса», serial «SN-42»; object created. Database after creation
  (`raw/db-after-wizard.txt`): «Горячий цех» cleaner Петрова Н.А.; «Холодильник для
  мяса» refrigerator SN-42, norm 2…6 °C, in «Холодный цех». Screenshots
  `raw/shots/01-wizard-rooms.png`, `02-wizard-room-editor.png`, `04-wizard-summary.png`.

## AC5 Audit — PASS
- `audit.md`: 6 fixes (F1–F6) and 13 recorded exceptions/follow-ups (E1–E13) with reasons.
- F4: «Объекты» list card and the object page share `PointHeadDialog`; F3: adding a room
  on the object page opens its card.

## AC6 Quality — see `evidence.json` for command results
- i18n: all new/changed strings in ru/en/uz; overlays of changed keys dropped;
  `npm run i18n:types` regenerated; `extra-locales.test.ts` 4/4.
- `npm run typecheck`: exit 0 (`raw/typecheck.txt`).
- ESLint on all changed files: 0 errors, 0 warnings (after removing unused imports).
- Targeted tests (`raw/targeted-tests.txt`): extra-locales 4/4, unified-edit-dialogs 5/5,
  area-building 11/11, climate-room-membership 9/9, room-kinds 3/3, section-jumps 3/3.
- Full suite (pre-commit gate escalated to `mode=full`): **8849 pass, 0 fail**
  (`raw/precommit-gate-run2.txt`). The first run (`raw/precommit-gate-run1-master-blank-word.txt`)
  had 1 failure, `no-blank-word.test.ts`. That failure came from master's SEO commit #465,
  not from this change, and master fixed it in #467 before the second run.
- Design: new controls reuse the neighbouring icon-button classes (no new borders, the
  single accent for the «configured» state).

## After merging master d785b6d35 (#468)
- `npm run typecheck`: exit 0; `npm run test:gate` (escalated to full): **8853 pass, 0 fail**
  (`raw/typecheck-after-master-merge.txt`, `raw/test-gate-after-master-merge.txt`).
- The full run rewrites PDFs in `.agent/tasks/english-version-1375e736/raw/`; they are
  restored to master's version and are not part of this change.

## Known limitations
- A workshop that has a room no longer edits its description or object from
  `/settings/areas` (audit E9).
- Drafts live in the wizard's memory: leaving the page before «Создать объект» drops them.
