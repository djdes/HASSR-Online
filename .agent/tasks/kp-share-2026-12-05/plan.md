# КП: отправка в Telegram/MAX, ссылка, история, письмо для телефона — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give a KP to a client by email, Telegram, MAX or a copied public link. Keep a history with revoke and first-open alerts, restore the window fully, send a phone-friendly email, and use bold markup everywhere.

**Architecture:**
- Pure modules hold the copy and markup: `rich-text`, `summary`, `client-email`, and the defaults and restore logic in `client-documents.ts`.
- `link.server.ts` owns link rows: channels, revoke, history and the first open.
- `messengers.server.ts` delivers to Telegram and MAX.
- `client-documents.server.ts` orchestrates sending.
- The routes are thin.
- The UI in `client-documents-panel.tsx` uses all of the above.

**Tech Stack:** Next.js 16, React 19, Zod 4, Prisma 7, grammy, jsPDF, next-intl, node:test via tsx.

**Spec:** `.agent/tasks/kp-share-2026-12-05/spec.md`

## Global Constraints

- UI strings go through `src/i18n/messages/{ru,en,uz}.json` in one commit, followed by `npm run i18n:types`.
- Code and comments are in English. User-facing server copy (emails, Telegram, errors) is in Russian, as in the existing code.
- Every query is scoped by `organizationId`. Messenger targets must belong to the client organization.
- Email and Telegram side effects outside the main flow (the first-open alert) use `try/catch` and never fail the caller.
- «Подробно» and the mass mailing `/kp/<token>` must not change.
- Design system: one accent `#5566f6` and no new box borders. Chips use the existing recipient chip style.
- Checks: `npm run typecheck`, `npm run test:changed` / `test:gate`. Never run the full `npm test` manually. Never `--no-verify`.

## Review Focus

1. Message HTML injection and `**` around URLs (Task 1 tests).
2. Foreign or unlinked messenger ids (Task 6 route test, Task 5 outcome test).
3. Revoked links are invalid on the page, PDF and beacon, and alert nobody (Task 4 and Task 7 tests).
4. Restore with an expired date, a withdrawn promo or another sender (Task 3 tests).
5. Bold in the sheets keeps the A4 fit for every sphere (Task 8 runs the existing fit tests).

---

### Task 1: Bold markup

**Files:**
- Create: `src/lib/proposal/rich-text.ts`, `src/lib/proposal/rich-text.test.ts`
- Modify: `src/lib/client-documents.ts` (`messageHtml`), `src/lib/client-documents.test.ts`

**Interfaces — Produces:**
- `type EmphasisPart = { text: string; strong: boolean }`
- `parseEmphasis(text: string): EmphasisPart[]`
- `stripEmphasis(text: string): string`
- `emphasisHtml(text: string, strongStyle?: string): string` — escaped, `<strong style=…>`
- `emphasisTelegram(text: string): string` — escaped, `<b>`

**Steps:**
- [ ] Write the tests:
  - `parseEmphasis("a **b** c")` → `[{a ,false},{b,true},{ c,false}]`;
  - unpaired `"**a"` → one literal part `"**a"`;
  - `"****"` → literal;
  - `emphasisHtml("<b>&**x**")` → `"&lt;b&gt;&amp;<strong>x</strong>"`;
  - `emphasisTelegram("**<i>**")` → `"<b>&lt;i&gt;</b>"`.
  
  `client-documents.test.ts`:
  - `messageHtml("Первые **14 дней**")` contains `<strong`;
  - `messageHtml("**https://x.ru/a**")` has `<a href="https://x.ru/a"` inside `<strong` and no `*` in the href;
  - `<script>` stays escaped.
- [ ] Run `node --import tsx --test src/lib/proposal/rich-text.test.ts src/lib/client-documents.test.ts`. Expected: FAIL (module missing / no strong).
- [ ] Implement. `messageHtml` maps each paragraph through `parseEmphasis`, linkifies each part and wraps strong parts in `<strong style="color:#0b1024">`.
- [ ] Rerun. Expected: PASS. Commit «КП: жирное выделение **…** в тексте письма».

### Task 2: Summary and phone-friendly email body

**Files:**
- Create: `src/lib/proposal/summary.ts` (+`.test.ts`), `src/lib/proposal/client-email.ts` (+`.test.ts`)

