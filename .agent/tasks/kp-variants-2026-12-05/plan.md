# КП: три варианта на выбор — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the KP variants «Коротко», «Вопросы и ответы» and «Письмо» next to today's sheet («Подробно»). The choice, made in a dropdown of the «КП для …» window, applies to the preview, the attachment, the web version, the audit and the prefill.

**Architecture:**
- `layout` is an optional field of `ProposalVars`, normalized with the other vars. `buildProposalContent` adds `layout` and a pure `sheet` holding all variant texts (`sheets.ts`).
- One PDF renderer per variant runs on a shared toolkit with measure-and-fit (`pdf-sheet.ts`). `renderProposalPdfDocument` dispatches to it, so every existing caller (preview, send, `/kp/c/<token>/pdf`) gets the variant.
- `/kp/c/<token>` dispatches to new React views.
- The window sends `layout` through the existing schema, server input, audit and prefill.

**Tech Stack:** Next.js 16 App Router, React 19, Zod 4, jsPDF + brand kit (`src/lib/brand-docs/pdf-kit.ts`), next-intl, `node:test` via tsx, pdfjs for text checks.

**Spec:** `.agent/tasks/kp-variants-2026-12-05/spec.md` (copy tables there are binding).

## Global Constraints

- «Подробно» keeps its code path: `renderProposalPdfDocument` calls today's `compose` for `layout === "detailed"`; the existing `pdf.test.ts`, `design.test.ts` and `content.test.ts` pass unchanged.
- `ProposalVars.layout` is optional; normalized vars keep it only for `short|faq|letter`.
- No DB schema change.
- Money only via `formatProposalRub`; plurals via `pluralRu` (`@/lib/plural-ru`); `N = JOURNALS_TOTAL`, `D = TRIAL_DAYS`, `POINTS_DISCOUNT_LINE` with NBSP before «%».
- One word per sheet («объект» with individual prices, «точка» otherwise); no «бланк»; non-food sheets have no «ХАССП», «4282», «холодильник».
- QR codes keep their size at every scale: ≥ 15 mm, module ≥ 0.5 mm, URL `design.contact.qrUrl`.
- Window strings in `src/i18n/messages/{ru,en,uz}.json` + `npm run i18n:types`. KP texts in `src/lib/proposal`.
- Tests with `[id]`/`[token]` in the path are run as `[[]id]`/`[[]token]`. No skipped tests, no `--no-verify`.
- Do not commit `.agent/tasks/english-version-1375e736/raw/*.pdf` if a full gate regenerates them (`git checkout --` them).

## Review Focus

1. «Письмо» with an 80-char company and a 200-char addressee: the right-hand address block must wrap inside its column and never collide with the date/kicker on the left. Test in Task 5 asserts the address boxes start right of the left column's boxes.
2. «Коротко» with a promo code that has a term plus extras, on every sphere: the discount note and «Отдельно» line must not push the bullets into the bottom CTA zone. The zone test in Task 4 runs every sphere with `SAMPLE_PROMO_UNTIL` and both extras.
3. Individual prices not below the list price (no saving): the variants must say «Вся сеть — X в месяц.» / «Для n … это X в месяц.» and never print «экономия 0 ₽». Sheet tests in Task 2.
4. Old link rows and mailing tokens without `layout`: they must render «Подробно» exactly as before. Tests in Task 1 (normalize drops absent), Task 3 (dispatch) and Task 6 (page without layout renders `ProposalDesignView`).
5. A prefill audit row from before this change (no `layout`), or a hand-edited row with a garbage `layout`: the window opens on «Подробно». Test in Task 7.

---

### Task 1: Layout in the model, numbers in design

**Files:**
- Create: `src/lib/proposal/layouts.ts`
- Modify: `src/lib/proposal/types.ts`, `vars.ts`, `individual.ts`, `design.ts`
- Test: `src/lib/proposal/layouts.test.ts` (new), `individual.test.ts`, `design.test.ts`

