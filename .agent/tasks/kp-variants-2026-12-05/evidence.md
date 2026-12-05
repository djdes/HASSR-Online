# КП: три новых варианта листа («Коротко», «Вопросы и ответы», «Письмо») с выбором в окне — evidence

Verified application commit: `cfc63538a` (branch `claude/kp-variants-179647407611811`, master `1b9846525` — not moved since the branch started). `npm run i18n:check` ran on `f1439a364`, which adds only task files (same `src` tree). Trees: `src` `6ec55ba89eaa572d9f2d1fa7f0a9a10205bac57e`, `prisma` `71418b89ec9be057345b85cb8f632acd77cf7780` (unchanged), `scripts` `b7c78aafcd1014da1b23c84697abeef42db9602e` (unchanged).

Code: 38 files under `src/` (14 test files). No DB change: the variant lives in `ClientProposalLink.vars` (JSON) and in the audit details. No new dependency, no new environment variable. «Подробно», the mailing, `/root/proposals`, `/kp/<token>` and the email HTML are untouched.

## Commands (fresh, on the verified commit)

| Check | Result | Raw |
|---|---|---|
| `npm run typecheck` | exit 0 | `raw/typecheck.log` |
| `npm run test:gate` (`scripts/test-changed.mjs`) | full suite (105 related test files > 80): pass=8546, fail=0 | `raw/test-gate.log` |
| `npm run i18n:check` | contract up to date, 108/108 | `raw/i18n-check.log` |
| The 14 test files of the branch | 201 tests, 0 failed, 0 skipped | `raw/feature-tests.log` |
| Price checks of the PDF text against mutants (`raw/price-check-mutants.log`) | 2/2 killed (FAQ total drawn as «—», letter without its first price line); real code 3/3 | `raw/price-check-mutants.log` |
| `render-kp.ts` — the real PDF renderer: regular, network, the window's worst case and a salon for every layout | 16 PDFs, 1 page each; scales short 1/1/0.87/1, faq 0.92/0.95/0.78/0.86, letter 1/1/0.86/1; «Подробно» 0.88/0.8/0.37/0.88 as before | `raw/render-kp.log`, `raw/*-regular.pdf`, `raw/*-network.pdf`, PNGs |
| Salon sheets, text of the PDF | «ХАССП» only in the brand tagline (2 = 2), «4282» 0, «холодильник» 0 | `raw/salon-honesty.log` |
| Playwright on a local dev server (local Postgres, SMTP sink on 127.0.0.1) — `dialog-check.cjs` | dropdown → fields → PDF of each variant → send three variants → audit → stored vars → web page (desktop, phone) → prefill → «Начать заново». Ran on `33c04c56c` (before the review fix); the fix changes only two sheet texts (one-word post split, greeting ending), pinned by unit tests, and the live inputs («Генеральному директору …», «Уважаемая …!») give the same text | `raw/dialog-check.log`, `raw/dialog-*.png`, `raw/dialog-*.pdf`, `raw/kp-web-*.png` |

## AC1 — Layout in the model: PASS

`src/lib/proposal/layouts.ts`: `PROPOSAL_LAYOUTS = ["detailed","short","faq","letter"]`, `isProposalLayout`. `normalizeProposalVars` keeps `short|faq|letter` and drops `detailed`, absent and garbage, so a «Подробно» KP stores the same vars as before (`layouts.test.ts`). `buildProposalContent` sets `layout` (default `detailed`) and `sheet` (`null` for «Подробно», the matching kind otherwise) (`content.test.ts` «по умолчанию «Подробно» и без отдельного листа — как раньше», «выбранный вариант даёт свой лист»). Existing content, design, individual, PDF and signature tests: no test body changed (the diff adds tests and one import), all pass.

## AC2 — Numbers in design: PASS

`design.price.month.totalRub`/`year.totalRub` are the numbers behind `month.total`/`year.total`, promo included (`design.test.ts` «price amounts as numbers…»). `individualNetworkTotals` → `{ objects, beforeRub, afterRub }`, null without valid objects or individual prices (`individual.test.ts` «network totals…»); `design.price.networkTotals` matches `design.price.network` (`design.test.ts` «network totals as numbers…»). `individualNetworkLine` tests unchanged and green.

## AC3 — «Коротко» sheet: PASS

`src/lib/proposal/sheets.ts` (`buildProposalSheet` → `buildShort`); `sheets.test.ts`: regular «Стандарт» with saving; owner's network «Премиум», 120 objects, rows 1/50/100/150 → amount «1 499 ₽», current step «100–149 объектов», «Вся сеть — 179 880 ₽ в месяц вместо 598 800 ₽, экономия 418 920 ₽.»; plural of objects and yearly cycle; without objects «от 1 299 ₽», no network sentence, no current step; a single row — no «от», no ladder; prices that do not fall — neutral caption; network not below list — total without «экономия»; promo — the design's discount note and the code line; non-food — «СанПиН» without «ХАССП»; no company — plain kicker. Ladder tiles carry the noun («1–49 объектов», «2–4 объекта», «150 и более объектов»).

