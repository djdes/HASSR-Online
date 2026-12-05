# КП: отправка в Telegram и MAX, ссылка без входа, история, письмо для телефона (2026-12-05)

## Original task (owner, verbatim)

«Что можно улучшить предложи, может версткой а письме чтобы в мобильном лучше, копию в пдф опционально чекбокс перед отправкой по умолчанию стоит, сохранение отправленного кп если повторно в того же клиента зайти. Выделение жирным самых важных в тексте, возможность отправить в тг, в макс привязанный. Ссылку возможность скопировать и дать клиенту без авторизации посмотреть. Что еще в таком же направлении все продумай продолжи и сразу в прод, визуально фото покажи как завершилось.»

The owner asked for a decision-free run: think it through, build it, merge to `master` (deploys), and show screenshots of the result. Every call made on the owner's behalf is recorded in the ledger as a ruling and reported at the end.

## Findings that shape the design (master `b41f950c3`)

- **Window.** «КП для …» is `ProposalDialog` in `src/components/root/client-documents-panel.tsx`, inside the «Документы клиенту» panel of the client card `/root/organizations/[id]`.
  - Its body comes from `proposalRequestBody` and `clientProposalSchema` (`src/lib/client-documents.ts`).
  - Recipients come from `useRecipients(ctx.recipients)`; the letter comes from `MailFields`.
- **Send.** `POST /api/root/organizations/[id]/proposal/send` calls `sendClientProposal` (`src/lib/client-documents.server.ts`):
  - it renders the PDF;
  - it creates a `ClientProposalLink` row (`createProposalLink`);
  - it sends one email through `sendStaffEmail` (personal mailbox, system fallback);
  - it deletes the row if the email did not go.
  
  The route then saves the KP's individual prices for the invoice and writes the audit row `client_proposal.send`.
- **Email today.**
  - `renderEmailLayout(subject, …)`: the full subject becomes the band heading, about 4 lines at 25 px on a phone.
  - The body is the plain message, then «Посмотреть предложение в браузере: <long raw URL>», then «Вложение: …».
  - There is no plain-text part.
  - The PDF is always attached.
  - `enlargeEmailHtml` adds 2 px to every inline `font-size` between 11 and 16 px.
- **Web version.** `/kp/c/<id>.<hmac>` is public: no sign-in, signed token. It renders the stored vars. A beacon counts client opens; panel staff are not counted.
  - A link is created only when an email is sent: there is no way to get a link without emailing.
  - There is no way to revoke a link.
  - There is no history beyond «last link: N opens» on the tile.
- **Prefill.** It restores layout, plan, extras, individual prices, intro and «Что входит» from the last audit row. It does not restore the addressee, greeting, validity date, promo code, recipients or letter, although the audit already stores most of them.
- **Messengers.**
  - Client users can link Telegram (`User.telegramChatId`, our bot) and MAX (`MaxIdentity.privateChatId`, our bot). `loadClientContacts` already returns `telegram` / `max` flags per person.
  - Proven senders:
    - `sendTelegramMessage(chatId, html, { reply_markup, delivery })`, with retries and `TelegramLog`;
    - grammy `InputFile(bytes, name)` for documents;
    - `maxApi('/messages?chat_id=…', { text, format: "markdown", attachments })` with an `inline_keyboard` link button (mailing, channel posts);
    - MAX uploads `POST /uploads?type=…` → multipart → token (channel posts).
  - Telegram quiet hours defer a message only when `opts.userId` is passed.
- **Staff alerts.** The root panel has no notification bell. CRM alerts staff by Telegram when it is linked, otherwise by email (`src/lib/crm/notify.server.ts`).
- **Sheets.** The «Коротко», «Вопросы и ответы» and «Письмо» texts live in `src/lib/proposal/sheets.ts`. The PDF draws them through `PdfSheet.para` and `paraHeight` (`pdf-sheet.ts`, measured A4 fit). The web version draws them in `proposal-layout-views.tsx`.
- **Schema.** `ClientProposalLink` has `vars`, `sentAt`, `sentById`, `sentByName` and the open counters. Deploy applies additive schema changes only (`scripts/apply-safe-schema.cjs`), so nullable columns are safe.