**Interfaces — Produces:**
- `type ProposalLayout = "detailed" | "short" | "faq" | "letter"` (types.ts); `ProposalVars.layout?: ProposalLayout | null`.
- `PROPOSAL_LAYOUTS = ["detailed", "short", "faq", "letter"] as const`, `isProposalLayout(value: unknown): value is ProposalLayout` (layouts.ts, client-safe).
- `individualNetworkTotals(individual: ProposalIndividual, baseRub: number): { objects: number; beforeRub: number; afterRub: number } | null`.
- `ProposalDesign.price.month.totalRub: number`, `price.year.totalRub: number`, `price.networkTotals: { objects; beforeRub; afterRub } | null`.

- [ ] **Step 1: Failing tests.**
  - `layouts.test.ts`:
    - `PROPOSAL_LAYOUTS` deepEquals the four in order;
    - `isProposalLayout("faq")` is true; `"x"`, `null` and `3` are false;
    - `normalizeProposalVars({ sphere: "cafe", layout: "short" }).layout === "short"`;
    - `layout: "detailed"`, `"bogus"` and absent → the `layout` key is absent (`!("layout" in result)`).
  - `individual.test.ts`: owner tiers and 120 objects with base 4 990 → `{ objects: 120, beforeRub: 598800, afterRub: 179880 }`; no objects → null; prices above base → `afterRub ≥ beforeRub` returned as is.
  - `design.test.ts`:
    - regular «Стандарт» with sample rates: `year.totalRub` formatted + « за год» equals `year.total` (NBSP-normalized), and `month.totalRub` likewise;
    - with `SAMPLE_PROMO_LIFETIME` the numbers are discounted (`year.totalRub < planPeriodPriceRub(rates,"standard","year")`);
    - individual with objects → `networkTotals` equals `individualNetworkTotals(…, rates.premium.month)`; without objects → null.
- [ ] **Step 2: Run** `node --import tsx --test src/lib/proposal/layouts.test.ts src/lib/proposal/individual.test.ts src/lib/proposal/design.test.ts` — Expected: FAIL (module/fields missing).
- [ ] **Step 3: Implement.**
  - `normalizeDesignVars` gets `if (vars.layout === "short" || vars.layout === "faq" || vars.layout === "letter") out.layout = vars.layout`.
  - `individualNetworkLine` is rewritten on `individualNetworkTotals` with the same output.
  - design adds `totalRub` (month = `month.priceRub`, year = `year.priceRub`) and `networkTotals` (individual → `individualNetworkTotals(individual, rates[plan][individual.cycle])`, else null).
- [ ] **Step 4: Run** the same command plus `src/lib/proposal/content.test.ts src/lib/proposal/pdf.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** «КП: вариант листа в переменных, суммы числами в дизайне».

### Task 2: Variant sheets (copy)

**Files:**
- Create: `src/lib/proposal/sheets.ts`
- Modify: `src/lib/proposal/content.ts`
- Test: `src/lib/proposal/sheets.test.ts` (new), `content.test.ts`

**Interfaces — Consumes:** Task 1. **Produces:**
```ts
type SheetLadder = { caption: string; steps: Array<{ range: string; price: string; current: boolean }> };
type SheetPrice = { label: string; amount: string; unit: [string, string]; note: string | null };
type ProposalShortSheet = { kind: "short"; kicker: string; date: string; addressee: string | null; headline: [string, string]; sub: string;
  price: SheetPrice; ladder: SheetLadder | null; validUntil: string | null; discountNote: string | null; extras: string | null;
  bullets: [string, string, string, string]; cta: { title: string; pdfText: string; webText: string }; promoLine: string | null };
