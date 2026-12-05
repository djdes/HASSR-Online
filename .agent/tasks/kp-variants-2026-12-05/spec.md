# КП: ещё три варианта на выбор перед отправкой (2026-12-05)

## Original task (owner, verbatim)

1. «Можно ли как о усилить кп? Разработай еще 3 варианта которые перед отправкой можно выбрать, там все простыми словами и написано по другому, гдето минимум текста, гдето другой стиль, продумай покритикуй сделай красиво»
2. After the critique and the three sketches («Коротко», «Вопросы и ответы», «Письмо»; rendered as real PDFs): «По окончанию в прод и дай ссылки на плф тут, перет отправкой выпадающий список с вариантами и там применяется и тд»

So: build the three sketched variants next to today's sheet, which becomes «Подробно» and stays as it is. The «КП для …» window gets a dropdown of the variants. The choice applies to everything the window produces: the PDF preview, the email attachment, the web version from the email link, the audit and the prefill of the next KP. When done: merge to `master` (deploys) and post the variant PDFs in the chat.

## Findings that shape the design (master `1b9846525`)

- **One render path for every sheet.** `renderProposalPdfDocument(content)` (`src/lib/proposal/pdf.ts`) produces every KP PDF:
  - the card preview (`POST …/proposal` → `renderClientProposal` → `renderProposalPdf(vars)`);
  - the send attachment (`sendClientProposal`);
  - the web PDF `/kp/c/<token>/pdf`;
  - the mailing token PDF `/kp/<token>/pdf`;
  - the mailing kind `kp`.
  
  So a `layout` in `ProposalVars` that flows into `ProposalContent` and is dispatched inside `renderProposalPdfDocument` reaches every card output. The mailing never sets it and stays classic.
- **The web version reads stored vars.** `ClientProposalLink.vars` stores `normalizeProposalVars(vars)` as JSON. `/kp/c/<token>` rebuilds the content from them. A normalized `layout` is therefore kept per sent KP. No DB schema change is needed: `layout` lives in the vars JSON and in the audit details JSON.
- **Window state and prefill.**
  - The window state lives in `ProposalDialog` (`src/components/root/client-documents-panel.tsx`).
  - The request body comes from `proposalRequestBody` and `clientProposalSchema` (`src/lib/client-documents.ts`).
  - The prefill comes from the last `client_proposal.send` audit row (`proposalPrefillFromAudit` → `proposalDialogFields`).
  - The audit is written by `…/proposal/send/route.ts`.
- **`design` lacks some numbers.** `ProposalDesign` has only formatted strings for prices. The letter's «около N ₽ в день» needs the yearly amount as a number. The variants' network sentences need the network totals as numbers; today they exist only inside the line «Для N объектов: было …, стало …, экономия …».
- **Per-industry copy already exists.**
  - `proposalSphereCopy(sphere)` gives `food`, `your` («вашего ресторана»), `who`, `qr` («fridge» | «poster») and `poster`.
  - The checked claims are «Устанавливать ничего не нужно» (`proposalSteps`) and «запись встаёт в журнал с именем того, кто заполнял».
  - A salon or a pool must never read about a fridge, «ХАССП» or СанПиН 2.3/2.4.4282-26.
- **The sketches** live in `/tmp/claude-0/s/580110746638/scratchpad/kpv/mock.ts` as throwaway files. They proved the three layouts fit one A4 page with the brand kit, and they showed two problems:
  - Regex parsing of the network line (`networkParts`) is fragile.
  - Fixed copy gets tight against the bottom zone in the network case.
  
  The real build therefore uses structured numbers and measure-and-fit.

## Approved design (what gets built)

### Model