## Design (binding)

### Model

- `ClientProposalLink` gets two nullable columns:
  - `channels Json?` — `{ email: string[]; telegram: string[]; max: string[]; link: boolean }`: where this KP actually went, with messenger entries as people's names;
  - `revokedAt DateTime?`.
- A revoked link is invalid everywhere: the page, the PDF and the beacon.
- Every way of giving a KP to the client (email, Telegram, MAX, copied link) creates one link row and writes one `client_proposal.send` audit row.
  - The audit row carries `channels` and `linkId`, plus the existing window fields.
  - It also carries the new fields `attachPdf`, `subject`, `message`, `to`, `telegram` and `max` (user ids).
  - On success the KP's individual prices are saved for the invoice, as email does today.

### Bold markup (one rule everywhere)

- `**text**` marks bold. A pair needs non-empty text between the markers. An unpaired `**` stays literal.
- A pure module `src/lib/proposal/rich-text.ts`:
  - `parseEmphasis(text)` returns `[{ text, strong }]`;
  - `stripEmphasis(text)`;
  - `emphasisHtml(text)` returns escaped HTML with `<strong>`;
  - `emphasisTelegram(text)` returns escaped HTML with `<b>`.
  - MAX gets the text as markdown, so `**` stays as is.
- `messageHtml` (the email paragraphs) renders `**…**` as `<strong>`, then linkifies inside each piece.

### Email (`src/lib/proposal/client-email.ts`, pure: body HTML, text and preheader; the server wraps it with `renderEmailLayout`)

- The band heading is «Коммерческое предложение». The subject is unchanged.
- The body, top to bottom:
  1. **Message paragraphs** with bold.
  2. **Facts block** on a soft background. Each row is a label and a bold value:
     - «Тариф» — «{planName}»;
     - «Стоимость» — `proposalSummary.price`;
     - «Пробный период» — «{N дней} — бесплатно и без карты».
     
     Under the rows, `design.price.validUntil` when it is set.
  3. **Button.** A full-width, table-based (bulletproof) button «Открыть предложение», `#5566f6`, linking to the web version.
  4. **Note.** A small line «Откроется в браузере, вход не нужен.»
  5. **Fallback.** A small muted line «Если кнопка не открывается, скопируйте ссылку: {url}» (`word-break:break-all`). The URL appears nowhere else.
  6. **Attachment.** «PDF-копия — во вложении: {fileName}», only when the PDF is attached.
- Plain-text part:
  - the message without markers;
  - the facts as `Label: value` lines, then validUntil;
  - `Открыть предложение: {url}`;
  - the attachment line when attached.
- Preheader: «Тариф «{planName}» · {price}».
- `proposalSummary(content)` (`src/lib/proposal/summary.ts`, pure) gives `{ planName, price, trial, validUntil }`:
  - regular price: «{year.monthly} в месяц за точку при оплате за год»;
  - individual price: «от {min} до {max} за объект в месяц {при оплате помесячно|за год}», or «{price} за объект в месяц …» when there is one price. Money uses `formatProposalRub`.
- The OG description and the email share this summary.

### Default message (`defaultProposalMessage`, pure, shared; replaces the server default)

```
Здравствуйте!

Направляем коммерческое предложение WeSetup{ для {company}} — {attached}: {contents}.

Первые **{N дней} — бесплатно и без карты**. Удобнее обсудить голосом — позвоните или напишите мне, созвонимся.

С уважением, {senderName}{\n{phone or email}}
```

- `{attached}`:
  - with the PDF: «оно во вложении (PDF) и по ссылке ниже»;
  - without it: «откройте его по ссылке ниже».
- `{contents}` by variant:
  - detailed: «стоимость, что входит в тариф и как начать»;
  - short: «цена и главное о сервисе на одном листе»;
  - faq: «ответы на частые вопросы, цена и как начать»;
  - letter: «коротко о сервисе, цена и как начать».
- The window recomputes the default whenever the variant or «Приложить PDF-копию» changes, as long as the text has not been edited by hand. Editing freezes it. «Начать заново» unfreezes it.