## AC4 — «Вопросы и ответы» sheet: PASS

`buildFaq`; `sheets.test.ts`: restaurant — six questions with checked answers (legal answer with СанПиН 2.3/2.4.4282-26), the price table with `POINTS_DISCOUNT_LINE`, four steps; salon and pool — the poster scenario with the sphere's `poster.place`/`entry`, the install answer, no «холодильник», no «4282»; network — the ladder, the network sentence and the per-object note; steps with invoiceReady on and off. A greeting typed without an ending gets «!», so it does not run into the intro («Добрый день, Анна Сергеевна! Мы собрали…»; found by the final review, test «faq: a greeting typed without an ending gets «!»…» RED→GREEN).

## AC5 — «Письмо» sheet: PASS

`buildLetter`, `letterAddressBlock`; `sheets.test.ts`: address block «Генеральному директору» / «ООО «БФС»» / «Куликовой Виктории Викторовне», no split, company already inside, neither; a one-word post — the window's ЕГРЮЛ default «Директору …» / «Руководителю …» — a capitalised post and a double surname split the same way, a bare name stays one line (found by the final review, test «letter address block: a one-word post…» RED→GREEN); three paragraphs per scenario and food flag; regular price with «около N ₽ в день» (`round(year.totalRub/365)`); network — range ascending, single price, objects with and without falling prices, yearly cycle, no saving; the first paragraph says «вашей сети», never «точки»; P.S. by mode; closing for PDF («… по QR-коду ниже») vs web («… по кнопке ниже»).

## AC6 — Honesty sweep: PASS

`sheets.test.ts` «honesty sweep»: every layout × every sphere × regular/network — no «бланк»; network sheets have no «точк», regular sheets mention «точк»; non-food sheets have no «ХАССП», «4282», «холодильник»; every price string of a regular sheet is one of the `design.price` strings, except the letter's per-day amount. In the rendered salon PDFs «ХАССП» appears only in the brand tagline «Ваш электронный ХАССП» of the letterhead and footer (same on every document and on «Подробно»; ruling Task 4) — `raw/salon-honesty.log`.

## AC7 — PDFs: PASS

`pdf-sheet.ts` (`PdfSheet`, `fitProposalSheet`, shared header/footer/QR, ladder tiles, sender block, disclaimer), `pdf-short.ts`, `pdf-faq.ts`, `pdf-letter.ts`; `pdf.ts` dispatches by `content.layout`, «Подробно» keeps its own renderer. `pdf-variants.test.ts` for each layout: all spheres with an 80-char name, a promo with a term and both extras — one page, every box inside the margins, flowing content above the bottom zone, QR ≥ 15 mm with module ≥ 0.5 mm, QR URL = `design.contact.qrUrl`; the window's worst case («Премиум», 6 rows, 120 objects, validity date, both extras, addressee 200 chars, greeting 120 chars, name 80 chars) — one page; text of the PDF: headline and price (short), the six questions and the table prices (faq), greeting, first paragraph and the main price line (letter) — the price checks fail on a mutant that drops the price (`raw/price-check-mutants.log`); non-food — no ХАССП/холодильник/4282 apart from the tagline; the dispatcher draws the layout and refuses a mismatched content. `pdf-sheet.test.ts`: nothing fits even at the smallest step → `ProposalOverflowError` (the same class and message as «Подробно», 422 in the API). Rendered PDFs and PNGs of regular and network for each layout, plus the worst cases, inspected visually (`raw/short-*.png`, `raw/faq-*.png`, `raw/letter-*.png`).

## AC8 — Web version: PASS

`src/app/kp/c/[token]/page.tsx` renders `ProposalLayoutView` when the stored vars carry a variant, otherwise `ProposalDesignView` as before (`page.test.ts` «вариант КП из сохранённых переменных…»). `src/components/proposal/proposal-layout-views.tsx`: the sheet's texts, the CTA «Попробовать бесплатно» to `qrUrl`, «Скачать PDF» to the token PDF, the disclaimer; tests for each layout regular and network (`proposal-layout-views.test.ts`). Live: each sent variant opens as `kp-layout-<kind>` with no classic view, CTA `https://wesetup.ru/dlya-kafe`, no horizontal overflow on an iPhone 13 (`raw/kp-web-short.png`, `raw/kp-web-faq.png`, `raw/kp-web-letter.png` and `-phone.png`).

## AC9 — Window: PASS

