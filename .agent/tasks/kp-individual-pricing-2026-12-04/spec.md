# КП: индивидуальные цены по количеству объектов и новые тексты — frozen specification

## Original task (owner, 2026-12-04, verbatim)

> Сделай в админке в отправке клиентам КП возможность редактировать КП, указывать индивидуальные условия по кол-ву объектов, в примере указал цены со скидкой, т.е. в КП должны быть наши по умолчанию перечеркнутые и указаные например эти так как у клиента много точек и мы даём самые лучшее предложение для них, по текстам попункто простыми словами интегрируй чтобы умещалось на 1 страницу A4 и человеку было понятно читать и без ИИ слопа: "Программа позволяет обеспечивать контроль всех процессов производства, ведения документации и исполнения задач и бэкофисом(написать понятнее).
> КП вставить скидку от базовой какая цена была и какая стала ежемесячная,
> ниже опускаться не будем.
> В КП Тариф премиум в себя включает
> Полностью электронная ППК по принципам хассп включая: рабочие инструкции документированные процедуры, план рабороторных иследований и архив протоколов испытаний
> Реестр договоров и актов выполненных работ
> Контроль личных медицинский книжек.
> Простот в использование рядовыми сотрудниками
> есть возможность работы для нестабильных интернетов
> Есть встроенный ИИ отечественного производства, сайт добавлен в реестр ПО, Полная интеграция с MAX и работа при белых списках."

Handwritten example (image): `1-50 объект 2299`, `50-100 объектов 1799`, `100-150 объектов 1499`, `150 и более 1299`.
Screenshot: `/root/organizations/<id>` → «Документы клиенту» → «Отправить КП» (dialog «КП для ООО "БФС"»).

Clarifications from the owner in the conversation:
- «ниже опускаться не будем» is an internal note ("the price is as low as it gets"); it must NOT appear in the KP. No floor validation is requested.
- «Остальное делай как понял» — approves the proposal below.

## Approved design (what gets built)

Scope: the ROOT org-card KP dialog (`src/components/root/client-documents-panel.tsx` → `ProposalDialog`), its API (`/api/root/organizations/[id]/proposal` and `/send`), and the one-page KP PDF (`src/lib/proposal/{design,pdf,content}.ts`).

1. **Individual prices by number of objects** (optional, off by default). The admin switches on «Индивидуальные цены по количеству объектов» and edits rows `from N objects → price per object per month`. Defaults are the owner's example: 1 → 2 299 ₽, 50 → 1 799 ₽, 100 → 1 499 ₽, 150 → 1 299 ₽. The first row always starts at 1; each next row starts at a larger count; 1–6 rows.
2. **Ranges without overlaps**: row starts 1/50/100/150 render as «1–49», «50–99», «100–149», «150 и более».
3. **Crossed-out base price**: the selected tariff's list price per object per month for the chosen comparison cycle — «помесячно» (default; Премиум 4 990 ₽) or «за год» (Премиум 3 990 ₽/мес). Discount = round((1 − price ÷ base) × 100) %. A price not below the base is shown without strikethrough and with «—» instead of a discount.
4. **KP price section** with individual prices: heading «Индивидуальные цены для вашей сети», columns «Объектов» · «Обычная цена» (struck through) · «Ваша цена» · «Скидка», then the existing «Дополнительно» rows (if ticked). Note: price per one object per month for the chosen cycle, without VAT, depends on the total number of objects; payment terms as today. The disclaimer drops the public `wesetup.ru/pricing` reference (prices there differ).
5. **Promo code is not combined with individual prices**: the dialog disables the promo field while individual prices are on, and the server ignores `promoCode` when `individual` is present.
6. **Intro text («О сервисе»)**, editable in the dialog, default (food spheres): «WeSetup помогает контролировать всю работу производства и офиса: журналы ХАССП и СанПиН, документы и выполнение задач. Сотрудники отмечают сделанное с телефона, а руководитель видит, что и где не выполнено.» Non-food spheres get the same text without «производства»/«ХАССП». The second lead sentence is automatic: with individual prices — «Для вашей сети мы подготовили индивидуальные цены — они зависят от количества объектов.» (one row: «…индивидуальную цену.»); otherwise the current «Стоимость, состав тарифа и порядок подключения приведены ниже.». The new default intro replaces «Предлагаем заключить договор…» in every KP PDF (org card, mailing attachment, web PDF).
7. **«Что входит в «Премиум»»**: for the Premium tariff the two-tariff comparison table is replaced by a checklist, editable in the dialog (one item per line, up to 7 items × 160 chars). Default — the owner's points in plain words:
   - Электронная ППК по принципам ХАССП: рабочие инструкции, документированные процедуры, план лабораторных исследований и архив протоколов испытаний.
   - Реестр договоров и актов выполненных работ.
   - Контроль личных медицинских книжек сотрудников.
   - Простой интерфейс, понятный рядовым сотрудникам.
   - Работает при нестабильном интернете: записи сохраняются и уходят, когда появится связь.
   - Встроенный ИИ российской разработки, сервис в реестре российского ПО, полная интеграция с MAX и работа при белых списках.
   Standard and VIP keep the comparison table; when individual prices are on, its list-price row («В месяц при оплате за год») is hidden so the page shows only the individual prices.
