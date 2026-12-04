# КП: индивидуальные цены по количеству объектов — evidence

Verified application commit: `c2cfda3a9478286d2e7da3ed1b63bcfd67ec156e` (branch `claude/happy-hypatia-8qmbzx`, based on master `a6000ac91`; master has not moved since). Trees: `src` `c6bd8d16021b28e6464c28aa825db43729ba70cf`, `prisma` `614ccd773b3226e25e9567756f8fa8a38f7f1c10` (unchanged), `scripts` `b7c78aafcd1014da1b23c84697abeef42db9602e` (unchanged). The follow-up commit adds only this task folder.

Code: 21 files, +1383/−65. No schema or DB change, no new dependency, no new environment variable.

## Commands (fresh, on the verified commit)

| Check | Result | Raw |
|---|---|---|
| `npm run typecheck` | exit 0 | `raw/typecheck.log` |
| `npm run test:gate` (runs `scripts/test-changed.mjs`; escalated itself to the full suite: 88 related test files > 80) | pass=8299, fail=0 | `raw/test-gate.log` |
| `npm run i18n:check` (contract up to date + `src/i18n/*.test.ts`) | 108/108 | `raw/i18n-check.log` |
| Feature tests: `individual`, `design`, `pdf`, `content`, `signatures`, `client-documents`, `api/root/organizations/[id]/proposal/route` | 106/106, 0 skipped | `raw/feature-tests.log` |
| `overflow-check.ts` — real renderer at the input limits | plain words fit (scale 0.36); wide capitals → `ProposalOverflowError` | `raw/overflow-check.log` |
| `dialog-check.cjs` — Playwright on a local dev server | row error blocks PDF; PDF downloads, 1 page A4 | `raw/dialog-check.log` |

## AC1 — Pricing model: PASS

`src/lib/proposal/individual.ts` is pure and client-safe: `individualDraftError` (empty, 1–6 rows, first row from 1, strictly increasing starts ≤ 9 999, integer prices 1…1 000 000), `normalizeIndividual` (cycle month|year, month by default), `tierRangeLabel` («1–49», «50–99», «100–149», «150 и более»), `tierDiscountPercent` (round((1 − price ÷ base) × 100); null when the price is not below the base or rounds to 0 %). Tests: `src/lib/proposal/individual.test.ts` — owner example 4 990 → 54/64/70/74 %, 3 990 → 42/55/62/67 %; valid limits 1 and 1 000 000; every invalid case.

## AC2 — KP content: PASS

`src/lib/proposal/design.ts` with `individual`: `price.individual` {columns «Объектов · Обычная цена · Ваша цена · Скидка», rows {range, struck base or null, price, discount}}, note «Цена за один объект в месяц при оплате помесячно|за год, без НДС; зависит от общего количества объектов в сети…», no promo note, no `wesetup.ru/pricing` in the disclaimer, `comparison.priceRow` null; promo dropped in `normalizeProposalVars`. Without `individual` the old table is unchanged. No «бланк» and no «ниже не…» wording in human-facing text. Tests: `design.test.ts` (individual prices, price not below list price, promo/public price list replaced, unchanged without individual), `individual.test.ts`.

## AC3 — Texts: PASS (wording ruling)

Default intro by sphere (`proposalAboutDefault`): food — «В WeSetup вы контролируете работу производства и офиса в одном месте: журналы ХАССП и СанПиН, документы и выполнение задач. Сотрудники отмечают сделанное с телефона, а руководитель видит, что и где не выполнено.»; non-food without «производства»/«ХАССП». Second sentence: «Для вашей сети мы подготовили индивидуальные цены — они зависят от количества объектов.» (one row: «…индивидуальную цену.»), otherwise «Стоимость, состав тарифа и порядок подключения приведены ниже.». A custom intro is used as typed (spaces collapsed, ≤ 400). Premium: «Что входит в «Премиум»» with the owner's six points or the custom list (≤ 7 × 160); Standard/VIP keep the comparison table. Mailing, `/kp/<token>` and the ROOT mailing preview never set `plan`, so they keep the comparison table and change only in the intro.