**Interfaces:**
- Consumes: `ProposalContent` (`content.ts`), `ProposalIndividual`, `formatProposalRub`, `messageHtml`, `stripEmphasis`.
- Produces:
  - `proposalSummary(content: ProposalContent, individual: ProposalIndividual | null): { planName: string; price: string; trial: string; validUntil: string | null }`
  - `clientProposalEmail(args: { message: string; url: string; summary: ProposalSummary; attachment: string | null }): { heading: string; bodyHtml: string; text: string; preheader: string }`
  - `heading` = «Коммерческое предложение».

**Steps:**
- [ ] Write the summary tests on `sampleProposalContext()` content:
  - regular: `price` === `${design.price.year.monthly} в месяц за точку при оплате за год`;
  - individual `[{1,1990},{50,1490}]` year → «от 1 490 ₽ до 1 990 ₽ за объект в месяц при оплате за год» (money format from `formatProposalRub`);
  - single tier → no «от»;
  - `trial` === «14 дней — бесплатно и без карты» (NBSP-free plain words for email);
  - `validUntil` from design.
- [ ] Write the email tests:
  - body has the facts labels «Тариф», «Стоимость», «Пробный период», the button text «Открыть предложение» with `href="<url>"` and `width="100%"`, «Откроется в браузере, вход не нужен.» and «Если кнопка не открывается»;
  - the URL appears exactly twice (href + fallback);
  - no «Посмотреть предложение в браузере»;
  - `attachment: null` → no «во вложении: »; a string → «PDF-копия — во вложении: <name>» with the name escaped;
  - `text` has the message without `**`, `Тариф: «…»`, `Открыть предложение: <url>`;
  - preheader `Тариф «X» · price`.
- [ ] Run the tests. Expected: FAIL.
- [ ] Implement:
  - The facts are a `<table role="presentation" width="100%">` on `background:#f4f5fb`.
  - The button is a nested table with `width="100%"`, a `bgcolor` cell, and an `<a>` with `display:block;padding:15px 20px;font-size:16px;font-weight:700;color:#fff`.
  - Small lines use `font-size:12px` (the layout enlarges to 14).
- [ ] Rerun. Expected: PASS. Commit «КП: письмо для телефона — кнопка, главное о цене, текстовая часть».

### Task 3: Default letter and full restore (pure)

**Files:**
- Modify: `src/lib/client-documents.ts`, `src/lib/client-documents.test.ts`

**Interfaces — Produces:**
- `defaultProposalMessage(params: { companyName: string | null; sender: { name: string; phone: string | null; email: string | null }; layout: ProposalLayout; attachPdf: boolean }): string`
- `ProposalPrefill` gains:
  - `addressee: string | null`, `greeting: string | null`, `validUntil: string | null`, `promoCode: string | null`;
  - `subject: string | null`, `message: string | null`;
  - `to: string[]`, `telegram: string[]`, `max: string[]`;
  - `attachPdf: boolean`.
- `proposalLastSent(row: { createdAt: Date; details: unknown; userId?: string | null } | null, viewerId?: string | null)` → `(ProposalPrefill & { sentAt: string; mine: boolean }) | null`
- `type ProposalSendStart = { addressee: string; greeting: string; validUntil: string; promoCode: string; subject: string | null; message: string | null; to: string[] | null; telegram: string[]; max: string[]; attachPdf: boolean }`
- `proposalSendStart(last, defaults: { addressee: string | null; greeting: string; promoCodes: string[]; messengers: Array<{ userId: string; telegram: boolean; max: boolean }>; now: Date }): ProposalSendStart`
  - `subject`/`message` null → use defaults;
  - `to` null → default preselection.

**Steps:**
- [ ] Write the tests:
  - The default letter for each layout contains its `{contents}` phrase, `**14 дней — бесплатно и без карты**`, the sender name and the phone (or the email when there is no phone).
  - `attachPdf` true → «оно во вложении (PDF) и по ссылке ниже»; false → «откройте его по ссылке ниже».
  - `proposalPrefillFromAudit` reads the new fields. Garbage → defaults: `attachPdf` true, empty arrays, nulls.
  - `proposalSendStart`:
    - expired `validUntil` → "";
    - a promo not in `promoCodes`, or a promo with `individual` set → "";
    - `mine` false → `subject`/`message` null;
    - telegram ids of people no longer linked are dropped;
    - no channels in `last` → `to` null;
    - `last` null → the defaults.