type ProposalFaqSheet = { kind: "faq"; kicker: string; date: string; title: string; subtitle: string; addressee: string | null; intro: string;
  questions: Array<{ q: string; a: string }>;
  price: { title: string; table: null | { columns: [string, string, string, string]; rows: Array<{ label: string; monthly: string; saving: string; total: string; best: boolean }> };
           ladder: SheetLadder | null; network: string | null; note: string };
  validUntil: string | null; discountNote: string | null; extras: string | null;
  steps: { title: string; items: Array<{ title: string; text: string }> }; promoLine: string | null };
type ProposalLetterSheet = { kind: "letter"; date: string; kicker: string; addressBlock: string[]; greeting: string;
  paragraphs: [string, string, string]; price: Array<{ text: string; strong: boolean }>;
  closing: { pdf: string; web: string }; regards: string; ps: string; promoLine: string | null };
type ProposalSheet = ProposalShortSheet | ProposalFaqSheet | ProposalLetterSheet;
type ProposalSheetInput = { layout: "short" | "faq" | "letter"; design: ProposalDesign; dateLabel: string; companyName: string | null;
  copy: ProposalSphereCopy; individual: ProposalIndividual | null; invoiceReady: boolean; promoCode: string | null };
function buildProposalSheet(input: ProposalSheetInput): ProposalSheet;
function letterAddressBlock(addressee: string | null, companyName: string | null): string[];
// ProposalContent gains: layout: ProposalLayout; sheet: ProposalSheet | null
```
`promoLine` = promoCode ? «Промокод {code}» : null.

- [ ] **Step 1: Failing tests** in `sheets.test.ts`, building content through `buildProposalContent` with `sampleProposalContext({ now: 2026-12-05 })`. Assertions use `plain()` (NBSP → space) and the spec's copy verbatim:
  - short, regular «Кафе «Ромашка»», «Стандарт»:
    - kicker «Предложение для Кафе «Ромашка»»;
    - headline [«Журналы ХАССП и СанПиН —», «в телефоне сотрудников»];
    - `price.amount === design.price.year.monthly`, unit [«в месяц», «за одну точку»];
    - note starts «или {month.monthly} в месяц при помесячной оплате · {year.total}, экономия»;
    - bullets[0] = «{N} {pluralRu} в одном сервисе — включаете нужные»;
    - cta.title «Попробуйте 14 дней бесплатно»;
    - ladder null; extras «Отдельно: разработка программы производственного контроля — от 10 000 ₽.»
  - short, owner network («Премиум», tiers 1/50/100/150 → 2299/1799/1499/1299, cycle month, 120 objects):
    - amount «1 499 ₽»; unit[1] «за объект · 120 объектов в сети»;
    - note «Вся сеть — 179 880 ₽ в месяц вместо 598 800 ₽, экономия 418 920 ₽.»;
    - ladder caption «Чем больше объектов в сети, тем ниже цена за каждый:», steps ranges from `tierRangeLabel`, `current` only on index 2;
    - label «Ваша цена для сети · тариф «Премиум» · при оплате помесячно».
  - short, same without objects → amount «от 1 299 ₽», unit[1] «за один объект», note null, no current step; single tier [1 → 2299] → amount «2 299 ₽», ladder null.
  - short, tiers [1 → 1500, 50 → 1700] → caption «Цена за объект в месяц по числу объектов в сети:».
  - short, tier prices ≥ list price with objects → note «Вся сеть — {after} в месяц.» (no «экономия»).
  - short, `SAMPLE_PROMO_UNTIL` → `discountNote === design.price.discountNote` (non-null); `promoLine` «Промокод OKTYABR10».
  - faq, restaurant regular:
    - 6 questions; q3 «А так можно?»; a3 contains «СанПиН 2.3/2.4.4282-26»;
    - table rows labels [«Помесячно», «Сразу за год»], the second `best`;
    - note «Цена за одну точку (один адрес), без НДС. Скидка на все точки: {POINTS_DISCOUNT_LINE with NBSP}.»;
    - steps[2].text «По счёту, за месяц или за год.»; with `invoiceReady:false` → «Картой, за месяц или за год.»
  - faq, beauty: q3 «Нужно что-то устанавливать?»; a2 contains `proposalSphereCopy("beauty").poster.place`; JSON of the sheet has no «холодильник», «ХАССП», «4282».
  - faq, network → table null; ladder has 4 steps; network «Для 120 объектов — 179 880 ₽ в месяц вместо 598 800 ₽, экономия 418 920 ₽.»; note «Цена за объект в месяц при оплате помесячно, без НДС.»; single tier → ladder with 1 step.
  - letter:
    - `letterAddressBlock("Генеральному директору Куликовой Виктории Викторовне", "Кафе «Ромашка»")` → [«Генеральному директору», «Кафе «Ромашка»», «Куликовой Виктории Викторовне»];
    - `("Директору", null)` → [«Директору»]; `(null, "ООО «БФС»")` → [«ООО «БФС»»]; `(null, null)` → [];
    - addressee containing the company → company not repeated.
  - letter, restaurant regular:
    - paragraphs[0] «Коротко расскажу, как WeSetup упростит журналы вашего ресторана.»;
    - paragraphs[2] ends «прямо разрешает СанПиН 2.3/2.4.4282-26.»;
    - price[0] = {strong:true, text «Стоимость — {year.monthly} в месяц за точку при оплате за год, это около {formatProposalRub(Math.round(year.totalRub/365))} в день.»};
    - ps «Начать можно с одной точки, …»;
    - closing.web contains «по кнопке ниже».
  - letter, network:
    - price[0] «Для вашей сети — индивидуальные цены: от 1 299 ₽ до 2 299 ₽ за объект в месяц при оплате помесячно.»;
    - price[1] «Для 120 объектов это 179 880 ₽ в месяц вместо 598 800 ₽ — экономия 418 920 ₽.»;
    - validUntil line present when set;
    - ps «Начать можно с нескольких объектов, …».
  - honesty sweep: for each of 3 layouts × `ORG_SPHERES` × {regular, network}, `JSON.stringify(sheet)`:
    - has no «бланк»;
    - network has no «точк»; regular has «точк»;
    - non-food has no «ХАССП|4282|холодильник».
  - `content.test.ts`: default `content.layout === "detailed"` and `sheet === null`; `layout:"letter"` → `sheet.kind === "letter"`.
- [ ] **Step 2: Run** `node --import tsx --test src/lib/proposal/sheets.test.ts src/lib/proposal/content.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `sheets.ts` per the spec copy; wire it in `buildProposalContent` (`copy`, `ctx.invoiceReady`, `price.promo?.code`).
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** «КП: тексты трёх вариантов (коротко, вопросы, письмо)».

