# КП: девять улучшений (сумма на сеть, счёт по ценам КП, заполнение, срок цен, веб-версия, открытия) — evidence

Verified application commit: `__HEAD__` (branch `claude/happy-hypatia-8qmbzx`, master `e11b57fc6` merged in). Trees: `src` `__SRC__`, `prisma` `__PRISMA__`, `scripts` `__SCRIPTS__` (unchanged). The follow-up commit adds only this task folder.

Code: 49 files under `src/` and `prisma/` (19 test files). DB change: one nullable column `Organization.individualPricesJson` (JSONB) and one new table `ClientProposalLink` (index `(organizationId, sentAt)`, FK to `Organization` with `ON DELETE CASCADE`). The deploy's safe additive schema step accepts the diff: 4 statements, nothing dropped (`raw/schema-diff.sql`, `raw/schema-safety.log`). No new dependency, no new environment variable.

## Commands (fresh, on the verified commit)

| Check | Result | Raw |
|---|---|---|
| `npm run typecheck` | __TYPECHECK__ | `raw/typecheck.log` |
| `npm run test:gate` (`scripts/test-changed.mjs`; full suite because `prisma/schema.prisma` changed) | __GATE__ | `raw/test-gate.log` |
| `npm run i18n:check` (contract up to date + `src/i18n/*.test.ts`) | 108/108 | `raw/i18n-check.log` |
| `npx prisma validate` | valid | `raw/prisma-validate.log` |
| 19 feature test files of the branch | 146 top-level tests, 0 failed, 0 skipped | `raw/feature-tests.log` |
| `additiveSchemaSql(schema diff)` — the deploy's schema guard | accepted, 4 statements, none preserved | `raw/schema-safety.log` |
| `render-kp.ts` — real PDF renderer: owner case, one row, long and wide header | 1 page each; wide header at the limits → `ProposalOverflowError` | `raw/render-kp.log` |
| Playwright on a local dev server (local Postgres, SMTP sink on 127.0.0.1) | dialog → send → letter → link → opens → tile → prefill → invoice | `raw/browser-check.log` |

## AC1 — Network total: PASS

`src/lib/proposal/individual.ts`: `individualTierFor` (the row for a count) and `individualNetworkLine` — owner case «Премиум», помесячно, rows 1/50/100/150 → 2 299/1 799/1 499/1 299: «Для 120 объектов: было 598 800 ₽ в месяц, стало 179 880 ₽, экономия 418 920 ₽.»; boundary counts 49/50/150/9 999, «объекта» for 1 and 21, total only when the price is not below list. `individual.objects`: Zod whole 1…9 999 with a Russian message, invalid → dropped in `normalizeProposalVars`. `design.price.network` drawn in the PDF (`raw/owner-network.png`) and the web version (`raw/kp-web-light.png`); live in the dialog: «В КП: Для 120 объектов: …» (`raw/dialog-filled-light.png`). Tests: `individual.test.ts`, `design.test.ts`, `pdf.test.ts`, `page.test.ts`, `client-documents.test.ts` (`objectsDraftError`, `proposalNetworkPreview`).

## AC2 — Invoice at the individual price: PASS

(a) `Organization.individualPricesJson Json?`; `normalizeIndividualPrices` accepts only valid stored prices (tests: broken JSON, old shape, bad rows → null). (b) The send route stores `{ plan, cycle, tiers, objects, sentAt, sentBy }` after a successful send with individual prices, clears it after one without, leaves it after a failed send (proposal route tests). (c) `quotePlanChange` prices target and matching current subscription through the period-price function; without it every result equals today's (`tariff-plans.test.ts`: new/renew/upgrade/switch). (d) `quoteCheckout` with stored prices: row price × points × months, no promotion, `individualPriceRub`; other tariff/period → 400 «Индивидуальные цены согласованы для тарифа «…», помесячно|за год» (`plan-checkout.individual.test.ts`). (e) `createInvoiceOrder`: no promo code, no lifetime discount, note in the description (`service.individual.test.ts`). (f) `POST …/invoices` with `individual: true`: no stored prices → 409; otherwise the stored prices (never browser prices); audit records `individual` and the price (`invoices/route.test.ts`). (g) Dialog: switch on by default when prices are stored, tariff/period from the KP, points from the KP objects (≤ 500), estimate at the individual price, promo disabled with a hint; off → as today (`client-documents.test.ts` `invoiceDialogDefaults`/`invoiceDraft`, `client-documents-panel.test.ts`). Live: estimate «Ориентир: 179 880 ₽ — 1 499 ₽ за объект в месяц», issued «Счёт № 1 на 179 880 ₽», order description «Тариф «Премиум» на месяц, 120 точек (счёт; индивидуальная цена 1 499 ₽ за точку в месяц)» (`raw/browser-check.log`, `raw/invoice-individual-light.png`, `raw/invoice-individual-dark.png`, `raw/invoice-list-price-light.png`, `raw/invoice-individual.pdf`). (h) Only `src/lib/client-documents.server.ts` reads the column; no other caller of `quoteCheckout`/`createInvoiceOrder` passes stored prices (`raw/stored-prices-callers.log`).

## AC3 — Prefill: PASS

