# КП: девять улучшений — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the nine approved KP improvements: network total, invoice at the KP's individual price, dialog prefill, validity date, tracked web version, single-row note, wrapped header lines with a clearer overflow message, one word per KP, fuller audit.

**Architecture:** Pure rules first (`src/lib/proposal/individual.ts`, new `validity.ts`, `link.ts`, `client-documents.ts`), then the renderers (`design.ts`, `pdf.ts`, a new HTML view of `ProposalDesign`), then billing (`quotePlanChange` gets an optional period-price function, `quoteCheckout`/`createInvoiceOrder` take server-side stored prices), then persistence (one nullable column, one table) and routes, then the dialogs and i18n.

**Tech Stack:** Next.js 16 App Router, React 19, Prisma 7 (`db push`), Zod 4, jsPDF, next-intl, `node:test` via tsx.

**Spec:** `.agent/tasks/kp-improvements-2026-12-04/spec.md`

## Global Constraints

- Prices for an invoice come only from `Organization.individualPricesJson`; the browser sends `individual: boolean`.
- Every payment path that does not pass stored prices computes exactly as before.
- Schema changes additive only: `Organization.individualPricesJson Json?`, model `ClientProposalLink`, relation field `Organization.proposalLinks`.
- `ProposalVars` additions optional (`validUntil`, `individual.objects`).
- Dialog/card strings in `src/i18n/messages/{ru,en,uz}.json` in the same commit, then `npm run i18n:types`; Russian KP, web-version and API texts in `src/lib`.
- Money formatting via `formatProposalRub` (NBSP thousands, «₽»); dates in KP via `proposalDateLabel` + «г.».
- No skipped tests, no `--no-verify`; tests with `[id]` in the path are run as `[[]id]`.

## Review Focus

1. Stored prices JSON that no longer parses (manual edit, older shape) — the invoice switch must disappear and the route must answer 409, never price at 0 or NaN. Test in Task 1 (`normalizeIndividualPrices` rejects) and Task 5 (route 409).
2. Upgrade/switch arithmetic when the current subscription has the KP's tariff and period but was paid at list price — priced through the stored prices (approximation, same as today's recomputation from current rates). Test in Task 4 pins the formula.
3. Web version of a regular (non-individual) KP after list rates change: shows current list prices under the send date. Accepted; the individual case (the reason for the feature) is frozen in vars. Noted in evidence.
4. Long addressee/greeting: today they run off the page; after wrapping they must either fit (ordinary words at the limits) or raise the 422 with the new message. Tests in Task 3.
5. Open counting: a staff member clicking the link from the card, a reload, a prefetcher. Staff excluded server-side, reload guarded per session, prefetchers run no script. Tests in Task 6 (route: staff not counted, invalid token 404).

---

### Task 1: Individual prices model — objects, row lookup, network line, stored prices

**Files:**
- Modify: `src/lib/proposal/individual.ts`
- Test: `src/lib/proposal/individual.test.ts`

**Interfaces:**
- Produces:
  - `type ProposalIndividual = { cycle: "month" | "year"; tiers: ProposalTier[]; objects?: number | null }`
  - `individualTierFor(tiers: readonly ProposalTier[], count: number): ProposalTier` — last row with `from ≤ count` (first row starts at 1).
  - `individualObjectsValid(value: unknown): value is number` — whole number 1…`INDIVIDUAL_FROM_MAX` (9 999).
  - `individualNetworkLine(individual: ProposalIndividual, baseRub: number): string | null` — null without `objects`.
  - `type IndividualPrices = { plan: PaidTier; cycle: BillingCycle; tiers: ProposalTier[]; objects: number | null; sentAt: string; sentBy: string | null }`
  - `normalizeIndividualPrices(raw: unknown): IndividualPrices | null`
  - `individualPointPriceRub(tiers: readonly ProposalTier[], points: number): number`
  - `individualPeriodRub(prices: Pick<IndividualPrices, "cycle" | "tiers">, points: number): number` — point price × points × (12 for year, 1 for month).
  - `normalizeIndividual` keeps a valid `objects`, drops an invalid one (prices stay).