### Task 3: PDF toolkit, fit and dispatch

**Files:**
- Create: `src/lib/proposal/pdf-sheet.ts`
- Modify: `src/lib/proposal/pdf.ts` (moves the shared exports out and re-exports them; dispatch)
- Test: `src/lib/proposal/pdf-sheet.test.ts` (new)

**Interfaces — Produces:**
- Moved and re-exported from `pdf.ts`: `PAGE_W, PAGE_H, MARGIN_X, MARGIN_TOP, MARGIN_BOTTOM, PdfBox, PROPOSAL_OVERFLOW_MESSAGE, ProposalOverflowError, ProposalPdfRender`.
- `class PdfSheet`: `constructor(pdf: BrandPdf, opts: { draw: boolean; scale: number })`, `bounds: PdfBox[]`, `s`, `fs(pt)`, `gap(mm)`, `width(text, style)`, `wrap(text, width, style)`, `text(value, x, base, style, align?, what?)`, `para(value, x, firstBase, width, style, lineHeight, what): number /*last baseline*/`, `fill(x, y, w, h, color, radius, what)`, `hline(...)`, `dotted(...)`, `circle(...)`, `node(...)`, `check(...)`, `icon(...)`, `avatar(...)`, `qr(url, x, y, size, what): { box: PdfBox; module: number }`, `zone(y0, what = "zone")`.
- `type SheetFrame = { bottom: number; limit: number; qr: { box: PdfBox; module: number } }`.
- `fitProposalSheet(args: { content: ProposalContent; title: string; gaps: number; maxExtra: number; compose: (sheet: PdfSheet, extra: number) => SheetFrame }): ProposalPdfRender`.
- `SHEET_MIN_SCALE = 0.55`.
- Text boxes: x from the measured width and alignment, y0 = base − 0.78·size·PT, y1 = base + 0.24·size·PT.