### Messenger delivery (`src/lib/proposal/messengers.server.ts`)

- **Telegram.**
  - One `sendTelegramMessage(chatId, emphasisTelegram(message) + "\n\n<a href=url>Открыть предложение</a>", { reply_markup: { inline_keyboard: [[{ text: "Открыть предложение", url }]] }, delivery: { organizationId, kind: "proposal", dedupeKey: null } })`.
  - No `userId`, so there is no quiet-hours deferral: a KP is sent by hand, like an email.
  - Then, if the PDF is attached, `sendTelegramDocument(chatId, { bytes, filename, caption: "PDF-копия коммерческого предложения" }, …)`. It is a new sibling of `sendTelegramAttachment` that takes bytes, with the same log and retry.
- **MAX.**
  - `maxApi('/messages?chat_id=…', { method: "POST", body: { text: message + "\n\n[Открыть предложение](url)", format: "markdown", attachments: [inline_keyboard link «Открыть предложение»] } })`.
  - Then, if the PDF is attached, `maxSendFile(chatId, bytes, filename)` (`src/lib/max/client.ts`):
    1. `POST /uploads?type=file` → `{url, token?}`;
    2. multipart `data` to `url` with the bot token;
    3. the token comes from `slot.token ?? response.token`;
    4. `POST /messages` with `{ type: "file", payload: { token } }`, retried up to 4 times (1, 2, 4, 8 s) while MAX answers `attachment.not.ready` / `not.processed`.
  - A file failure keeps the message: the outcome is ok, with a warning «PDF в MAX не загрузился — ушла ссылка».
- **Outcome per person.** `{ userId, name, ok: true } | { …, ok: false, error }`. When a bot is not configured, the outcome is `ok: false` with «Бот Telegram не настроен» or «Бот MAX не настроен».

### Send (`POST …/proposal/send`)

- Body: `clientProposalSchema` plus:
  - `to: string[]` (0–10, default []);
  - `subject` (required when `to` is not empty);
  - `message` (1–4000);
  - `attachPdf` (default true);
  - `telegram: string[]` and `max: string[]` (user ids, ≤ 20 each, default []).
- Errors:
  - no channel at all → 400 «Выберите, куда отправить КП: почта, Telegram или MAX»;
  - ids that are not active, non-archived, non-root users of this organization → 400 «Получатель в Telegram или MAX не найден — обновите страницу».
- `sendClientProposal({ organizationId, input, senderUserId, email: { to, subject } | null, message, telegram, max, attachPdf })`:
  1. Render the PDF. Overflow → 422, nothing is sent.
  2. Create the link.
  3. Send the email; its attachments are present only when `attachPdf` is on.
  4. Deliver to each Telegram and MAX person; a person whose messenger is no longer linked gets a failed outcome «Telegram не привязан» / «MAX не привязан».
  5. If anything was delivered, set the link's `channels` to what was delivered. Otherwise delete the link.
- Response:
  - delivered anywhere: 200 `{ ok: true, sentTo, via, from, fallbackReason, telegram: Outcome[], max: Outcome[], warnings }`;
  - nothing delivered: 503 `{ ok: false, error, telegram, max }`.
- Audit: `client_proposal.send` when delivered, otherwise `client_proposal.send_failed`. Prices are saved only when delivered.

### Copy link (`POST …/proposal/link`) and revoke (`DELETE …/proposal/links/[linkId]`)

- **POST link.**
  - Body: `clientProposalSchema`. The PDF is rendered only to check the A4 fit: overflow → 422, unknown org → 404.
  - It creates a link with `channels {email:[],telegram:[],max:[],link:true}`, writes the audit `client_proposal.send` with `channels` and `linkId`, and saves prices.
  - It returns `{ url, linkId }`.
- **DELETE link.**
  - It sets `revokedAt` for that organization's not-yet-revoked link. Otherwise → 404.
  - It writes the audit `client_proposal.revoke` `{ linkId }`.

### Context (`ClientDocumentsContext.proposal`)