- [ ] **Step 1: Write failing tests** in `individual.test.ts`:
  - `individualTierFor(DEFAULT_INDIVIDUAL_TIERS, n)` → from 1 for 1 and 49; 50 for 50 and 99; 100 for 120; 150 for 150 and 9 999.
  - `individualNetworkLine({ cycle: "month", tiers: DEFAULT, objects: 120 }, 4990)` === `Для 120 объектов: было ${rub(598800)} в месяц, стало ${rub(179880)}, экономия ${rub(418920)}.` (`rub = formatProposalRub`).
  - objects 1 → `Для 1 объекта: было ${rub(4990)} в месяц, стало ${rub(2299)}, экономия ${rub(2691)}.`; objects 21 → `Для 21 объекта: было ${rub(104790)} в месяц, стало ${rub(48279)}, экономия ${rub(56511)}.`
  - tiers `[{from:1, priceRub:5000}]`, objects 10, base 4990 → `Для 10 объектов: ${rub(50000)} в месяц.`
  - no objects → null.
  - `normalizeIndividual({ cycle: "month", tiers: DEFAULT, objects: 120 })?.objects` === 120; objects 0 / 10 000 / 2.5 / "120" → result keeps tiers, `objects` undefined.
  - `normalizeIndividualPrices` accepts `{ plan: "premium", cycle: "month", tiers: DEFAULT, objects: 120, sentAt: "2026-12-04T10:00:00.000Z", sentBy: "Анна" }`; rejects unknown plan, bad cycle, invalid tiers, non-string sentAt, null, `"x"`; `objects` invalid → null in the result.
  - `individualPeriodRub({ cycle: "month", tiers: DEFAULT }, 120)` === 179 880; `({ cycle: "year", tiers: DEFAULT }, 150)` === 1 299 × 150 × 12 = 2 338 200; `individualPointPriceRub(DEFAULT, 49)` === 2 299.
- [ ] **Step 2: Run** `node --import tsx --test src/lib/proposal/individual.test.ts` — Expected: FAIL (functions not exported).
- [ ] **Step 3: Implement** the interfaces above; genitive via `pluralRu(n, "объекта", "объектов", "объектов")`; money via `formatProposalRub` (import from `./price`).
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `КП: объекты сети и сохранённые индивидуальные цены — модель`.

### Task 2: Validity date, request schema, prefill

**Files:**
- Create: `src/lib/proposal/validity.ts`, `src/lib/proposal/validity.test.ts`
- Modify: `src/lib/proposal/types.ts` (`validUntil?: string | null`), `src/lib/proposal/vars.ts` (normalize `validUntil`), `src/lib/client-documents.ts`, `src/lib/client-documents.test.ts`

**Interfaces:**
- Consumes: Task 1 `individualObjectsValid`, `normalizeIndividual`.
- Produces:
  - `VALID_UNTIL_MAX_DAYS = 366`; `mskToday(now: Date): string` (`YYYY-MM-DD` in Europe/Moscow); `validUntilError(value: string, now: Date): "format" | "past" | "far" | null`; `isValidUntilDate(value: unknown): value is string` (format + real calendar date, no «now»); `validUntilLine(value: string): string` → `Цены действуют до 31${NBSP}декабря 2026${NBSP}г.` (via `proposalDateLabel` of the date at 12:00 MSK).
  - `clientProposalSchema` gains `validUntil` (nullish → null; messages: format «Срок действия цен — дата в формате ГГГГ-ММ-ДД», past «Срок действия цен не может быть раньше сегодняшнего дня», far «Срок действия цен — не дальше чем через год») and `individual.objects` (`z.number().int().min(1).max(INDIVIDUAL_FROM_MAX)` nullish, message «Объектов у клиента — целое число от 1 до 9 999»).
  - `ProposalDraft` gains `objects: string` (inside `individual`) and `validUntil: string`; `proposalRequestBody` sends `individual.objects` (number or null; empty → null) and `validUntil` (empty → null).
  - `type ProposalPrefill = { plan: ProposalPlan; extras: { ppk: boolean; equipment: boolean }; individual: ProposalIndividual | null; about: string | null; included: string[] | null }`; `proposalPrefillFromAudit(details: unknown): ProposalPrefill | null` — null for non-objects; unknown plan → "standard"; extras default true; individual via `normalizeIndividual`; about trimmed ≤ `ABOUT_MAX` else null; included strings only, ≤ 7 × 160 else null.