- [ ] **Step 1: Failing tests:**
  - a compose that always returns `bottom > limit` → `ProposalOverflowError` with `PROPOSAL_OVERFLOW_MESSAGE`;
  - a compose whose bottom shrinks with `s` → `render.scale < 1`, `render.pages === 1`;
  - a compose with free space → the second (drawn) call gets `extra === Math.min(maxExtra, free/gaps)`;
  - `PdfSheet.text` in dry mode draws nothing but records a box whose width equals `width()`;
  - the letterhead and footer boxes are present in `bounds`.
- [ ] **Step 2: Run** `node --import tsx --test src/lib/proposal/pdf-sheet.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement**; `renderProposalPdfDocument` keeps the classic body for `detailed` and calls `renderShortPdf`, `renderFaqPdf` and `renderLetterPdf` (Tasks 4–6; until then a temporary throw is not committed — this task commits only the toolkit and moved exports, the dispatch lands with Task 4).
- [ ] **Step 4: Run** `node --import tsx --test src/lib/proposal/pdf-sheet.test.ts src/lib/proposal/pdf.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** «КП: общий набор рисования листа с подгонкой под A4».

### Task 4: «Коротко» PDF

**Files:**
- Create: `src/lib/proposal/pdf-short.ts`
- Modify: `pdf.ts` (dispatch `short`)
- Test: `src/lib/proposal/pdf-variants.test.ts` (new, shared helpers for Tasks 4–6)

**Interfaces — Produces:** `renderShortPdf(content: ProposalContent): ProposalPdfRender` (throws if `content.sheet?.kind !== "short"`). Flow boxes are named `flow-*`; the bottom zone is marked with `zone`.

- [ ] **Step 1: Failing tests** (helpers `assertSheetPage(render, label)` — one page, every box inside the margins, QR ≥ 15 mm, module ≥ 0.5, `%PDF-`; `assertZone(render)` — every `flow-*` box y1 ≤ the `zone` box y0; `pdfText(buffer)` via pdfjs as in `src/lib/brand-docs/pdf-kit.test.ts`):
  - every sphere × {regular «Стандарт» with `SAMPLE_PROMO_UNTIL`, 80-char name, both extras; worst case: «Премиум», 6 tiers, 120 objects, validity, both extras, 200-char addressee and 120-char greeting of ordinary words, 80-char name} → `assertSheetPage` + `assertZone`;
  - `render.qr.url === content.design.contact.qrUrl`;
  - the text has «Журналы ХАССП и СанПиН», the amount and «Попробуйте 14 дней бесплатно»;
  - `renderProposalPdfDocument(content with layout short)` returns the same `bounds` names as `renderShortPdf`.