- `messengers`: active, non-archived, non-root client users with Telegram and/or MAX linked. Each entry is `{ userId, name, position, isOwner, telegram, max }`; the owner comes first.
- `bots: { telegram, max }` — whether each bot is configured.
- `history`: the latest 10 links, newest first. Each item is `{ id, url, pdfUrl, sentAt, sentByName, layout, plan, channels, openCount, lastOpenedAt, revokedAt }`.
  - `channels` is `null` for old rows. For those, the email list is filled from the audit row with that `linkId`, when one exists.
- `last` gains `mine` (the last audit row was written by this staff member) and the delivery fields.
- `message` is dropped from the context. The window computes the default with `defaultProposalMessage`.

### Window (`ProposalDialog`)

- **Restore.** «Заполнено по КП от …» now also restores:
  - the addressee and greeting;
  - `validUntil`, only if still valid (`validUntilError` is null);
  - the promo code, only if still offered and the KP has no individual prices;
  - the email recipients, as selected (unknown addresses are added as manual);
  - the Telegram and MAX selections that are still linked;
  - `attachPdf`;
  - the subject and message, only when `mine`.
  
  The channels are restored only if the last KP had any. Otherwise the defaults apply (owner and accountant pre-selected, as today). Pure logic: `proposalSendStart(last, defaults)` in `client-documents.ts`. «Начать заново» resets all of it.
- **«Куда отправить».**
  - «Почта» is the existing picker.
  - «Telegram и MAX» shows one chip per linked person and messenger: «{name} · Telegram», «{name} · MAX», plus «владелец» for the owner. A chip is disabled when its bot is not configured.
  - With no linked people, a muted note «Никто из сотрудников клиента не привязал Telegram или MAX».
  - The hint: «Сообщение придёт от бота WeSetup с кнопкой «Открыть предложение»».
- **Text fields.**
  - «Тема» is shown only when an email recipient is selected.
  - «Текст сообщения» has a «Ж» button above it. The button wraps the selection in `**` (no selection: inserts `****` with the caret inside). The hint is «Выделите слова и нажмите «Ж» — в письме и в мессенджерах они будут жирными».
  - The mailbox line stays.
- **Checkbox.** «Приложить PDF-копию», on by default, with the hint «Без вложения клиент откроет КП по ссылке — там тоже есть «Скачать PDF».»
- **Buttons.**
  - «Скачать PDF» stays.
  - The new «Скопировать ссылку» creates the link and copies it (ClipboardItem with a promise, then `writeText`, then the manual fallback). It shows a box with the read-only URL and «Копировать», «Открыть» and «Поделиться». «Поделиться» appears only where `navigator.share` exists.
  - Toasts: «Ссылка скопирована — отправьте её клиенту»; on failure, «Не удалось скопировать — скопируйте ссылку вручную».
- **«Отправить КП».** It is enabled when there is a message and the draft is valid, and either an email recipient plus a subject or a messenger chip is selected.
  - Success toast: «КП отправлено: {emails}; Telegram — {names}; MAX — {names}», with the mailbox description.
  - Each failed person or channel gets a warning toast.

### Panel: «Отправленные КП» (under the tiles, only when `history` is not empty)

- Each row shows:
  - «{date, time} · {variant} · «{plan}» · {sender}»;
  - channels: «Почта: …», «Telegram: …», «MAX: …», «Ссылка», joined by « · », or nothing for unknown;
  - opens («Открыто N раз, последний раз {date}» / «Ещё не открывали»), or «Ссылка отключена {date}».
- Active rows have «Открыть» (new tab), «Скопировать ссылку», «PDF» (`/kp/c/<token>/pdf?download=1`) and «Отключить».
- «Отключить» asks first: «Отключить ссылку?» / «Клиент больше не откроет это КП по ссылке. Вернуть её нельзя — понадобится отправить КП заново.» Then it calls DELETE, shows the toast «Ссылка отключена» and refreshes.

### Bold in the KP sheets (PDF and web, same strings; «Подробно» unchanged)

`sheets.ts` marks the key facts with `**`:

- **«Коротко», bullets:**
  - «**{N журналов}** в одном сервисе — включаете нужные»;
  - «**QR-код на месте**: отсканировал телефоном — заполнил»;
  - «Не заполнили журнал — **руководителю придёт напоминание**»;
  - «Для проверки — **журналы по форме СанПиН** на печать».