- `ProposalLayout = "detailed" | "short" | "faq" | "letter"` (`types.ts`); `ProposalVars.layout?: ProposalLayout | null`. Absent means «Подробно».
- `PROPOSAL_LAYOUTS` (tuple, in this order) and `isProposalLayout` live in a small client-safe module `src/lib/proposal/layouts.ts`.
- `normalizeProposalVars` keeps `layout` only when it is `short`, `faq` or `letter`. `detailed` and garbage are dropped, so old callers and old link rows get the same object as before.
- `ProposalContent` gets `layout: ProposalLayout` (default `"detailed"`) and `sheet: ProposalSheet | null`.
  - `sheet` is `null` for «Подробно».
  - `ProposalSheet` is a discriminated union (`kind: "short" | "faq" | "letter"`) built by pure functions in `src/lib/proposal/sheets.ts` from `design`, the date, the company name, the sphere copy, the individual prices and `invoiceReady`.
- Every text a variant shows lives in its sheet: one source for the PDF, the web version and the tests.
- `ProposalDesign.price` gains three numbers. Classic output does not change.
  - `month.totalRub` (the monthly price) and `year.totalRub` (the yearly price), both after promo or promotion.
  - `networkTotals: { objects, beforeRub, afterRub } | null` from a new `individualNetworkTotals(individual, baseRub)` in `individual.ts`. `individualNetworkLine` is rewritten on top of it, and its output is unchanged.

### Copy (binding; `N` = `JOURNALS_TOTAL`, `D` = `TRIAL_DAYS`, words via `pluralRu`, `FS` = food ? «ХАССП и СанПиН» : «СанПиН», `Who` = `capitalize(copy.who)`, money via `formatProposalRub`)

Shared pieces:
- `extrasLine`: «Отдельно: {разработка программы производственного контроля — {ppk price}; датчики температуры с установкой — {equipment price}}.» The items are the extras shown in `design.price.extras`, in the same order. It is null when there are none.
- `discountNote`: `design.price.discountNote`. `validUntil`: `design.price.validUntil`.
- `cycleText`: «при оплате помесячно» | «при оплате за год» (`individual.cycle`).
- `ladder`: built only for individual prices with ≥ 2 rows. Each step is `{ range: tierRangeLabel, price, current }`. A step is `current` when `objects` is set and the step is `individualTierFor(objects)`. The caption is «Чем больше объектов в сети, тем ниже цена за каждый:» when every next price is lower than the one before, and «Цена за объект в месяц по числу объектов в сети:» otherwise.
- `objectsGen(n)`: «объекта/объектов/объектов» (after «Для n»).

**«Коротко» (`short`)**
- kicker: `design.forLine` ? «Предложение {forLine}» : «Коммерческое предложение»; date «{dateLabel} г.»; addressee: `design.addressee`.
- headline: [«Журналы {FS} —», «в телефоне сотрудников»]; sub: «Сотрудники отмечают сделанное с телефона, а вы сразу видите, что не сделано.»
- price:
  - Regular:
    - label «Тариф «{planName}» · при оплате за год»;
    - amount `year.monthly`;
    - unit [«в месяц», «за одну точку»];
    - note «или {month.monthly} в месяц при помесячной оплате · {year.total}» + «, экономия {year.saving}» when there is a saving.
  - Individual:
    - label «Ваша цена для сети · тариф «{planName}» · {cycleText}».
    - With objects: amount = the client's row price; unit [«в месяц», «за объект · {n} {объект/объекта/объектов} в сети»]; note «Вся сеть — {after} в месяц вместо {before}, экономия {before−after}.» (no saving → «Вся сеть — {after} в месяц.»).
    - Without objects: amount = the single price, or «от {lowest price}» when there are several rows; unit [«в месяц», «за один объект»]; note null.
- ladder, validUntil, discountNote, extrasLine.
- bullets:
  - «{N} {журнал…} в одном сервисе — включаете нужные»;
  - «QR-код на месте: отсканировал телефоном — заполнил»;
  - «Не заполнили журнал — руководителю придёт напоминание»;
  - «Для проверки — журналы по форме СанПиН на печать».
- cta:
  - title «Попробуйте {D} {дней} бесплатно»;
  - PDF text «Карта не нужна: отсканируйте QR-код или свяжитесь со мной — помогу подключиться.»;
  - web text «Карта не нужна. Нажмите кнопку или свяжитесь со мной — помогу подключиться.»