- [ ] **Step 2: Run** `node --import tsx --test src/lib/proposal/pdf-variants.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** The layout is the approved sketch (`mock.ts` `renderShort`) translated to `PdfSheet`:
  - headline 30 pt;
  - price panel with a 46 pt amount;
  - ladder tiles (font shrinks to fit the tile width);
  - bullets with check badges;
  - bottom zone 52 mm with a 34 mm QR.

  Addressee and kicker wrap to the width.
- [ ] **Step 4: Run** the same — Expected: PASS. Render the sample PDFs with `.agent/tasks/kp-variants-2026-12-05/render-kp.ts` and inspect the PNGs.
- [ ] **Step 5: Commit** «КП «Коротко»: лист PDF».

### Task 5: «Вопросы и ответы» and «Письмо» PDFs

**Files:**
- Create: `src/lib/proposal/pdf-faq.ts`, `src/lib/proposal/pdf-letter.ts`
- Modify: `pdf.ts` (dispatch)
- Test: `pdf-variants.test.ts`

**Interfaces — Produces:** `renderFaqPdf(content)`, `renderLetterPdf(content)` with the same contract as Task 4.

- [ ] **Step 1: Failing tests:**
  - the same matrix as Task 4 for both layouts;
  - faq text has all six questions;
  - letter text has the first paragraph;
  - letter worst case: every `address-*` box has `x0 ≥` the max `x1` of `meta-*` boxes (date and kicker) + 4.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** per the sketches:
  - faq: cards two per row (height = the taller answer), the price table or ladder, the horizontal route, a 36 mm bottom zone with a 24 mm QR;
  - letter: the address block in the right 80 mm column, the centred greeting (wraps), paragraphs, a tinted price block with an indigo bar, the closing, signature + 27 mm QR, P.S.; the zone is the disclaimer.
- [ ] **Step 4: Run** — Expected: PASS; render and inspect.
- [ ] **Step 5: Commit** «КП «Вопросы и ответы» и «Письмо»: листы PDF».

### Task 6: Web version

**Files:**
- Create: `src/components/proposal/proposal-layout-views.tsx`
- Modify: `src/app/kp/c/[token]/page.tsx`, `src/lib/proposal/link.ts` (labels)
- Test: `src/components/proposal/proposal-layout-views.test.ts` (new), `src/app/kp/c/[token]/page.test.ts`

**Interfaces — Produces:** `ProposalLayoutView({ sheet, design, pdfHref }: { sheet: ProposalSheet; design: ProposalDesign; pdfHref: string })`; `PROPOSAL_WEB_LABELS.start = "Попробовать бесплатно"`; root element `data-testid="kp-layout-<kind>"`.

- [ ] **Step 1: Failing tests:**
  - each kind regular and network renders (renderToStaticMarkup):
    - its headline, title or greeting;
    - every question (faq) and paragraph (letter);
    - price amount/table/ladder, network and validity;
    - `href` = `design.contact.qrUrl` on `kp-cta` and `pdfHref` on `kp-download-pdf`;
    - the disclaimer;
  - page: stored `layout:"short"` → markup has `kp-layout-short`; stored without layout → `kp-price` (classic view) and no `kp-layout-`.
- [ ] **Step 2: Run** `node --import tsx --test src/components/proposal/proposal-layout-views.test.ts "src/app/kp/c/[[]token]/page.test.ts"` — Expected: FAIL.
- [ ] **Step 3: Implement** the views (same shell as `ProposalDesignView`: `#f4f5fb` canvas, white rounded article, indigo accent) and the page dispatch (`content.sheet ? <ProposalLayoutView …/> : <ProposalDesignView …/>`). The page log line adds `layout=`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** «КП: веб-версия трёх вариантов».

### Task 7: Window, audit, prefill, translations

**Files:**
- Modify:
  - `src/lib/client-documents.ts`;
  - `src/lib/client-documents.server.ts`;
  - `src/app/api/root/organizations/[id]/proposal/send/route.ts`;
  - `src/components/root/client-documents-panel.tsx`;
  - `src/lib/proposal/index.ts` (log `layout=`);
  - `src/i18n/messages/{ru,en,uz}.json`, `src/i18n/message-contract.d.ts` (generated).
- Test: `src/lib/client-documents.test.ts`, `src/app/api/root/organizations/[id]/proposal/route.test.ts`, `src/components/root/client-documents-panel.test.ts`