`client-documents-panel.tsx`: «Вариант КП» above «Тариф», four options with the hint of the chosen one; fields by variant — «Коротко» without greeting, intro and «Что входит» only for «Подробно», «Дополнительные услуги в КП» for the new variants; hidden fields are not validated (`includedError` only for «Подробно») and go as null (`proposalRequestBody`). `clientProposalSchema.layout` defaults to `detailed` and rejects other values. Tests: `client-documents.test.ts` (schema, body, prefill), `client-documents-panel.test.ts` (source guard: dropdown, hint, visibility, prefill and «Начать заново»), proposal route tests (send and preview carry `layout` to `sendClientProposal`/`renderClientProposal`; unknown → 400), `client-documents.server.test.ts` (layout in the PDF vars and the stored link vars; no variant → none). Live: options and hints, field counts per variant, PDF of each variant from the window (1 page, its marker), reopen → «Письмо», «Начать заново» → «Подробно» (`raw/dialog-check.log`; `raw/dialog-{detailed,short,faq,letter}-light.png`, `raw/dialog-{short,letter}-dark.png`, `raw/dialog-prefilled-letter-light.png`).

## AC10 — Audit and prefill: PASS

The send route writes `layout` to the details of successful and failed sends (route test «вариант КП из окна доходит до отправки и пишется в аудит — и удачной, и неудачной»; a send without a variant records `detailed`). `proposalPrefillFromAudit` returns it; missing or unknown → `detailed` (`client-documents.test.ts`). Live audit rows: short/faq/letter, greeting null only for «Коротко», intro null for all three; stored `vars.layout` matches (`raw/dialog-check.log`).

## AC11 — Translations and design rules: PASS

New window strings (`proposal.layout`, `layouts.*`, `layoutHints.*`, `extrasOther`) in `ru`, `en`, `uz` (panel test «варианты КП — тексты во всех словарях»); `message-contract.d.ts` regenerated; `npm run i18n:check` contract up to date, 108/108. The select uses the panel's `INPUT` style and `Field` with a hint; one accent; light and dark screenshots above. Russian KP texts live in `src/lib/proposal` (`sheets.ts`, `PROPOSAL_WEB_LABELS`).

## AC12 — Checks and delivery: PASS

`npm run typecheck` exit 0 and `npm run test:gate` full suite (105 related test files > 80): pass=8546, fail=0 on `cfc63538a`; no skipped or disabled tests. PR djdes/HASSR-Online#433 into `master` (no DB change); squash merge, the deploy and the PDFs sent in the chat are reported in the final message.

## Final review (fresh reviewer, whole branch)

Critical: none. Verdict «ready to merge with fixes». What was done with the rest:

- **Important — «Письмо»: the address block was not split for a one-word post.** The window fills the addressee from ЕГРЮЛ: «ДИРЕКТОР» → «Директору …», no post → «Руководителю …»; the guard treated the capitalised post as part of the name, so the block read «Директору Куликовой Виктории Викторовне» / «ООО «БФС»». Fixed in `cfc6353`: the name is up to three trailing capitalised words, everything left of it is the post; a double surname («Римскому-Корсакову») counts as one name word. Test RED→GREEN.
- **Re-graded to Important and fixed — FAQ intro without an ending.** A greeting typed without «!» ran into the next sentence of a client-facing sheet («Добрый день, Анна Сергеевна Мы собрали…»). Fixed in `cfc6353`: `greetingLead` adds «!» (a trailing comma or dash is replaced). Test RED→GREEN.
- **Test gap closed — AC7 main price in the PDF text** for «Вопросы и ответы» and «Письмо» (was only «Коротко»); both checks fail on a mutant that drops the price.
- **Deferred for the owner (minor):** FAQ PDF shows the validity date in the small grey note line; fixed labels («Шаг N», «С уважением,», «P.S.») have two sources with the same text; the window description and the default email text describe «Подробно»; the «Подробно» hint ends with «— как сейчас»; a regular Премиум/ВИП sheet with both extras is checked by hand (reviewer stress renders: 3 layouts × 16 spheres × 3 extreme cases, always one page, smallest scale 0.73), not by a test.
- **Rulings on what the reviewer declined to judge:** «Другое» stays food (as in «Подробно»); the brand tagline stays (owner's decision); web views keep the classic view's wrapping; the discount note, the context date of the attachment and the overflow message are existing behaviour (the overflow is unreachable from the window); sender lines and the dry-pass frame are covered by the stress renders and the frame tests.

## Known limits (for the owner)

- The mailing, `/root/proposals`, the mailing's web version `/kp/<token>` and the email HTML stay «Подробно» (non-goal of the spec).
- The window description and the default email text («стоимость, что входит в тариф и как начать») are written for «Подробно»; for «Письмо» or «Вопросы и ответы» the email text may need a word changed before sending.
- In the «Вопросы и ответы» PDF «Цены действуют до …» stands in the small grey line under the prices («Коротко» and «Письмо» show it more visibly; the web version shows it in bold).
- The next KP for the same client opens with the variant of the last one; «Начать заново» returns «Подробно».
- On a phone a very long unbroken e-mail or a 7-digit ladder price can make the web page scroll sideways — the same as the classic web version.
- The sphere «Другое» counts as food: its sheets mention ХАССП and СанПиН 2.3/2.4.4282-26, as «Подробно» does.