- **«Вопросы и ответы», answers:**
  - «…: **{N журналов} в одном сервисе** вместо бумажных папок.»;
  - food: «Да. СанПиН 2.3/2.4.4282-26 **прямо разрешает** вести журналы в электронном виде.»; non-food: «Нет. Сотрудник **наводит камеру телефона на QR-код** — открывается форма журнала.»;
  - «Руководителю придёт **напоминание в Telegram и на почту**. Пропуск видно до проверки, а не на ней.»;
  - «**Журналы по форме СанПиН** — на печать или по QR-коду для просмотра без входа в сервис.»;
  - «Первые **{N дней} — бесплатно и без карты**. Не подойдёт — просто не продлевайте.»
- **«Письмо»:**
  - paragraph 2: «В WeSetup **журналы {kind} ведутся в телефоне**: …» and «Не заполнили журнал — **руководителю придёт напоминание** в Telegram и на почту.»;
  - paragraph 3: «…журналы по форме СанПиН **печатаются из сервиса** или открываются по QR-коду без входа.…»;
  - closing: «**Первые {N дней} — бесплатно и без карты**: …».

How each output draws the marks:

- **PDF.** `PdfSheet.para` / `paraHeight` draw marked values word by word: each word is measured in its own weight, the line wraps greedily, and runs of one weight are drawn together. Unmarked values keep today's path, so A4 fit and the boxes are still measured exactly.
- **Web.** A `<Rich>` element renders `<strong>`.
- **Text checks.** Tests that look for these phrases use `stripEmphasis`.

### Alert to the sender on the first open

- `registerProposalOpen` returns `"first"` when this call set `firstOpenedAt`; it is `updateMany … firstOpenedAt: null`, so only one call wins.
- On `"first"`, the beacon route calls `after(() => notifyProposalOpened(linkId))` (`src/lib/proposal/open-notify.server.ts`). It notifies the sender (`sentById`, active):
  - **Telegram**, when it is linked:
    ```
    <b>Клиент открыл КП</b>
    {company}
    {when, МСК} · КП от {sent date}: «{variant}», тариф «{plan}»
    <a href={origin}/root/organizations/{id}>Карточка клиента</a>
    ```
  - **Email** otherwise, to the sender's contact or login address unless it is technical. The subject is «Клиент открыл КП — {company}», with the same lines.
- Errors are logged and never affect the beacon. Staff opens, revoked links and repeat opens notify nobody.

### Link preview (`/kp/c/[token]` `generateMetadata`)

- For a valid link:
  - title «Коммерческое предложение WeSetup для {company}» (without « для …» if there is no company);
  - description «Тариф «{planName}» · {price} · {N дней} бесплатно»;
  - `openGraph { title, description, siteName: "WeSetup", type: "website", images: [{origin}/og/landing/ru] }`;
  - robots stays noindex.
- An invalid or revoked link keeps today's static metadata.
- The link is loaded once per request (`react.cache`).

### Copy fixes from the last review

- The «Подробно» hint becomes «Таблица цен, что входит и порядок подключения — самый полный вариант».
- The default letter now depends on the variant (`{contents}` above).

## Acceptance criteria

- **AC1 Email for phones.**
  - The KP email's band reads «Коммерческое предложение».
  - The body has the message with `<strong>` for `**…**`, the facts (tariff, price, trial, validity), the full-width button «Открыть предложение» to the link, «Откроется в браузере, вход не нужен.» and the small fallback URL.
  - No body sentence carries the raw URL.
  - There is a plain-text part and a preheader with tariff and price.
- **AC2 PDF copy checkbox.**
  - «Приложить PDF-копию» is on by default and is restored or reset like the other fields.
  - Off: the email has no attachment and no attachment line; Telegram gets no document; MAX gets no file.
  - On: all three carry the PDF.
  - The default text switches between «оно во вложении (PDF) и по ссылке ниже» and «откройте его по ссылке ниже» only while it is unedited.