8. **One A4 page**: the PDF keeps the "measure, then draw" auto-density. Input limits (intro ≤ 400 chars, list ≤ 7 × 160, ≤ 6 rows) are chosen so the worst case still fits; if a page ever overflows, the API answers 422 with a plain Russian message instead of a 500.
9. **Audit**: the send audit entry records the individual pricing (cycle and rows) next to plan/promo/extras.
10. **Not changed**: invoices and billing (individual prices do not flow into invoices — separate task), the `/kp/<token>` web version (its token never carried plan/extras), email bodies, tariff catalog, the public site.

## Acceptance criteria

- **AC1 — Pricing model.** A pure, client-safe module validates individual pricing (first row from 1, strictly increasing starts, 1–6 rows, integer prices 1…1 000 000, cycle month|year), builds non-overlapping range labels («1–49», «150 и более»), and computes discount percent against the base (`rates[plan][cycle]`); a price ≥ base yields no strikethrough and «—». Unit tests cover valid/invalid input, labels, rounding (owner example: base 4 990 → −54/−64/−70/−74 %; base 3 990 → −42/−55/−62/−67 %).
- **AC2 — KP content.** With `individual` set, `buildProposalContent(...).design` exposes the individual table (range, struck base, price, discount), the individual note (cycle wording, "без НДС", "зависит от общего количества объектов"), no promo discount note, no `wesetup.ru/pricing` in the disclaimer, and the comparison price row hidden. Without `individual` the existing price table output is unchanged. No text anywhere says «ниже не опускаемся» (or similar); no forbidden word «бланк». Tests cover these.
- **AC3 — Texts.** The default intro (food / non-food) and the automatic second sentence follow the design; a custom intro from the dialog is used as given (normalized, capped). For Premium the design carries «Что входит в «Премиум»» with the 6 default items or the custom list; Standard/VIP keep the comparison table. Tests cover defaults, custom values and caps.
- **AC4 — One A4 page.** PDF tests render (a) Premium + 4 default rows + both extras + long company name/addressee and (b) the worst case at the input limits (6 rows, 7 × 160-char items, 400-char intro, 80-char company name, Premium and Standard with individual prices) on exactly one page with every drawn box inside the margins, and the QR still ≥ 15 mm. Struck-through base prices are drawn. An overflow raises a typed error that the API maps to HTTP 422 with a Russian message. Evidence includes PNG renders of the owner's case.
- **AC5 — Dialog and API.** The org-card «КП для …» dialog has: the individual-prices switch; comparison cycle choice showing the base price; editable rows (start count, price) with live discount, add/remove (first row fixed at 1), inline validation that blocks preview/send; promo disabled with a hint while individual prices are on; editable intro; for Premium an editable «Что входит» list; reset-to-default for edited texts. `clientProposalSchema` validates the new fields (Zod 4) with Russian error messages; PDF download and send use them; the server ignores `promoCode` with individual prices; the audit details include `individual`. Schema tests cover valid/invalid payloads.
- **AC6 — Translations and design rules.** Every new visible dialog string exists in `src/i18n/messages/{ru,en,uz}.json` in the same commit and `message-contract.d.ts` is regenerated by `npm run i18n:types` (`npm run i18n:check` passes). New UI uses the existing dialog primitives and the single accent `#5566f6`, no new box borders on cards/chips, no glow/gradients, readable in light and dark themes.
- **AC7 — Checks and delivery.** `npm run typecheck` and `npm run test:changed` pass on the final tree (no skipped/disabled tests, no baseline edits); evidence (`evidence.md`, `evidence.json`, `raw/`) is recorded; a fresh verification pass returns PASS; the work merges into `master` through a green PR per AGENTS.md.

## Constraints

- Russian KP/PDF and API error texts stay in `src/lib` (document content, as today); dialog labels go through i18n.
- Always scope by organization (existing routes use `requireRoot()` + org id); no schema/DB changes.
- `ProposalVars` changes are additive and optional (mailing and token callers compile and render unchanged apart from the new default intro).
- Smallest defensible diff; follow `karpathy-guidelines`-style discipline: no speculative options.

## Non-goals

- Applying individual prices to invoices/subscriptions or the public pricing page.
- A free-form WYSIWYG editor for every KP text; only intro, Premium list and price rows are editable.
- Persisting individual conditions per client between dialog openings.
- A price floor or warning (owner: internal note only).

## Verification plan

1. Unit tests: new `src/lib/proposal/individual.test.ts`; extended `design.test.ts`, `pdf.test.ts`, `src/lib/client-documents.test.ts`.
2. `npm run typecheck`, `npm run test:changed`, `npm run i18n:check`.
3. Render the owner's case (ООО «БФС», Премиум, 4 rows, monthly base) and the worst case to PDF → PNG (`pdftoppm`), inspect visually, save under `raw/`.
4. If a local Postgres can be started, screenshot the dialog in light and dark themes; otherwise record why not.
5. Fresh verifier pass against the current tree → `verdict.json`.