**«Вопросы и ответы» (`faq`)**
- kicker «Коммерческое предложение · тариф «{planName}»»; date; title «6 вопросов перед подключением»; subtitle: forLine ? «WeSetup {forLine}» : «WeSetup — электронные журналы»; addressee.
- intro «{design.greeting} Мы собрали короткие ответы на вопросы, которые обычно задают перед подключением.»
- questions:
  1. «Что это такое?» — «Электронные журналы {FS}: {N} {журнал…} в одном сервисе вместо бумажных папок.»
  2. «Как это работает?»
     - fridge: «На холодильнике — QR-наклейка. {Who} сканирует её телефоном и вносит температуру — запись встаёт в журнал с именем того, кто заполнял.»
     - poster: «{poster.place} {Who} сканирует его телефоном — открывается форма журнала. {poster.entry}»
  3. Food: «А так можно?» — «Да. СанПиН 2.3/2.4.4282-26 прямо разрешает вести журналы в электронном виде.»
     Non-food: «Нужно что-то устанавливать?» — «Нет. Сотрудник наводит камеру телефона на QR-код — открывается форма журнала.»
  4. «А если кто-то забудет?» — «Руководителю придёт напоминание в Telegram и на почту. Пропуск видно до проверки, а не на ней.»
  5. «Что показать проверяющему?» — «Журналы по форме СанПиН — на печать или по QR-коду для просмотра без входа в сервис.»
  6. «А если не подойдёт?» — «Первые {D} {дней} — бесплатно и без карты. Не подойдёт — просто не продлевайте.»
- price «Сколько стоит?»:
  - Regular:
    - table columns [«Как платить», «В месяц», «Экономия», «К оплате»];
    - rows «Помесячно» (month.monthly, «—», month.total) and «Сразу за год» (year.monthly, year.saving, year.total; highlighted);
    - note «Цена за одну точку (один адрес), без НДС. Скидка на все точки: {POINTS_DISCOUNT_LINE}.»
  - Individual:
    - ladder (a single row is shown as one step);
    - network «Для {n} {objectsGen} — {after} в месяц вместо {before}, экономия {saving}.» (no saving → «Для {n} {objectsGen} — {after} в месяц.»; no objects → none);
    - note «Цена за объект в месяц {cycleText}, без НДС.»
  - Plus validUntil, discountNote, extrasLine.
- steps «Как начать?»:
  - «Попробуйте» — «{D} {дней} бесплатно.»
  - «Договор» — «По ЭДО или сканами.»
  - «Оплата» — invoiceReady ? «По счёту, за месяц или за год.» : «Картой, за месяц или за год.»
  - «Доступ» — «1 рабочий день после оплаты.»

**«Письмо» (`letter`)**
- date «{dateLabel} г.»; kicker «Коммерческое предложение».
- addressBlock (right column, like a business letter):
  - The addressee is split into post and name: the trailing 1–3 capitalised words. If it cannot be split, it stays one line.
  - The company name goes between post and name when the addressee does not already contain it. With no split, it goes after the addressee.
  - With neither addressee nor company, the block is empty.
- greeting: `design.greeting`.
- paragraphs:
  1. «Коротко расскажу, как WeSetup упростит журналы {copy.your}.»
  2. «Бумажные журналы легко забыть заполнить или потерять, а перед проверкой их приходится разыскивать и дописывать. В WeSetup журналы {FS} ведутся в телефоне: {scenario} Не заполнили журнал — руководителю придёт напоминание в Telegram и на почту.»
     - fridge scenario: «на холодильнике висит QR-наклейка, сотрудник сканирует её и вносит температуру — запись встаёт в журнал с именем того, кто заполнял.»
     - poster scenario: «QR-плакат висит на рабочем месте, сотрудник сканирует его и вносит запись — она встаёт в журнал с именем того, кто заполнял.»
  3. «Перед проверкой ничего не нужно искать: журналы по форме СанПиН печатаются из сервиса или открываются по QR-коду без входа.» + food: « Вести их в электронном виде прямо разрешает СанПиН 2.3/2.4.4282-26.»