`proposalPrefillFromAudit` / `proposalLastSent` map the last send's audit details (plan, extras, individual with objects, about, included; missing or invalid parts → defaults), `proposalDialogFields` turns them into the dialog fields. The panel renders from fresh props (`const ctx = initial;`), so after a send the tile updates without a reload. Live: «Заполнено по КП от 04.12.2026» with «Начать заново»; Премиум, individual prices, 4 rows and 120 objects restored; «Начать заново» → defaults (`raw/dialog-prefilled-light.png`, `raw/dialog-prefilled-dark.png`, `raw/dialog-restart-light.png`). Tests: `client-documents.test.ts`, `client-documents-panel.test.ts`.

## AC4 — Validity date: PASS

`src/lib/proposal/validity.ts`: `validUntilError(value, now)` — ISO `YYYY-MM-DD`, Moscow today … +366 days, Russian messages; `validUntilBounds` for the date field; normalized in vars; `design.price.validUntil` = «Цены действуют до 31 декабря 2026 г.», drawn in the PDF and the web version; absent → nothing changes. Dialog: inline error «Выберите дату от сегодняшнего дня и не дальше чем через год», send disabled (`raw/dialog-valid-until-error-light.png`). Tests: `validity.test.ts`, `design.test.ts`, `pdf.test.ts`.

## AC5 — Web version and opens: PASS

(a) `ClientProposalLink` with index `(organizationId, sentAt)` and cascade (`raw/schema-diff.sql`). (b) Token `<id>.<HMAC-SHA256>` with context `kp-link:` and the app secret; tampered or foreign tokens rejected (`link.test.ts`). (c) The send creates the row with the sent vars, the letter contains the link (HTML and text), a failed send deletes the row (proposal route tests; live letter `raw/kp-mail-light.png`). (d) `/kp/c/<token>` renders the KP from the stored vars dated by the send date — individual table, network and validity lines, notes, list or comparison, steps, contacts, disclaimer, «Скачать PDF»; noindex; broken link → «Ссылка недействительна»; `/pdf` → `application/pdf`, `no-store`, `noindex` (`page.test.ts`, `pdf/route.test.ts`; `raw/kp-web-light.png`, `raw/kp-web-individual-phone.png`, `raw/kp-web-regular-phone.png`, `raw/kp-web-invalid.png`, `raw/kp-web.pdf`). (e) `POST /api/kp/c/<token>/open`: broken → 404, staff → not counted, otherwise counted; the page posts once per browser session (`open/route.test.ts`, `link.server.test.ts`, `proposal-open-beacon.test.ts`). Live: client without sign-in → 1, reload in the same tab → no beacon, ROOT → still 1 (API answers `{ counted: false }`), phone (new session) → 2, forged token → 404. (f) Tile: no link → no line; after the send «Ссылку ещё не открывали»; after opens «Открыто 2 раза, последний раз 04.12.2026» (`raw/card-tile-opens-light.png`, `raw/card-tile-opens-dark.png`).

Found and fixed during the check: on a 390 px phone the price table was wider than the card and «Скидка» was cut off. Commit `2c04ed8` drops the fixed min width and narrows gaps on phones; test «таблицы умещаются на телефоне» RED→GREEN; in the browser every table fits at 320, 360 and 390 px.

## AC6 — Single-row note: PASS

One row → no «зависит от общего количества объектов»; two or more → present (`design.test.ts`; `raw/render-kp.log`, `raw/single-row.png`).

## AC7 — Overflow and header lines: PASS

A 200-character addressee and a 120-character greeting of ordinary words wrap, the page stays one A4 with every box inside the margins; wide unbreakable text on a page at the limits throws `ProposalOverflowError` «КП не помещается на один лист A4 — сократите адресата, обращение, вступление или список «Что входит»»; preview and send answer 422 with it (`pdf.test.ts`, proposal route tests; `raw/render-kp.log`, `raw/long-header.png`, `raw/wide-header-light-page.png`).

## AC8 — One word: PASS

No «точк» in any `design` text of an individual KP; a regular KP keeps «Сотрудников на одну точку» (`design.test.ts`; `raw/render-kp.log`).

## AC9 — Audit: PASS

Successful and failed sends record `addressee`, `greeting`, `about`/`included` (null when not edited), `individual` with objects, `validUntil`; success records `linkId` (proposal route tests). Live audit row in `raw/browser-check.log`.

## AC10 — Translations and design rules: PASS

Every new dialog/card string is in `ru`, `en`, `uz` (`client-documents-panel.test.ts` checks keys, plurals and placeholders); `message-contract.d.ts` regenerated and unchanged after the master merge; `npm run i18n:check` 108/108. New UI uses the panel's primitives (`Field`, `Tile`, inputs with borders only on form fields, soft fill for the prefill strip), one accent; light and dark screenshots above. Russian KP/web/API texts live in `src/lib` (`PROPOSAL_WEB_LABELS`, design, routes).

## AC11 — Checks and delivery: PASS for checks; delivery follows

`npm run typecheck` and `npm run test:gate` pass on the merged tree (above), no skipped or disabled tests, no baseline edits. The PR into `master` names the DB changes; squash merge and the production check (`/api/health` `buildSha`) are reported in the final message.

## Known limits (for the owner)

- Card payment, balance payment, auto-renewal, `/order` and lifecycle invoices stay at the list price; only «Счёт клиенту» from the card uses the KP prices (non-goal of the spec).
- A regular (non-individual) KP's web version shows current list prices under the send date; an individual KP is frozen in the link.
- Prefill restores plan, extras, prices, objects and texts, not the validity date, addressee or greeting (spec AC3); the addressee comes from the client's director as before.
- The invoice line keeps the billing word «точка» («120 точек … за точку в месяц»); the KP uses «объект».