- [ ] Run `node --import tsx --test src/lib/client-documents.test.ts`. Expected: FAIL.
- [ ] Implement it. Keep `proposalDialogFields` unchanged.
- [ ] Rerun. Expected: PASS. Commit «КП: окно восстанавливает прошлую отправку целиком; письмо по варианту и вложению».

### Task 4: Link rows — channels, revoke, history, first open

**Files:**
- Modify:
  - `prisma/schema.prisma` (`ClientProposalLink.channels Json?`, `revokedAt DateTime?`);
  - `src/lib/proposal/link.server.ts`, `src/lib/proposal/link.server.test.ts`.

**Interfaces — Produces:**
- `type ProposalLinkChannels = { email: string[]; telegram: string[]; max: string[]; link: boolean }`
- `createProposalLink({ …, channels?: ProposalLinkChannels | null }): Promise<string>`
- `setProposalLinkChannels(id: string, channels: ProposalLinkChannels): Promise<void>`
- `revokeProposalLink(organizationId: string, id: string, now?: Date): Promise<boolean>`
- `loadProposalLink` → null when `revokedAt` is set.
- `registerProposalOpen` → `"invalid" | "staff" | "counted" | "first"`. Revoked → `"invalid"`.
- `type ProposalHistoryItem = { id; url; pdfUrl; sentAt: string; sentByName: string | null; layout: ProposalLayout; plan: ProposalPlan; channels: ProposalLinkChannels | null; openCount: number; lastOpenedAt: string | null; revokedAt: string | null }`
- `listProposalHistory(organizationId: string, limit = 10): Promise<ProposalHistoryItem[]>`
- `normalizeLinkChannels(value: unknown): ProposalLinkChannels | null` (pure, exported)

**Steps:**
- [ ] Write the tests in the existing vm harness, extended with `revokedAt`, `channels`, `findMany` and `where.revokedAt`:
  - revoke → `loadProposalLink` null and `registerProposalOpen` "invalid";
  - revoking another org's id → false;
  - revoking twice → false;
  - the first client open → "first", the second → "counted";
  - staff → "staff" with no counters;
  - history maps layout/plan from vars (missing → detailed/standard) with the newest first;
  - `normalizeLinkChannels` drops garbage.
- [ ] Run `node --import tsx --test src/lib/proposal/link.server.test.ts`. Expected: FAIL.
- [ ] Implement, then run `npx prisma generate`.
- [ ] Rerun. Expected: PASS. Commit «КП: каналы ссылки, отключение, история, первое открытие» (`[full-tests]` is not needed: the gate escalates on the schema itself).

### Task 5: Messenger delivery

**Files:**
- Modify: `src/lib/telegram.ts` (`sendTelegramDocument`), `src/lib/max/client.ts` (`maxSendFile`, `maxSendMessage`)
- Create: `src/lib/proposal/messengers.server.ts` (+`.test.ts`), `src/lib/max/client.test.ts`

**Interfaces — Produces:**
- `sendTelegramDocument(chatId: string, args: { bytes: Uint8Array; filename: string; caption?: string }, opts?: TelegramSendOptions): Promise<boolean>`
- `maxSendFile(chatId: string, bytes: Uint8Array, filename: string, deps?: { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> }): Promise<void>`
- `type MessengerOutcome = { userId: string; name: string; ok: true; warning?: string } | { userId: string; name: string; ok: false; error: string }`
- `proposalTelegramText(message: string, url: string): string`
- `proposalMaxText(message: string, url: string): string`
- `sendProposalTelegram(target: { userId; name; chatId: string | null }, args: { organizationId: string; message: string; url: string; pdf: { bytes: Uint8Array; filename: string } | null }): Promise<MessengerOutcome>`
- `sendProposalMax(target: { userId; name; chatId: string | null }, args: { message: string; url: string; pdf: … | null }): Promise<MessengerOutcome>`