**Interfaces — Consumes:** `PROPOSAL_LAYOUTS`, `isProposalLayout`, `ProposalLayout`. **Produces:**
- `clientProposalSchema.layout` (`z.enum(PROPOSAL_LAYOUTS).default("detailed")`).
- `ProposalDraft.layout`.
- `ProposalPrefill.layout`.
- `ProposalDialogFields.layout`.
- `ClientProposalInput.layout?: ProposalLayout`.
- i18n `rootClientDocuments.proposal.layout`, `layouts.{detailed,short,faq,letter}`, `layoutHints.{…}`, `extrasOther`.

- [ ] **Step 1: Failing tests:**
  - schema: `{}` parses `layout === "detailed"`; `"letter"` is kept; `"bogus"` fails;
  - `proposalRequestBody(draft({ layout: "short", greeting: "Уважаемая…", about: "x", plan: "premium", includedText: "a\nb" }))` → `{ layout: "short", greeting: null, about: null, included: null }`;
  - `layout: "faq"` keeps the greeting and nulls about/included; `"detailed"` behaves as today;
  - `proposalPrefillFromAudit({ layout: "faq" }).layout === "faq"`; missing or `"bogus"` → `"detailed"`;
  - `proposalDialogFields(null, …).layout === "detailed"`; with a prefill → its layout;
  - route: send with `layout:"letter"` → the input reaching `sendClientProposal` has `layout:"letter"`, and the success and failure audit details have `layout:"letter"`; preview with `layout:"short"` reaches `renderClientProposal`;
  - panel source guard:
    - `data-testid="proposal-layout"`;
    - `PROPOSAL_LAYOUTS.map`;
    - the greeting field wrapped in `layout !== "short"`;
    - about and included only under `layout === "detailed"`;
    - `includedError` computed only when `layout === "detailed"`;
    - `restart` sets the layout to `"detailed"`.
- [ ] **Step 2: Run** `node --import tsx --test src/lib/client-documents.test.ts "src/app/api/root/organizations/[[]id]/proposal/route.test.ts" src/components/root/client-documents-panel.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `buildClientProposalVars` passes `layout`.
  - The audit details get `layout: input.layout ?? "detailed"`.
  - The panel: state from `start.layout`, the `<select>` styled with `INPUT` above «Тариф», the hint `t("proposal.layoutHints.<layout>")`, visibility per the spec table, the extras label switch.
  - i18n ru/en/uz:

    | key | ru |
    | --- | --- |
    | `layout` | «Вариант КП» |
    | `layouts.detailed` | «Подробно» |
    | `layouts.short` | «Коротко» |
    | `layouts.faq` | «Вопросы и ответы» |
    | `layouts.letter` | «Письмо» |
    | `layoutHints.detailed` | «Таблица цен, что входит и порядок подключения — как сейчас» |
    | `layoutHints.short` | «Одна цена крупно, четыре главных пункта и пробный период — читается за минуту» |
    | `layoutHints.faq` | «Шесть коротких ответов на частые вопросы, цена и как начать» |
    | `layoutHints.letter` | «Деловое письмо от вашего имени: суть, цена абзацем и P.S.» |
    | `extrasOther` | «Дополнительные услуги в КП» |

  - Then run `npm run i18n:types`.
- [ ] **Step 4: Run** the same + `npm run i18n:check` + `npm run typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** «КП: выбор варианта в окне, аудит и заполнение по прошлому КП».

### Task 8: Evidence

- [ ] Render regular and network PDFs of each layout (plus «Подробно» for reference) into `.agent/tasks/kp-variants-2026-12-05/raw/`, convert them to PNG, inspect.
- [ ] Screenshots of the window, light and dark, with the dropdown on «Письмо» (Playwright on the dev server or a static harness).
- [ ] `npm run typecheck`, `npm run test:gate` → logs in `raw/`.
- [ ] `evidence.md`, `evidence.json`; fresh verification; `verdict.json`.