- [ ] **Step 1: Failing tests** — `validity.test.ts`: now = `2026-12-04T21:30:00Z` (00:30 MSK on 5 Dec) → `mskToday` "2026-12-05"; `validUntilError("2026-12-04", now)` "past", `("2026-12-05")` null, `("2027-12-06")` null (366 days), `("2027-12-07")` "far", `("2026-02-30")` "format", `("31.12.2026")` "format"; `validUntilLine("2026-12-31")` === `Цены действуют до 31 декабря 2026 г.`. `client-documents.test.ts`: schema accepts `validUntil: <today+10 in MSK>` and `objects: 120`; rejects `objects: 0`, `10000`, `2.5` with the message; rejects past date with the message; `proposalRequestBody` maps `objects: "120"` → 120, `""` → null, `validUntil: ""` → null; `proposalPrefillFromAudit` on a full details object (plan premium, extras {ppk:false,equipment:true}, individual with objects, about, included) returns them; on `{ plan: "x", individual: { tiers: [] } }` → plan "standard", individual null, extras both true; on `null`/`"x"` → null.
- [ ] **Step 2: Run** `node --import tsx --test src/lib/proposal/validity.test.ts src/lib/client-documents.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Schema `validUntil` uses `superRefine` with `validUntilError(value, new Date())`; `normalizeDesignVars` keeps `validUntil` only when `isValidUntilDate`.
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `КП: срок действия цен, объекты в запросе и заполнение по прошлому КП`.

### Task 3: KP design and PDF — network and validity lines, single-row note, one word, wrapped header

**Files:**
- Modify: `src/lib/proposal/design.ts`, `src/lib/proposal/pdf.ts`
- Test: `src/lib/proposal/design.test.ts`, `src/lib/proposal/pdf.test.ts`, `src/app/api/root/organizations/[id]/proposal/route.test.ts` (message constant only)

**Interfaces:**
- Consumes: Task 1 `individualNetworkLine`; Task 2 `validUntilLine`.
- Produces: `ProposalDesign["price"]` gains `network: string | null` and `validUntil: string | null`; `proposalComparisonRows(tiers, unit: "point" | "object" = "point")`; `PROPOSAL_OVERFLOW_MESSAGE = "КП не помещается на один лист A4 — сократите адресата, обращение, вступление или список «Что входит»"`.
- [ ] **Step 1: Failing tests.** `design.test.ts`: individual with `objects: 120` (Премиум, month) → `design.price.network` equals the Task 1 owner line; without objects → null; `validUntil: "2026-12-31"` → `price.validUntil` = Task 2 line, absent → null (also for a regular KP); one row → note lacks «зависит от общего количества объектов», two rows → contains it; individual Standard and VIP KPs: no «точк» in `JSON.stringify(design)` minus `seller`; regular KP: a comparison row label «Сотрудников на одну точку». `pdf.test.ts`: (a) owner case + objects + validity renders one page, boxes tagged `price-network` and `price-validity` exist inside the margins; (b) addressee of 200 chars and greeting of 120 chars of ordinary words → one page, every box inside the margins (today the `addressee`/`greeting` boxes run past `X + W` — RED); (c) addressee 200 × «Ш» and greeting 120 × «Ш» → `assert.throws(..., (e) => e instanceof ProposalOverflowError && e.message === PROPOSAL_OVERFLOW_MESSAGE)`; (d) `PROPOSAL_OVERFLOW_MESSAGE` equals the new text.
- [ ] **Step 2: Run** `node --import tsx --test src/lib/proposal/design.test.ts src/lib/proposal/pdf.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Note: one row → `Цена за один объект в месяц при оплате …, без НДС.`; network base = `rates[plan][individual.cycle]`; PDF draws `network` then `validUntil` as justified semibold body-size paragraphs (tags `price-network`, `price-validity`) between the table and the small notes; addressee and greeting wrap with `wrap()` at width `W` (addressee in the meta style, greeting in the heading style, line pitch as `for-line`).
- [ ] **Step 4: Run** the same plus `node --import tsx --test "src/app/api/root/organizations/[[]id]/proposal/route.test.ts"` — Expected: PASS.
- [ ] **Step 5: Commit** `КП: сумма на сеть, срок цен, одно слово, перенос адресата и обращения`.

### Task 4: Billing — period price function, quote and invoice at stored prices

**Files:**
- Modify: `src/lib/tariff-plans.ts`, `src/lib/plan-checkout.server.ts`, `src/lib/invoices/service.ts`
- Test: `src/lib/tariff-plans.test.ts`; Create: `src/lib/plan-checkout.individual.test.ts`, `src/lib/invoices/service.individual.test.ts` (vm harness, module mocks — pattern of `proposal/route.test.ts`)