**Steps:**
- [ ] Write the tests:
  - `proposalTelegramText("**Цена** <x>", url)` === `<b>Цена</b> &lt;x&gt;\n\n<a href="url">Открыть предложение</a>`.
  - `proposalMaxText` keeps `**` and ends with `[Открыть предложение](url)`.
  - `sendProposalTelegram` with mocked `@/lib/telegram` (vm harness):
    - a message with `reply_markup.inline_keyboard[0][0].url === url`;
    - then a document when there is a pdf;
    - none without it;
    - a null chatId → `{ ok:false, error:"Telegram не привязан" }`;
    - an unconfigured bot (the env token is empty) → «Бот Telegram не настроен».
  - `sendProposalMax`:
    - text + keyboard;
    - a file failure → ok with `warning` «PDF в MAX не загрузился — ушла ссылка».
  - `maxSendFile` with a fake fetch:
    - `/uploads?type=file`, then a multipart POST to the slot URL with `Authorization`, then `/messages?chat_id=` with `{type:"file",payload:{token}}`;
    - an `attachment.not.ready` 400 is retried, then succeeds.
- [ ] Run them. Expected: FAIL.
- [ ] Implement:
  - `maxSendFile` uses `maxConfig()` with an injectable fetch and sleep.
  - `sendTelegramDocument` mirrors `sendTelegramAttachment` with `new InputFile(Buffer.from(bytes), filename)`.
- [ ] Rerun. Expected: PASS. Commit «КП: отправка в Telegram и MAX ботом — кнопка и PDF».

### Task 6: Server orchestration, context, routes

**Files:**
- Modify: `src/lib/client-documents.server.ts` (+test), `src/app/api/root/organizations/[id]/proposal/send/route.ts`, `route.test.ts`
- Create: `src/app/api/root/organizations/[id]/proposal/link/route.ts`, `src/app/api/root/organizations/[id]/proposal/links/[linkId]/route.ts` (+tests in `route.test.ts`)

**Interfaces:**
- Consumes: Tasks 2–5.
- Produces:
  - `sendClientProposal(args: { organizationId; input; senderUserId; email: { to: string[]; subject: string } | null; message: string; telegram: string[]; max: string[]; attachPdf: boolean })`
    → `Promise<null | { result: StaffEmailResult | null; telegram: MessengerOutcome[]; max: MessengerOutcome[]; warnings: string[]; linkId: string | null; delivered: { email: string[]; telegram: string[]; max: string[] } }>`
    - throws `ProposalRecipientError` (unknown ids).
  - `createClientProposalLink(organizationId, input, senderUserId): Promise<null | { linkId: string; url: string; warnings: string[] }>`
  - The context gains `proposal.messengers`, `proposal.bots`, `proposal.history`, `proposal.last.mine`; `proposal.message` is removed.

**Steps:**
- [ ] Write the server tests (harness extended with `user.findMany`, `messengers.server`, link `setProposalLinkChannels`):
  - email only → link channels `{email:[…]}`;
  - `attachPdf:false` → `sendStaffEmail` gets no attachments and the html has no «во вложении»;
  - email fails but telegram ok → link kept with channels `telegram:[name]`;
  - everything fails → link deleted;
  - unknown id → throws `ProposalRecipientError`;
  - `createClientProposalLink` → channels `{link:true}`.
- [ ] Write the route tests:
  - no channels → 400;
  - only telegram → 200;
  - `subject` missing with `to` → 400;
  - partial → 200 with `telegram` outcomes and warnings;
  - nothing → 503;
  - audit details have `channels`, `attachPdf`, `message`, `telegram`;
  - link route: 200 `{url}`, audit `channels.link`, prices saved, overflow 422;
  - revoke route: 200 + audit `client_proposal.revoke`; unknown → 404.
- [ ] Run them. Expected: FAIL.
- [ ] Implement.
- [ ] Rerun with `npm run typecheck` as well. Expected: PASS. Commit «КП: отправка по каналам, ссылка без письма, отключение ссылки».

### Task 7: First-open alert and link preview

**Files:**
- Create: `src/lib/proposal/open-notify.server.ts` (+test)
- Modify: `src/app/api/kp/c/[token]/open/route.ts`, `src/app/kp/c/[token]/page.tsx`, `page.test.ts`

**Interfaces — Produces:**
- `proposalOpenedText(args: { company: string | null; openedAt: Date; sentAt: Date; layoutLabel: string; planName: string; cardUrl: string }): { subject: string; telegramHtml: string; emailHtmlBody: string }`
- `notifyProposalOpened(linkId: string, now?: Date): Promise<"telegram" | "email" | "skipped">`
- `generateMetadata({ params })` in the page.