- price lines (the first is emphasised):
  - Regular:
    - «Стоимость — {year.monthly} в месяц за точку при оплате за год, это около {round(year.totalRub/365)} в день.»
    - «При помесячной оплате — {month.monthly} в месяц. Скидка на все точки: {POINTS_DISCOUNT_LINE}.»
  - Individual:
    - Several different prices: «Для вашей сети — индивидуальные цены: от {lowest} до {highest} за объект в месяц {cycleText}.» Otherwise: «Для вашей сети — индивидуальная цена: {price} за объект в месяц {cycleText}.»
    - Then, with objects: «Для {n} {objectsGen} это {after} в месяц вместо {before} — экономия {saving}.» (no saving → «Для {n} {objectsGen} это {after} в месяц.»). Without objects, with ≥ 2 falling prices: «Чем больше объектов в сети, тем ниже цена за каждый.»
    - Then validUntil.
  - Both: then discountNote and extrasLine.
- closing:
  - PDF «Первые {D} {дней} — бесплатно и без карты: зарегистрироваться можно по QR-коду ниже. Если удобнее, ответьте на это письмо или позвоните мне — помогу всё настроить.»
  - web: the same with «по кнопке ниже».
- regards «С уважением,»; signature: name, position, phone, email, «Фамилия И. О.» on a line when known.
- ps: «Начать можно с одной точки, а остальные подключить, когда убедитесь, что это удобно.» Individual: «с нескольких объектов».

### PDF

- Shared drawing toolkit `src/lib/proposal/pdf-sheet.ts`:
  - It moves from `pdf.ts` and re-exports: `PdfBox`, `ProposalPdfRender`, `ProposalOverflowError`, `PROPOSAL_OVERFLOW_MESSAGE` and the page constants.
  - A `PdfSheet` drawer records every drawn box in `bounds`. It has a dry mode and a density scale.
  - The fit function: measure at scale 1; if it fits, spread the free space over the layout's gaps (capped); else binary-search the scale down to 0.55; still no fit → `ProposalOverflowError`.
- One renderer per layout (`pdf-short.ts`, `pdf-faq.ts`, `pdf-letter.ts`), each `(content) => ProposalPdfRender`, all on the brand letterhead and footer card, after the approved sketches:
  - «Коротко»:
    - kicker/date/addressee;
    - a 2-line 30 pt headline;
    - a tinted price panel with a 46 pt amount;
    - the ladder as tiles with the client's step in indigo;
    - four check-mark bullets;
    - a bottom zone with a line, the CTA, the sender block and a 34 mm QR with its caption.
  - «Вопросы и ответы»:
    - title block;
    - Q&A cards two per row, numbered;
    - «Сколько стоит?» table or ladder;
    - a horizontal 4-step route;
    - a bottom zone with the sender block and a 24 mm QR.
  - «Письмо»:
    - date/kicker left and the address block right;
    - the centred greeting;
    - paragraphs;
    - a tinted price block with an indigo bar;
    - the closing;
    - signature with the line and a 27 mm QR right;
    - P.S.
  - Every layout has the disclaimer at the bottom.
- QR codes keep their size at every scale (≥ 15 mm, module ≥ 0.5 mm) and encode `design.contact.qrUrl`. The caption is `design.contact.qrCaption`.
- `renderProposalPdfDocument(content)` dispatches on `content.layout`. «Подробно» uses today's code unchanged.

### Web version

- `/kp/c/<token>` dispatches on `content.layout`:
  - `detailed` → `ProposalDesignView` (unchanged);
  - the others → new server components in `src/components/proposal/proposal-layout-views.tsx`.
