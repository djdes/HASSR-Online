# КП: индивидуальные цены и новые тексты — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the ROOT org-card «КП для …» dialog, let the admin set per-object prices by number of objects (list price struck through, new price and discount shown), edit the intro and the «Что входит в «Премиум»» list, and keep the KP on one A4 page.

**Architecture:** A new pure, client-safe module `src/lib/proposal/individual.ts` owns the tier model, labels, discount math, default texts and limits. `design.ts` turns the new optional `ProposalVars` fields into page data (`price.individual`, `included`, nullable `comparison.priceRow`, lead from `about`); `pdf.ts` draws them inside the existing "measure, then draw" auto-density and throws a typed overflow error. The API schema, server glue and the dialog pass the fields through; the dialog reuses the module for live validation and discounts.

**Tech Stack:** Next.js 16 / React 19 client component, next-intl, Zod 4, jsPDF (brand-docs kit), node:test via tsx.

**Spec:** `.agent/tasks/kp-individual-pricing-2026-12-04/spec.md`

## Global Constraints

- Russian KP/PDF copy and API error texts live in `src/lib` (document content); dialog labels go through `src/i18n/messages/{ru,en,uz}.json` + `npm run i18n:types`.
- Range labels: starts 1/50/100/150 → «1–49», «50–99», «100–149», «150 и более» (en dash `–`, NBSP where numbers meet units).
- Base price = `rates[plan][cycle]` (Премиум: month 4 990, year 3 990); discount = `Math.round((1 − price / base) * 100)`; price ≥ base → no strike, discount «—».
- Limits: rows 1–6, first `from` = 1, `from` ≤ 9 999 strictly increasing, price integer 1…999 999; intro ≤ 400 chars; list ≤ 7 items × 160 chars.
- Never print «ниже не опускаемся» or a floor; no word «бланк» in KP copy.
- `ProposalVars` additions are optional; mailing/token callers stay source-compatible.
- One accent `#5566f6`, no new card/chip borders, no glow; readable in dark theme.
- Checks: `npm run typecheck`, `npm run test:changed`; one file: `node --import tsx --test <file>`.

## Review Focus

- Admin clears or retypes a «От» field mid-edit (empty/NaN/not increasing) → inline error, preview/send disabled, no crash — Task 1 `individualDraftError` tests.
- Plan switched to «Стандарт» or cycle to «За год» while the owner's defaults stay (2 299 ≥ 1 990) → that row shows no strike and «—», never a negative discount — Task 2 design test.
- Very long intro/list near the limits → still one page; true overflow → HTTP 422 with a Russian message, not 500 — Task 3 test + Task 4 route mapping.
- Promo picked, then individual prices switched on → promo ignored: no promo note, QR caption «Регистрация в сервисе» — Task 2 design test (server side: `promoCode` dropped in Task 4).
- New dialog controls in dark theme stay readable (no light-on-light) — Task 5 visual check in evidence.

---

### Task 1: Pure individual-pricing model

**Files:**
- Create: `src/lib/proposal/individual.ts`
- Test: `src/lib/proposal/individual.test.ts`

**Interfaces:**
- Produces:
  - `type ProposalTier = { from: number; priceRub: number }`
  - `type ProposalIndividual = { cycle: "month" | "year"; tiers: ProposalTier[] }`
  - consts `DEFAULT_INDIVIDUAL_TIERS: readonly ProposalTier[]` (1/2299, 50/1799, 100/1499, 150/1299), `MAX_INDIVIDUAL_TIERS = 6`, `INDIVIDUAL_FROM_MAX = 9999`, `INDIVIDUAL_PRICE_MAX = 999_999`, `ABOUT_MAX = 400`, `INCLUDED_MAX_ITEMS = 7`, `INCLUDED_ITEM_MAX = 160`
  - `individualDraftError(tiers: ReadonlyArray<{ from: number; priceRub: number }>): null | "empty" | "count" | "first" | "order" | "price"`
  - `normalizeIndividual(value: unknown): ProposalIndividual | null` (valid → copy, invalid → null)
  - `tierRangeLabel(tiers: readonly ProposalTier[], index: number): string`
  - `tierDiscountPercent(priceRub: number, baseRub: number): number | null` (null when price ≥ base or base ≤ 0)
  - `proposalAboutDefault(food: boolean): string`, `PREMIUM_INCLUDED_DEFAULT: readonly string[]` (exact copy: spec §6–7)
  - `includedDraftError(items: readonly string[]): null | "count" | "length"`, `normalizeIncluded(value: unknown): string[] | null` (trim, drop empty, null if none or over limits)