**Interfaces:**
- Consumes: Task 1 `IndividualPrices`, `individualPeriodRub`, `individualPointPriceRub`.
- Produces:
  - `quotePlanChange({ ..., periodPrice?: (tier: PaidTier, cycle: BillingCycle, points: number) => number })` — default `planPeriodPriceRub(rates, …)`; used for the target and the current subscription.
  - `quoteCheckout({ ..., individual?: Pick<IndividualPrices, "plan" | "cycle" | "tiers"> | null })`; ok result gains `individualPriceRub: number | null`; mismatch → `{ ok: false, status: 400, code: "individual", error: "Индивидуальные цены согласованы для тарифа «Премиум», помесячно — выберите его или выставьте счёт по прайсу" }` (tariff name from `TIER_NAMES`, «за год» for year).
  - `createInvoiceOrder({ ..., individual?: … })` — passes it to `quoteCheckout`; with `quote.individualPriceRub !== null` no `resolveCheckoutDiscount` call (no promo, no lifetime) and the description gets `индивидуальная цена ${N} ₽ за точку в месяц`.
- [ ] **Step 1: Failing tests.** `tariff-plans.test.ts`: with `periodPrice = (t,c,p) => individualPeriodRub(...)` for premium/month — new (no current) amount 179 880 for 120 points; renew (current premium/month/120, paid until +10 days) amount 179 880, periodStart = paidUntil; upgrade 120 → 160 with 15 of 30 days left: differenceRub 27 960, amountRub `Math.round(27960 * remainingMs / (30 * DAY))`; for 6 fixed scenarios the result without `periodPrice` deep-equals the result with `periodPrice = planPeriodPriceRub` wrapper. `plan-checkout.individual.test.ts` (mocks: `@/lib/tariffs`, `@/lib/billing.server`, `@/lib/promo/offer` returning a 20 % promotion, `@/lib/db`): individual premium/month, target premium/month/120 → ok, `offer.priceRub` 179 880, `offer.promotion` null, `individualPriceRub` 1 499; target premium/year → 400 `code: "individual"` with the message; no `individual` → promotion applied as before (`offer.priceRub` = list amount −20 %). `service.individual.test.ts`: with a fake `quoteCheckout` returning an individual quote → `resolveCheckoutDiscount` never called, `paymentOrder.create` data `amountRub` 179 880, `promoCode` null, `lifetimeDiscountId` null, description contains «индивидуальная цена 1 499 ₽ за точку в месяц»; the call to `quoteCheckout` received `individual`; without individual → `resolveCheckoutDiscount` called once.
- [ ] **Step 2: Run** `node --import tsx --test src/lib/tariff-plans.test.ts src/lib/plan-checkout.individual.test.ts src/lib/invoices/service.individual.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** In `quoteCheckout`, when `individual` matches the target: `periodPrice` = stored-price rule for that tier+cycle, list price otherwise; `price = applyPromotion(change.amountRub, null)`.
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `Счёт: сумма по индивидуальным ценам из КП (только по запросу карточки)`.

### Task 5: Persistence and card APIs — stored prices, prefill context, link rows, audit

**Files:**
- Modify: `prisma/schema.prisma`, `src/lib/client-documents.server.ts`, `src/app/api/root/organizations/[id]/proposal/send/route.ts`, `src/app/api/root/organizations/[id]/invoices/route.ts`
- Create: `src/lib/proposal/link.ts` (+ `link.test.ts`), `src/lib/proposal/link.server.ts`
- Test: `src/app/api/root/organizations/[id]/proposal/route.test.ts`, Create `src/app/api/root/organizations/[id]/invoices/route.test.ts`

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces:
  - Prisma: `Organization.individualPricesJson Json?`; `model ClientProposalLink { id String @id @default(cuid()); organizationId String; organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade); vars Json; sentAt DateTime @default(now()); sentById String?; sentByName String?; openCount Int @default(0); firstOpenedAt DateTime?; lastOpenedAt DateTime?; @@index([organizationId, sentAt]) }`; `Organization.proposalLinks ClientProposalLink[]`.
  - `link.ts`: `signProposalLinkToken(id: string): string` (`<id>.<base64url HMAC-SHA256("kp-link:" + id)>`), `verifyProposalLinkToken(token: string): string | null`, `proposalLinkUrl(id: string, origin?: string): string` (`<origin>/kp/c/<token>`). Secret: export `proposalSecret()` from `token.ts`.
  - `link.server.ts`: `createProposalLink(args: { organizationId: string; vars: ProposalVars; sentById: string; sentByName: string | null }): Promise<string>`; `deleteProposalLink(id: string): Promise<void>`; `loadProposalLink(token: string): Promise<{ id: string; organizationId: string; vars: ProposalVars; sentAt: Date } | null>`; `registerProposalOpen(token: string, viewer: { staff: boolean }, now?: Date): Promise<"invalid" | "staff" | "counted">`; `lastProposalLink(organizationId: string): Promise<{ sentAt: string; openCount: number; lastOpenedAt: string | null } | null>`.
  - `client-documents.server.ts`: context `proposal.last: (ProposalPrefill & { sentAt: string }) | null`, `proposal.link` (from `lastProposalLink`), `invoice.individual: IndividualPrices | null`; `ClientProposalInput` gains `validUntil: string | null`; `sendClientProposal` creates the link before sending, appends `<p …>Посмотреть предложение в браузере: <a href="URL">URL</a></p>` after the message, deletes the link when `result.ok` is false, returns `linkId: string | null`; `saveIndividualPrices(organizationId: string, input: ClientProposalInput, sentBy: string | null): Promise<void>` (write `{ plan, cycle, tiers, objects, sentAt, sentBy }` or `Prisma.DbNull`); `issueClientInvoice` gains `individual: boolean` → no stored prices: `{ ok: false, status: 409, error: "Индивидуальные цены не сохранены: отправьте клиенту КП с индивидуальными ценами" }`; returns `individualPriceRub` with an ok result.
  - Send route: on success calls `saveIndividualPrices`; audit details add `addressee`, `greeting`, `about`, `included`, `validUntil`, `individual` (with objects) and, on success, `linkId`.
  - Invoices route: schema `individual: z.boolean().default(false)`; passes it; audit details add `individual` and `individualPriceRub`.
- [ ] **Step 1: Failing tests.** `link.test.ts`: round trip; tampered signature, foreign id with copied signature, missing dot, empty → null; URL starts with `<origin>/kp/c/`. Route tests (`proposal/route.test.ts`, mocks extended with `saveIndividualPrices` spy and `linkId`): success with individual → `saveIndividualPrices` called with the input; failed send (`result.ok: false`) → not called, audit action `client_proposal.send_failed` still has the new fields and no `linkId`; success audit has `about: null`/`included: null` when not sent, `validUntil`, `individual.objects`, `linkId`. `invoices/route.test.ts`: `individual: true` → `issueClientInvoice` receives `individual: true` and `promoCode: null`; 409 passthrough; audit has `individual` and `individualPriceRub`; default `individual: false`.
- [ ] **Step 2: Run** `node --import tsx --test src/lib/proposal/link.test.ts "src/app/api/root/organizations/[[]id]/proposal/route.test.ts" "src/app/api/root/organizations/[[]id]/invoices/route.test.ts"` — Expected: FAIL.
- [ ] **Step 3: Implement**; `npx prisma format && npx prisma validate && npx prisma generate`.
- [ ] **Step 4: Run** the same + `npm run typecheck` — Expected: PASS / exit 0.
- [ ] **Step 5: Commit** `КП: цены для счёта, ссылка на веб-версию, заполнение окна и аудит (новая колонка и таблица)`.

### Task 6: Web version — page, PDF, open beacon

**Files:**
- Create: `src/components/proposal/proposal-design-view.tsx`, `src/components/proposal/proposal-open-beacon.tsx`, `src/app/kp/c/[token]/page.tsx`, `src/app/kp/c/[token]/pdf/route.ts`, `src/app/api/kp/c/[token]/open/route.ts`
- Test: Create `src/components/proposal/proposal-design-view.test.tsx` (`renderToStaticMarkup`), `src/lib/proposal/link.server.test.ts` (vm harness, `@/lib/db` mock), `src/app/api/kp/c/[token]/open/route.test.ts`

**Interfaces:**
- Consumes: Task 3 design fields; Task 5 `loadProposalLink`, `registerProposalOpen`.
- Produces: `ProposalDesignView({ design, dateLabel, pdfHref }: { design: ProposalDesign; dateLabel: string; pdfHref: string })` (server component, no hooks); `ProposalOpenBeacon({ token }: { token: string })` (client: once per `sessionStorage` key `kp-open:<token>`, `fetch(…/open, { method: "POST", keepalive: true })`); page texts that are not in `design` (`Скачать PDF`, `Коммерческое предложение`) as constants in `src/lib/proposal/link.ts` (`PROPOSAL_WEB_LABELS`).
- [ ] **Step 1: Failing tests.** View: individual owner case with objects and validity → markup contains every row range, struck base (`line-through`), the network and validity lines, the note, «Что входит в «Премиум»» items, steps, disclaimer and `href` of the PDF; regular Standard KP → month/year rows and the comparison labels. `link.server.test.ts`: `registerProposalOpen` invalid token → "invalid" and no update; staff → "staff", no update; first open → update with `openCount: { increment: 1 }`, `firstOpenedAt: now`, `lastOpenedAt: now`; second open keeps `firstOpenedAt`. Open route: invalid → 404; staff session (ROOT, or viewer with sections) → `{ counted: false }`; anonymous → `{ counted: true }`.
- [ ] **Step 2: Run** `node --import tsx --test src/components/proposal/proposal-design-view.test.tsx src/lib/proposal/link.server.test.ts "src/app/api/kp/c/[[]token]/open/route.test.ts"` — Expected: FAIL.
- [ ] **Step 3: Implement.** Page: `export const dynamic = "force-dynamic"`, metadata robots noindex/nofollow, invalid → the same «Ссылка недействительна» screen as `/kp/[token]` (extract it to `src/components/proposal/proposal-invalid-link.tsx` and use it in both pages); content = `buildProposalContent(vars, await loadProposalContext(link.sentAt))`. PDF route: same content → `renderProposalPdfDocument`, `inline` (or `attachment` with `?download=1`), `Cache-Control: no-store`, filename `proposalFileName`. Open route: `getServerSession(authOptions)`; staff = `isRoot` or `platformViewerForSession(session)` with `superadmin` or sections.
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `КП: веб-версия по ссылке из письма и отметка об открытии`.

### Task 7: Dialogs, card tile, translations

**Files:**
- Modify: `src/components/root/client-documents-panel.tsx`, `src/i18n/messages/{ru,en,uz}.json`, `src/i18n/message-contract.d.ts` (generated)
- Test: Create `src/components/root/client-documents-panel.test.ts` (source guards, repo pattern)

**Interfaces:**
- Consumes: Tasks 1, 2, 5 context fields.
- Produces (i18n keys under `rootClientDocuments`): `proposal.objects`, `proposal.objectsHint`, `proposal.objectsError`, `proposal.networkPreview` («В КП: {line}»), `proposal.validUntil`, `proposal.validUntilHint`, `proposal.validUntilError`, `proposal.prefilled` («Заполнено по КП от {date}»), `proposal.restart`, `proposal.opened` (plural `{count}` + `{date}`), `proposal.notOpened`, `invoice.individual` («По индивидуальной цене из КП от {date}»), `invoice.individualHint` («Тариф и период — как в КП: {plan}, {cycle}. Промокод не применяется.»), `invoice.individualEstimate` («Ориентир: {amount} — {price} за точку в месяц. Точную сумму посчитаем по текущей подписке клиента.»).
- [ ] **Step 1: Failing test** `client-documents-panel.test.ts`: the panel renders from props (`const ctx = initial`, no `useState(initial)`); ProposalDialog has `data-testid="proposal-objects"`, `"proposal-network"`, `"proposal-valid-until"`, `"proposal-prefilled"`, `"proposal-restart"` and passes `objects`/`validUntil` into `proposalRequestBody`; InvoiceDialog has `data-testid="invoice-individual"`, sends `individual: useIndividual` and `promoCode: useIndividual ? null : …`, estimate via `individualPeriodRub`; KP tile uses `t("proposal.opened"` / `t("proposal.notOpened"`; every new key exists in ru, en and uz.
- [ ] **Step 2: Run** `node --import tsx --test src/components/root/client-documents-panel.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement**; reset («Начать заново») calls the KP-field setters with defaults; invoice switch on → tier/cycle from stored prices, Segmented hidden, hint line instead; `npm run i18n:types`.
- [ ] **Step 4: Run** the test + `npm run i18n:check` + `npm run typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `КП: поля окна, счёт по ценам КП, открытия в карточке (ru/en/uz)`.

## After the tasks

Local Postgres + dev server (minimal env, never `.env.shared`): dialog prefill/network/validity/invoice switch screenshots light and dark, send to a test address with SMTP off (logged), open `/kp/c/<token>` anonymously → counter 1, as ROOT → unchanged; PDF/web renders into `raw/`. Then `npm run typecheck`, `npm run test:gate`, `npm run i18n:check`, fresh review, evidence, verdict, PR, merge.