**Steps:**
- [ ] Write the tests:
  - text: the company is escaped, the time is MSK `DD.MM.YYYY, HH:MM`, the card URL is present;
  - notify: Telegram when linked, otherwise email to a non-technical address, otherwise skipped; an inactive sender → skipped; a thrown error → "skipped" and logged;
  - the beacon route calls `after` only for "first" (vm harness with a mocked `next/server` `after`);
  - `generateMetadata` for a valid link: the title has the company, the description has «Тариф «…»», og images; an invalid link → the static title.
- [ ] Run them. Expected: FAIL.
- [ ] Implement.
- [ ] Rerun. Expected: PASS. Commit «КП: письмо продавцу о первом открытии; превью ссылки в мессенджерах».

### Task 8: Bold in the KP sheets

**Files:**
- Modify:
  - `src/lib/proposal/sheets.ts`, `src/lib/proposal/pdf-sheet.ts`;
  - `src/components/proposal/proposal-layout-views.tsx`;
  - tests `sheets.test.ts`, `pdf-sheet.test.ts`, `pdf-variants.test.ts`, `proposal-layout-views.test.ts`.

**Interfaces:**
- `PdfSheet.para` / `paraHeight` accept marked values.
- A new private `richRows(value, width, style)`.
- The web `<Rich text>`.

**Steps:**
- [ ] Write the tests:
  - The sheets contain the marked phrases from the spec; `stripEmphasis` gives the old wording where it is unchanged.
  - The PDF of a marked paragraph uses the bold font: draw with a spy on `doc.setFont` and check the bold weight around the marked word.
  - `paraHeight` with markers ≥ the plain height.
  - The existing fit and overlap tests for every sphere and layout stay green.
  - The web view renders `<strong>` for marked text and no literal `**`.
- [ ] Run them. Expected: FAIL.
- [ ] Implement.
- [ ] Rerun the proposal tests. Expected: PASS. Commit «КП: главное в листах «Коротко», «Вопросы и ответы», «Письмо» — жирным».

### Task 9: Window, panel history, translations

**Files:**
- Modify: `src/components/root/client-documents-panel.tsx`, `client-documents-panel.test.ts`, `src/i18n/messages/{ru,en,uz}.json`, `message-contract.d.ts` (generated)

**Steps:**
- [ ] Write the source tests (panel test):
  - the dialog uses `proposalSendStart(`, `defaultProposalMessage(`;
  - `data-testid` ∈ {`proposal-attach`, `proposal-messengers`, `proposal-bold`, `proposal-copy-link`, `proposal-link-box`, `proposal-share`, `proposal-history`, `proposal-history-revoke`};
  - `navigator.share` is guarded;
  - `ClipboardItem` has a fallback;
  - the send body has `attachPdf`, `telegram`, `max`;
  - every new key exists in ru/en/uz.
- [ ] Run them. Expected: FAIL.
- [ ] Implement the UI and translations, then run `npm run i18n:types`.
- [ ] Rerun with `npm run typecheck`. Expected: PASS. Commit «КП: окно — Telegram/MAX, вложение, жирный, ссылка; история отправленных».

### Task 10: Live check and evidence

- [ ] Run Postgres and `prisma db push` locally, seed a client org with an owner (email plus `telegramChatId` plus `MaxIdentity`), start the dev server with:
  - `TELEGRAM_BOT_TOKEN=test`;
  - `TELEGRAM_API_ROOT=http://127.0.0.1:<fake>` (a fake Bot API recording requests);
  - SMTP to a local sink.
- [ ] Playwright, desktop and phone:
  - open the window and check the restore;
  - pick Telegram, untick the PDF, use bold, send;
  - copy the link → open it in an anonymous context → first open → the sender is alerted (fake Telegram records it);
  - in the history, revoke → the link shows «Ссылка недействительна».
- [ ] Screenshots:
  - the window (desktop and phone);
  - the email HTML at 375 px;
  - the history;
  - the web version and the PDF with bold;
  - the fake Telegram request log.
- [ ] Write `evidence.md` and `evidence.json` and the raw logs, then do the fresh verification.