- [ ] **Step 1: Write failing tests** — `individual.test.ts`:
  - `individualDraftError(DEFAULT_INDIVIDUAL_TIERS) === null`; `[]` → "empty"; 7 rows → "count"; first `from` 2 → "first"; `[1,50,50]` → "order"; `NaN` or 10 000 from → "order"; price 0 / NaN / 1 000 000 → "price"; `normalizeIndividual` returns null for each of these.
  - labels: defaults → `["1–49","50–99","100–149","150 и более"]`; `[1,2]` → first label `"1"`; single row → `"1 и более"`.
  - discounts: base 4990 → `[54,64,70,74]`; base 3990 → `[42,55,62,67]`; `tierDiscountPercent(2299, 1990) === null`; `(1990,1990) === null`.
  - `normalizeIndividual({ cycle: "year", tiers: DEFAULT })` keeps cycle; bad cycle → "month"; garbage → null.
  - texts: food default contains «ХАССП» and «производства»; non-food contains neither; `PREMIUM_INCLUDED_DEFAULT.length === 6`, every item ≤ 160, joined text has no «бланк» and no /ниже\s+не/i; `includedDraftError` over 7 items → "count", a 161-char item → "length".
- [ ] **Step 2: Run** `node --import tsx --test src/lib/proposal/individual.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** `individual.ts` (no imports except types; NBSP in «150 и более» not needed — plain spaces).
- [ ] **Step 4: Run** the test → PASS.
- [ ] **Step 5: Commit** `feat(kp): pure model for individual prices by number of objects`.

### Task 2: KP content/design with individual prices and new texts

**Files:**
- Modify: `src/lib/proposal/types.ts` (add `individual?`, `about?`, `included?` to `ProposalVars`)
- Modify: `src/lib/proposal/vars.ts` (`normalizeDesignVars` — `normalizeIndividual`, `about` via `clean(…, ABOUT_MAX)`, `normalizeIncluded`)
- Modify: `src/lib/proposal/design.ts`, `src/lib/proposal/content.ts` (pass `food: copy.food`)
- Test: `src/lib/proposal/design.test.ts`

**Interfaces:**
- Consumes: Task 1 exports.
- Produces (on `ProposalDesign`):
  - `price.individual: null | { columns: [string,string,string,string]; rows: Array<{ range: string; base: string | null; price: string; discount: string }> }` — columns `["Объектов","Обычная цена","Ваша цена","Скидка"]`, discount `"−54 %"` (U+2212, NBSP) or `"—"`.
  - `included: null | { title: "Что входит в «Премиум»"; items: string[] }` — set only for plan premium (custom list or default).
  - `comparison.priceRow: { label; values } | null` — null when `individual` is set.
  - `ProposalDesignInput.food: boolean`.
- Rules: with `individual`, `price.title = "Индивидуальные цены для вашей сети"`, promo is ignored for the page (`discountNote = null`, QR caption «Регистрация в сервисе»), `price.note` = «Цена за один объект в месяц при оплате помесячно|за год, без НДС; зависит от общего количества объектов в сети.» + premium/vip seats line with «на объект» + payment line; disclaimer without `wesetup.ru/pricing`. `lead[0] = vars.about ?? proposalAboutDefault(food)`; `lead[1]` = «Для вашей сети мы подготовили индивидуальные цены — они зависят от количества объектов.» (1 row: «…индивидуальную цену.») or the current sentence.

- [ ] **Step 1: Write failing tests** in `design.test.ts`:
  - premium + `individual {cycle:"month", tiers: DEFAULT}` → rows `range` as Task 1 labels, `base` all «4 990 ₽», `price` «2 299 ₽»…, `discount` `["−54 %","−64 %","−70 %","−74 %"]`; cycle year → base «3 990 ₽», first discount «−42 %».
  - standard + year + defaults → row 1 `base === null`, `discount === "—"`.
  - individual + `promo: SAMPLE_PROMO_LIFETIME` → `discountNote === null`, `contact.qrCaption === "Регистрация в сервисе"`, `comparison.priceRow === null`, note matches /при оплате помесячно, без НДС/ and /общего количества объектов/, disclaimer has no "pricing".
  - premium without individual → `included.items` equals `PREMIUM_INCLUDED_DEFAULT`; custom `included: ["А","Б"]` used; standard/vip → `included === null`; no individual → existing month/year output unchanged (existing tests stay green) and `price.individual === null`.
  - lead: default about by food (cafe vs beauty), custom `about` used, `lead[1]` per rule; `JSON.stringify(design)` has no /ниже\s+не/i.
- [ ] **Step 2: Run** `node --import tsx --test src/lib/proposal/design.test.ts` → FAIL.
- [ ] **Step 3: Implement** types/vars/design/content changes.
- [ ] **Step 4: Run** design, content and existing proposal tests (`node --import tsx --test src/lib/proposal/*.test.ts`) → PASS.
- [ ] **Step 5: Commit** `feat(kp): individual price table, intro and Premium list in the KP model`.

### Task 3: PDF — individual table, checklist, overflow error

**Files:**
- Modify: `src/lib/proposal/pdf.ts`
- Test: `src/lib/proposal/pdf.test.ts`

**Interfaces:**
- Consumes: Task 2 design fields.
- Produces: `export const PROPOSAL_OVERFLOW_MESSAGE = "КП не помещается на один лист A4 — сократите вступление или список «Что входит»"`, `export class ProposalOverflowError extends Error` (name `"ProposalOverflowError"`), thrown instead of the generic error. Bounds tags: `"price-strike"` per struck base price, `"included-item"` per list line.
- Layout: individual rows reuse the price-table columns (74/32/32/rest), base price `C.faint` with a 0.25 mm line through mid-x-height, own price semibold `C.indigoDeep`; checklist = `checkBadge` + wrapped body text in the left column instead of `comparisonTable`; `comparisonTable` skips a null `priceRow`.

- [ ] **Step 1: Write failing tests** in `pdf.test.ts`:
  - owner case (restaurant, premium, 4 default rows, both extras, 80-char company, long addressee) → 1 page, all bounds inside margins, QR ≥ 15 mm, exactly 4 `"price-strike"` boxes, ≥ 6 `"included-item"` boxes.
  - worst case: 6 rows, 7 × 160-char items, 400-char intro, 80-char company — premium and standard (standard: comparison without price row) → 1 page, inside margins.
  - `new ProposalOverflowError("cafe")` is `instanceof Error` with the message constant.
- [ ] **Step 2: Run** `node --import tsx --test src/lib/proposal/pdf.test.ts` → FAIL.
- [ ] **Step 3: Implement** in `pdf.ts`.
- [ ] **Step 4: Run** → PASS; render the owner case to PNG (`pdftoppm`) into `.agent/tasks/kp-individual-pricing-2026-12-04/raw/` and look at it.
- [ ] **Step 5: Commit** `feat(kp): draw individual prices and Premium checklist on the A4 page`.

### Task 4: API schema, server glue, routes

**Files:**
- Modify: `src/lib/client-documents.ts` (`clientProposalSchema`)
- Modify: `src/lib/client-documents.server.ts` (`ClientProposalInput`, `buildClientProposalVars`, `ClientDocumentsContext.proposal.about`, org `type` in select)
- Modify: `src/app/api/root/organizations/[id]/proposal/route.ts`, `.../proposal/send/route.ts`
- Test: `src/lib/client-documents.test.ts`

**Interfaces:**
- Schema adds: `individual` (`{ cycle: enum month|year default month, tiers: array of { from: int, priceRub: int } }`, nullish → null, `superRefine` with `individualDraftError` → Russian messages: "Первая строка цен — с 1 объекта", "В каждой следующей строке объектов должно быть больше", "Укажите цену за объект в каждой строке", "Не больше 6 строк цен"), `about` (trim, max `ABOUT_MAX`, "" → null), `included` (array of trimmed strings, max 7 items × 160, empty → null).
- `ClientProposalInput` gains `individual: ProposalIndividual | null; about: string | null; included: string[] | null`.
- `buildClientProposalVars`: `promoCode` passed as `null` when `individual`; vars get the three fields.
- Context: `proposal.about = proposalAboutDefault(proposalSphereCopy(sphere).food)`.
- Routes: catch `ProposalOverflowError` → `NextResponse.json({ error: PROPOSAL_OVERFLOW_MESSAGE }, { status: 422 })`; send audit `details.individual = input.individual`.

- [ ] **Step 1: Write failing tests**: defaults test now expects `individual: null, about: null, included: null` too; valid individual parses; first row 2 / non-increasing / 7 rows / 1 000 000 price rejected with the messages; `included` with 8 items or a 161-char item rejected; `about` of 401 chars rejected; blank lines in `included` dropped.
- [ ] **Step 2: Run** `node --import tsx --test src/lib/client-documents.test.ts` → FAIL.
- [ ] **Step 3: Implement** schema, server, routes.
- [ ] **Step 4: Run** the test → PASS; `npm run typecheck` → clean.
- [ ] **Step 5: Commit** `feat(kp): accept individual prices and texts in the org-card KP API`.

### Task 5: Dialog editor and translations

**Files:**
- Modify: `src/components/root/client-documents-panel.tsx` (`ProposalDialog`)
- Modify: `src/i18n/messages/{ru,en,uz}.json` (`rootClientDocuments.proposal.*`), regenerate `src/i18n/message-contract.d.ts`

**Interfaces:**
- Consumes: Task 1 helpers, `ctx.invoice.rates`, `ctx.proposal.about`.
- New keys (ru/en/uz, same ICU args): `individual`, `individualHint`, `individualBase`, `individualCycles.{month,year}`, `individualBaseValue {price}`, `tierFrom`, `tierPrice`, `tierDiscount`, `tierNoDiscount`, `tierAdd`, `tierRemove`, `tierRanges {ranges}`, `tierErrorOrder`, `tierErrorPrice`, `promoIndividual`, `about`, `aboutHint`, `included`, `includedHint {count} {length}`, `includedErrorCount {count}`, `includedErrorLength {length}`, `resetText`.
- Behaviour: switch (checkbox) under «Тариф» reveals cycle `Segmented` + base value line + rows (number inputs as strings; first «От» read-only 1; live discount via `tierDiscountPercent`; add ≤ 6, remove ≥ 1) + ranges preview + error line; promo `select` disabled with hint and value reset while on; «О сервисе» textarea (`maxLength={ABOUT_MAX}`) and, for premium, «Что входит» textarea with error line; «Вернуть текст по умолчанию» buttons when edited; `body()` sends `individual`, `about`, `included` (premium only) and `promoCode: null` while on; preview/send disabled on any draft error. Soft surfaces `bg-[var(--app-veil)]`, inputs keep the existing `INPUT` class.

- [ ] **Step 1: Add translations** to the three catalogs; run `npm run i18n:types`, then `npm run i18n:check` → PASS.
- [ ] **Step 2: Implement** the dialog changes.
- [ ] **Step 3: Run** `npm run typecheck` and `npm run test:changed` → PASS.
- [ ] **Step 4: Visual check** (dev server + local Postgres if it starts; otherwise record why): light and dark theme screenshots into `raw/`.
- [ ] **Step 5: Commit** `feat(kp): edit individual prices, intro and Premium list in the KP dialog`.

### Task 6: Evidence, verification, delivery

- [ ] `evidence.md` / `evidence.json` per AC with raw logs (typecheck, test:changed, i18n:check, PNG renders).
- [ ] Fresh verification pass of every AC against the current tree → `verdict.json`; on FAIL write `problems.md`, fix minimally, re-verify.
- [ ] `git fetch origin master`, merge into the branch, rerun `npm run typecheck` + `npm run test:gate`, push `claude/happy-hypatia-8qmbzx`, open the PR (mention: no DB changes), watch CI, squash-merge into `master` when green.