- **AC3 History of sent KPs.**
  - The panel lists the client's last 10 KP links: date and time, variant, plan, sender, channels, opens or revoked state.
  - Each active row has «Открыть», «Скопировать ссылку», «PDF» and «Отключить».
  - «Отключить» sets `revokedAt`. The page, PDF and beacon then answer as invalid, and the row shows «Ссылка отключена {date}» with no actions.
- **AC4 Full restore on return.**
  - Opening the window again restores, from the last KP, the addressee, greeting, valid date (still valid only), promo (still offered and no individual prices only), recipients, messenger chips (still linked only) and the PDF checkbox.
  - The subject and message are restored when the same staff member sent it; otherwise the defaults are used.
  - «Начать заново» resets everything.
- **AC5 Bold.**
  - `**…**` is bold in the email (`<strong>`), Telegram (`<b>`, escaped) and MAX (markdown). The text part strips the markers, and unpaired markers stay literal.
  - The window has a «Ж» button and a hint, and the default text bolds «{N дней} — бесплатно и без карты».
  - The KP sheets «Коротко», «Вопросы и ответы» and «Письмо» draw the marked facts bold in the PDF (bold font for those words, A4 fit kept) and in the web version (`<strong>`).
  - «Подробно» is byte-for-byte the same.
- **AC6 Telegram and MAX.**
  - The window lists the client's people with linked Telegram or MAX.
  - Sending delivers the message with the «Открыть предложение» button, plus the PDF when attached, to each chosen person by our bot.
  - Email is optional when a messenger is chosen.
  - Foreign or unknown ids → 400.
  - Partial success → 200 with per-person outcomes and warnings, and the link keeps only what was delivered. Nothing delivered → 503, the link is deleted and prices are untouched.
- **AC7 Link without sending.**
  - «Скопировать ссылку» creates a public link to the window's current KP and copies it, or shows it for manual copy. «Открыть» and «Поделиться» are available where supported.
  - The link opens without sign-in, counts opens, appears in the history as «Ссылка», and writes the audit and prices.
  - Overflow → 422.
- **AC8 First-open alert.**
  - The first counted open of a link alerts its sender once: Telegram if linked, otherwise email, with the company, time, variant, plan and the client card link.
  - Staff opens, repeat opens and revoked links do not alert.
  - Failures never break the beacon.
- **AC9 Link preview.** A valid `/kp/c/<token>` has an OG title with the company, a description with tariff, price and trial, and an OG image. An invalid or revoked link gets the generic title. Both stay noindex.
- **AC10 Translations and copy.**
  - Every new UI string exists in `ru`, `en` and `uz`, and `npm run i18n:types` is current.
  - The «Подробно» hint no longer says «как сейчас».
  - The default letter names what the chosen variant contains.
- **AC11 Nothing else changes.**
  - The «Подробно» PDF and web, and the mass mailing `/kp/<token>`, are unchanged.
  - Invoice and package emails keep working; bold markup is the only new thing in `messageHtml`.
  - All existing tests pass.
- **AC12 Delivery.**
  - `npm run typecheck` and `npm run test:gate` are green; the i18n check passes.
  - A local live check with screenshots covers:
    - the window on desktop and phone;
    - the copied link opening for an anonymous visitor;
    - the email at phone width;
    - the history with a revoked row;
    - bold in the PDF and the web version;
    - Telegram requests recorded by a local fake Bot API.
  - The PR is merged to `master`, and production serves the merge SHA.

## Out of scope

- Draft saving for unsent KPs.
- Email open pixels.
- WhatsApp API.
- Editing an already sent KP behind its link.
- A notification bell in the root panel.

## Review focus (inputs the tests must pin)

1. A message containing `<script>`, `&` or quotes stays inert in the email and Telegram, `**` around a URL keeps the link working, and an unpaired `**` stays literal.
2. Telegram ids from another organization, or users who unlinked between page load and send: 400 or a failed outcome, never a send to a stranger.
3. Revoked links are invalid on the page, the PDF and the beacon, and alert nobody.
4. A restore whose valid date has passed, whose promo was withdrawn, or that was sent by another sender: those fields fall back to the defaults.
5. Bold words in the sheets: the A4 fit and the no-overlap box checks still pass for every sphere, regular and network.