Ruling: the intro and the first list item («Полностью электронная ППК…») are worded differently from the spec's draft text (spec: «WeSetup помогает контролировать всю работу…», «Электронная ППК…»). The owner was promised «ваши тексты, переписанные простыми словами» and never saw the draft; «помогает» is the same filler as the «позволяет обеспечивать» he asked to replace, «Полностью» is his own word. Both texts are editable in the dialog. Tests: `individual.test.ts` (food/non-food, six points, limits), `design.test.ts` («Что входит», intro by sphere or as edited).

## AC4 — One A4 page: PASS

`src/lib/proposal/pdf.ts`: struck list price (`price-strike` inside the `price-base` box), price in indigo, discount; the Premium checklist flows under the timeline when long (`wideFrom`); `MIN_SCALE` 0.2; overflow throws `ProposalOverflowError` with «КП не помещается на один лист A4 — сократите вступление или список «Что входит»». Both routes map it to HTTP 422; on send no mail and no audit entry. Tests: `pdf.test.ts` — owner case (4 strikes on the list price, checklist, long name and addressee), price not below list price plus a 1 000 000 ₽ row (no strike, no overlapping cells), worst case at the limits (6 rows, 7 × 160, 400-char intro, 80-char name; Premium, Standard, VIP; restaurant and beauty), every box inside the margins, QR ≥ 15 mm; `route.test.ts` — 422 for preview and send. `raw/overflow-check.log` — a page that cannot fit raises the typed error on the real renderer.

Renders: `raw/owner-premium.png` (scale 0.88), `raw/owner-standard.png`, `raw/worst-premium.png`, `raw/dialog-download.png` (PDF downloaded through the dialog).

## AC5 — Dialog and API: PASS

`src/components/root/client-documents-panel.tsx`: switch «Индивидуальные цены по количеству объектов»; «С какой обычной ценой сравнить» (помесячно / за год) with «Обычная цена: 4 990 ₽ за объект в месяц»; rows «Объектов от / Цена за объект, ₽» with live discount, «Добавить строку», remove (first row fixed at 1); inline error blocks «Скачать PDF» and «Отправить КП»; promo select disabled with «С индивидуальными ценами промокод не применяется.»; editable intro and, for Premium, «Что входит в «Премиум»»; «Вернуть текст по умолчанию». Draft → body in `proposalRequestBody` (`src/lib/client-documents.ts`), used for both PDF and send. `clientProposalSchema`: `individual`, `about`, `included` with Russian messages; server ignores `promoCode` with individual prices (`proposalPromoCode`); send audit records `individual`. Tests: `client-documents.test.ts`, `route.test.ts`. Screens: `raw/dialog-light.png`, `raw/dialog-light-error.png`, `raw/dialog-dark.png`; `raw/dialog-check.log`.

## AC6 — Translations and design rules: PASS

23 new strings under `rootClientDocuments.proposal` in `ru`, `en`, `uz`, added in the same commits; `message-contract.d.ts` regenerated with `npm run i18n:types`; `npm run i18n:check` 108/108. The editor is a soft tile `bg-[var(--app-veil)]` without a border; borders only on form fields; single accent `#5566f6` (segmented control, focus rings); no glow or gradients; light and dark screenshots readable.

## AC7 — Checks and delivery: PASS at verification time

Typecheck and the targeted gate (escalated to the full suite) pass on the verified commit; no skipped or disabled tests and no baseline edits in the diff. Fresh whole-branch review: no Critical; Important items resolved (wording ruling, these artifacts); minors deferred and listed in the PR. Delivery: push, PR into `master`, squash merge after this verdict — no pull-request workflow matches these paths, the master push runs the CI gate and the deploy.

## Rulings (task ledger)

- Price cap aligned to the spec's 1…1 000 000 ₽ (the plan said 999 999).
- Intro / first Premium item wording (see AC3).
- Checklist continues at full width under the timeline when long; `MIN_SCALE` 0.3 → 0.2; individual table rows 7 mm.
- Promo and the site-wide promotion note are dropped with individual prices; a price not below the list price shows «—» without a strike.
- The intro or list left at the default is sent as null; the server holds the default texts.
- «Что входит» textarea 11 rows so the default list is visible.
- Visual check on a local Postgres and a dev server with a minimal environment, not `.env.shared`.