- Each new component has the same header (logo, «Скачать PDF»), the sheet's texts, a CTA button to `design.contact.qrUrl` («Попробовать бесплатно»; with a promo code the line «Промокод {code}» under it), contacts, the disclaimer and the seller lines.
- Web-only labels go in `PROPOSAL_WEB_LABELS`.

### Window «КП для …»

- At the top (under the prefill strip) a `<select>` «Вариант КП» with «Подробно», «Коротко», «Вопросы и ответы», «Письмо». Under it is a one-line hint of the chosen variant.
- The initial value is the last sent KP's layout (prefill), else «Подробно». «Начать заново» resets it to «Подробно».
- Field visibility:

  | field | detailed | short | faq | letter |
  | --- | --- | --- | --- | --- |
  | Обращение | ✓ | – | ✓ | ✓ |
  | Вступление «О сервисе» | ✓ | – | – | – |
  | «Что входит в «Премиум»» | ✓ (Премиум) | – | – | – |

  All other fields stay for every layout. The extras label reads «Строки «Дополнительно» в таблице цен» for «Подробно» and «Дополнительные услуги в КП» otherwise.
- A hidden field is neither validated nor sent (`null`): short → no greeting; not detailed → no about and no included.
- Preview and send carry `layout`. `clientProposalSchema.layout` = `z.enum(PROPOSAL_LAYOUTS).default("detailed")`. `ClientProposalInput.layout` → `vars.layout`.
- The send audit details include `layout`. The prefill reads it (invalid → «Подробно»).

## Acceptance criteria

- **AC1 — Layout in the model.**
  - `PROPOSAL_LAYOUTS`/`isProposalLayout`.
  - `normalizeProposalVars` keeps `short|faq|letter` and drops `detailed`, absent and garbage.
  - `buildProposalContent` sets `layout` (default `detailed`) and `sheet` (`null` for detailed, the matching kind otherwise).
  - The existing content, design and PDF tests pass unchanged.
- **AC2 — Numbers in design.**
  - `month.totalRub`/`year.totalRub` equal the amounts behind `month.total`/`year.total` (with a promo too).
  - `individualNetworkTotals` returns `{ objects, beforeRub, afterRub }`, or null without valid objects.
  - `design.price.networkTotals` matches the numbers in `design.price.network`.
  - `individualNetworkLine` output is unchanged (existing tests).
- **AC3 — «Коротко» sheet.** Pure tests pin the copy above for:
  - regular «Стандарт» with saving;
  - individual «Премиум» with 120 objects (owner tiers 1/50/100/150 → 2 299/1 799/1 499/1 299: amount «1 499 ₽», current step «100–149», note «Вся сеть — 179 880 ₽ в месяц вместо 598 800 ₽, экономия 418 920 ₽.»; values via `formatProposalRub`);
  - without objects («от 1 299 ₽»);
  - a single row (no ladder, no «от»);
  - prices that do not fall (neutral caption);
  - promo (discountNote present);
  - extras (keyed labels);
  - a non-food sphere (no «ХАССП»).
- **AC4 — «Вопросы и ответы» sheet.** Pure tests pin:
  - the six questions for food (legal answer) and non-food (install answer, poster scenario with the sphere's `poster.place`/`entry`, no «холодильник», no «4282»);
  - the regular table and note with `POINTS_DISCOUNT_LINE`;
  - the individual ladder, network and note;
  - the steps with invoiceReady on and off.
- **AC5 — «Письмо» sheet.** Pure tests pin:
  - the address block split («Генеральному директору» / company / «Куликовой Виктории Викторовне»), no split, company already inside, neither;
  - the paragraphs per scenario and food flag;
  - the regular price lines with «около {round(year.totalRub/365)} в день»;
  - the individual lines (range ascending, single price, with/without objects);
  - PS by mode;
  - closing PDF vs web.
- **AC6 — Honesty sweep.**
  - For every layout × every sphere × regular/individual: no «бланк».
  - Individual sheets contain no «точк»; regular sheets mention «точк».
  - Non-food sheets contain no «ХАССП», «4282» or «холодильник».
  - Every price string of the regular sheets is one of `design.price` strings, except the letter's per-day amount.
- **AC7 — PDFs.** For each new layout:
  - all spheres with an 80-char name and a promo with a term, plus the worst case of the window, give one page with every box inside the margins, the QR ≥ 15 mm with module ≥ 0.5 mm, and the QR URL = `design.contact.qrUrl`;
    - the worst case: «Премиум», 6 rows, 120 objects, validity date, both extras, addressee 200 chars and greeting 120 chars of ordinary words, name 80 chars;
  - the flowing content never enters the layout's bottom zone;
  - the extracted PDF text contains the headline (short), the six questions (faq), the first paragraph (letter) and the sheet's main price;
  - the fit function throws `ProposalOverflowError` when nothing fits;
  - `renderProposalPdfDocument` dispatches by `content.layout`, and «Подробно» renders as before;
  - rendered PNGs (regular and network for each layout) are inspected visually and kept as evidence.
- **AC8 — Web version.**
  - `/kp/c/<token>` with stored `layout` renders that variant: its texts, the CTA link to `qrUrl`, «Скачать PDF» to the token PDF, the disclaimer.
  - Without `layout` it renders `ProposalDesignView` as before.
  - The component tests cover each layout regular and individual.
- **AC9 — Window.**
  - The dropdown with four variants and a hint; prefilled from the last send; reset by «Начать заново».
  - The field visibility per the table; hidden fields not validated and sent as null.
  - Preview and send bodies carry `layout`; the schema defaults to `detailed` and rejects other values.
  - Pure tests for `proposalRequestBody`/`proposalDialogFields`, a source guard for the panel, and route tests showing `layout` reaches `sendClientProposal`/`renderClientProposal`.
- **AC10 — Audit and prefill.**
  - Successful and failed sends record `layout` in the audit details.
  - `proposalPrefillFromAudit` returns it (missing or invalid → `detailed`).
- **AC11 — Translations and design rules.**
  - New window strings are in `src/i18n/messages/{ru,en,uz}.json`; `npm run i18n:types` is regenerated; `npm run i18n:check` passes.
  - The select uses the existing input style; one accent; light and dark screenshots of the window.
  - Russian KP texts live in `src/lib/proposal`.
- **AC12 — Checks and delivery.**
  - `npm run typecheck` and `npm run test:gate` pass on the final tree; no skipped tests.
  - Evidence and a fresh verification pass.
  - PR into `master` (no DB change); squash merge; deploy watched.
  - The variant PDFs (regular and network) are sent to the owner in this chat.

## Constraints

- Numbers come only from `design`, the tariff rates, the individual prices and constants. No invented figures.
- One word per sheet: «объект» with individual prices, «точка» otherwise.
- «Подробно» is untouched: same code path, same bytes logic.
- No DB schema change. `vars.layout` is optional, so old link rows and the mailing are unaffected.
- UI strings in three locales. Code and comments in English. No model identifiers in commits or PR.
- Never commit the regenerated `.agent/tasks/english-version-1375e736/raw/*.pdf`.

## Non-goals

- The mailing (`src/lib/mailing/kinds/kp.ts`), `/root/proposals`, the mailing web version `/kp/<token>` and the email HTML stay «Подробно».
- No change to «Подробно» copy (the «14 дней» / QR caption idea got no answer).
- No new journals or claims; no invoice dialog changes.

## Verification plan

- `node --import tsx --test` on the touched tests:
  - `src/lib/proposal/*.test.ts`;
  - `src/lib/client-documents.test.ts`;
  - the proposal route tests;
  - the panel and web view tests;
  - `src/app/kp/c/[[]token]/page.test.ts`.
- Then `npm run typecheck`, `npm run test:gate`, `npm run i18n:check`.
- Render the PDFs for the sample regular and network cases of each layout with a task script into `raw/`, convert them to PNG and inspect them.
- Screenshot the window (light and dark) with the dropdown on each variant.
