import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

/*
 * «Документы клиенту» в карточке клиента (2026-12-04): окно КП — «Объектов у
 * клиента» со строкой «В КП: …», «Цены действуют до», заполнение по прошлому
 * КП и «Начать заново»; окно счёта — «По индивидуальной цене из КП»; плитка
 * КП — открытия веб-версии. Логика — в чистых функциях `client-documents.ts`
 * (там и тесты); здесь — что панель их подключает, и тексты во всех языках.
 */

const SOURCE = readFileSync(path.join(process.cwd(), "src/components/root/client-documents-panel.tsx"), "utf8");

function block(name: string): string {
  const start = SOURCE.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} not found`);
  const next = SOURCE.indexOf("\nfunction ", start + 1);
  return SOURCE.slice(start, next === -1 ? undefined : next);
}

test("панель рисуется из свежих props: после router.refresh() — новые данные", () => {
  assert.match(SOURCE, /const ctx = initial;/);
  assert.doesNotMatch(SOURCE, /useState\(initial\)/);
});

test("окно КП: объекты, строка на сеть, срок цен, заполнение по прошлому КП и «Начать заново»", () => {
  const dialog = block("ProposalDialog") + block("IndividualPricesEditor");
  for (const id of ["proposal-objects", "proposal-network", "proposal-valid-until", "proposal-prefilled", "proposal-restart"]) {
    assert.ok(dialog.includes(`data-testid="${id}"`), id);
  }
  // Объектов по умолчанию — объекты кабинета клиента (2026-12-10).
  assert.match(dialog, /proposalDialogFields\(ctx\.proposal\.last, \{ about: ctx\.proposal\.about \}\)/);
  assert.match(dialog, /proposalDialogFields\(null, \{ about: ctx\.proposal\.about \}\)/, "«Начать заново» — поля по умолчанию");
  assert.match(dialog, /proposalNetworkPreview\(/);
  assert.match(dialog, /objectsDraftError\(/);
  assert.match(dialog, /validUntilError\(/);
  assert.match(dialog, /validUntilBounds\(/);
  assert.ok(dialog.includes("individual: { on: individualOn, cycle, tiers, objects, ...(setupLayout ? { look } : {}) }"), "вид блока цен — только у вариантов СЕТАП");
  assert.doesNotMatch(dialog, /objects: ""/, "no placeholder objects");
  assert.doesNotMatch(dialog, /validUntil: ""/, "no placeholder validity date");
});

test("окно счёта: переключатель цен КП, тариф и период из КП, промокод не уходит, ориентир по цене КП", () => {
  const dialog = block("InvoiceDialog");
  assert.ok(dialog.includes('data-testid="invoice-individual"'));
  assert.match(dialog, /invoiceDialogDefaults\(ctx\.invoice\)/);
  assert.match(dialog, /invoiceDraft\(\{/);
  assert.match(dialog, /: \{ \.\.\.draft\.body, payerEmail, useBalance: useBalance && balanceRub > 0 \}/);
  assert.match(dialog, /t\("invoice\.individual", \{ date: fmtDate\(stored\.sentAt\) \}\)/);
});

test("окно счёта: разовая услуга — наименование, ед. изм., цена, скидка в % или ₽; галочка «На фирменном бланке»", () => {
  const dialog = block("InvoiceDialog");
  assert.match(dialog, /\$\{base\}\/invoices\/service/);
  assert.match(dialog, /unit: serviceUnit, priceRub: servicePrice, \.\.\.serviceDiscountBody/);
  assert.ok(dialog.includes('data-testid="invoice-branded"'));
  assert.match(dialog, /JSON\.stringify\(\{ to, subject, message, plain, branded \}\)/);
  const fields = block("ServiceInvoiceFields");
  for (const id of ["invoice-service-title", "invoice-service-unit", "invoice-service-price", "invoice-service-discount"]) assert.ok(fields.includes(`data-testid="${id}"`), id);
});

test("окно счёта: выключили цены КП — точки как сегодня, включили — снова объекты из КП", () => {
  const dialog = block("InvoiceDialog");
  assert.match(dialog, /setUseIndividual\(on\);\s*setPoints\(invoiceDefaultPoints\(ctx\.invoice, on\)\);/);
});

test("плитка КП: открытия веб-версии последнего КП или «Ссылку ещё не открывали»", () => {
  assert.match(SOURCE, /t\("proposal\.opened", \{ count: ctx\.proposal\.link\.openCount/);
  assert.match(SOURCE, /t\("proposal\.notOpened"\)/);
  assert.ok(SOURCE.includes('data-testid="proposal-opens"'));
});

test("окно КП: список вариантов с подсказкой, поля по варианту, заполнение по прошлому КП и «Начать заново»", () => {
  const dialog = block("ProposalDialog");
  assert.ok(dialog.includes('data-testid="proposal-layout"'), "the dropdown");
  assert.match(dialog, /PROPOSAL_LAYOUTS\.map\(/, "all four variants");
  assert.match(dialog, /t\(`proposal\.layouts\.\$\{value\}`\)/, "variant names from the dictionary");
  assert.match(dialog, /t\(`proposal\.layoutHints\.\$\{layout\}`\)/, "the hint of the chosen variant");
  assert.match(dialog, /useState<ProposalLayout>\(start\.layout\)/, "prefilled from the last KP");
  assert.match(
    dialog,
    /function restart\(\) \{\s+const fields = proposalDialogFields\(null, \{ about: ctx\.proposal\.about \}\);[^}]*setLayout\(fields\.layout\);/,
    "«Начать заново» resets the variant",
  );
  assert.ok(dialog.indexOf('data-testid="proposal-layout"') < dialog.indexOf('t("proposal.plan")'), "the dropdown is above «Тариф»");
  // Обращение — кроме «Коротко»; вступление и «Что входит» — только у «Подробно».
  assert.match(dialog, /\{layout !== "short" \? \(\s*<Field label=\{t\("proposal\.greeting"\)\}/);
  assert.match(dialog, /\{layout === "detailed" \? \(\s*<TextBlock\s+id="proposal-about"/);
  assert.match(dialog, /\{layout === "detailed" && plan === "premium" \? \(\s*<TextBlock\s+id="proposal-included"/);
  assert.equal((dialog.match(/<TextBlock\s+id="proposal-(about|included)"/g) ?? []).length, 2, "no other copies of the hidden fields");
  assert.match(dialog, /const includedError = layout === "detailed" && plan === "premium" \? includedDraftError\(/, "a hidden list is not validated");
  assert.match(dialog, /t\(layout === "detailed" \? "proposal\.extras" : "proposal\.extrasOther"\)/, "the extras label follows the variant");
  // «Подробная», «Краткое», «Холодная рассылка» — без строк «Дополнительно» (свои услуги текстом).
  assert.match(dialog, /\{!SETUP_LAYOUTS\.has\(layout\) \? \(\s*<div>\s*<div className="mb-1\.5[^"]*">\{t\(layout === "detailed"/);
  assert.match(dialog, /proposalRequestBody\(\{\s*layout,/, "the variant goes to the PDF and the send");
});

test("варианты КП — тексты во всех словарях (ru, en, uz)", () => {
  for (const locale of ["ru", "en", "uz"]) {
    const messages = JSON.parse(readFileSync(path.join(process.cwd(), `src/i18n/messages/${locale}.json`), "utf8")) as {
      rootClientDocuments: { proposal: Record<string, unknown> };
    };
    const proposal = messages.rootClientDocuments.proposal;
    for (const key of ["layout", "extrasOther"]) {
      assert.equal(typeof proposal[key], "string", `${locale}: proposal.${key}`);
      assert.ok((proposal[key] as string).trim(), `${locale}: proposal.${key} is empty`);
    }
    for (const group of ["layouts", "layoutHints"]) {
      const values = proposal[group] as Record<string, unknown> | undefined;
      for (const layout of ["detailed", "short", "faq", "letter", "full", "brief", "cold", "email", "full2"]) {
        assert.equal(typeof values?.[layout], "string", `${locale}: proposal.${group}.${layout}`);
        assert.ok((values?.[layout] as string).trim(), `${locale}: proposal.${group}.${layout} is empty`);
      }
    }
  }
  const ru = JSON.parse(readFileSync(path.join(process.cwd(), "src/i18n/messages/ru.json"), "utf8")) as { rootClientDocuments: { proposal: Record<string, Record<string, string> | string> } };
  const proposal = ru.rootClientDocuments.proposal;
  assert.equal(proposal.layout, "Вариант КП");
  assert.deepEqual(proposal.layouts, {
    detailed: "Подробно",
    short: "Коротко",
    faq: "Вопросы и ответы",
    letter: "Письмо",
    full: "Подробная (СЕТАП, 2 листа)",
    brief: "Краткое (СЕТАП)",
    cold: "Холодная рассылка (СЕТАП)",
    email: "Email (СЕТАП)",
    full2: "Подробная V2 (СЕТАП, 2 листа в стиле Email)",
  });
  assert.equal(proposal.extrasOther, "Дополнительные услуги в КП");
});

const NEW_KEYS = {
  proposal: ["objects", "objectsHint", "objectsError", "networkPreview", "validUntil", "validUntilHint", "validUntilError", "prefilled", "restart", "opened", "notOpened"],
  invoice: ["individual", "individualHint", "individualEstimate"],
} as const;

test("новые тексты — во всех словарях (ru, en, uz), открытия — с формами множественного числа", () => {
  for (const locale of ["ru", "en", "uz"]) {
    const messages = JSON.parse(readFileSync(path.join(process.cwd(), `src/i18n/messages/${locale}.json`), "utf8")) as {
      rootClientDocuments: Record<string, Record<string, unknown>>;
    };
    const section = messages.rootClientDocuments;
    for (const [group, keys] of Object.entries(NEW_KEYS)) {
      for (const key of keys) {
        const value = section[group]?.[key];
        assert.equal(typeof value, "string", `${locale}: rootClientDocuments.${group}.${key}`);
        assert.ok((value as string).trim().length > 0, `${locale}: rootClientDocuments.${group}.${key} is empty`);
      }
    }
    assert.match(section.proposal.opened as string, /\{count, plural,/, `${locale}: opened is plural`);
    assert.match(section.proposal.opened as string, /\{date\}/, `${locale}: opened names the date`);
    assert.match(section.proposal.networkPreview as string, /\{line\}/, `${locale}: network preview`);
    assert.match(section.proposal.prefilled as string, /\{date\}/, `${locale}: prefilled`);
    assert.match(section.invoice.individual as string, /\{date\}/, `${locale}: invoice switch`);
    assert.match(section.invoice.individualHint as string, /\{plan\}.*\{cycle\}/, `${locale}: invoice hint`);
    assert.match(section.invoice.individualEstimate as string, /\{amount\}.*\{price\}/, `${locale}: invoice estimate`);
  }
});

/*
 * Отправка КП по каналам (2026-12-05): окно восстанавливает прошлое КП
 * целиком (`proposalSendStart`), отправляет письмом и/или ботом в Telegram и
 * MAX, с PDF-копией по галке, с «Ж» для жирного; «Скопировать ссылку» —
 * ссылка без входа; под плитками — «Отправленные КП» с отключением ссылки.
 */

test("окно КП: прошлое КП целиком, Telegram и MAX, вложение, жирный, текст по умолчанию по варианту", () => {
  const dialog = block("ProposalDialog");
  assert.match(dialog, /proposalSendStart\(ctx\.proposal\.last, \{/);
  assert.match(dialog, /promoCodes: ctx\.proposal\.promoOptions\.map\(/);
  assert.match(dialog, /messengers: ctx\.proposal\.messengers/);
  assert.match(dialog, /defaultProposalMessage\(\{ companyName: ctx\.companyName, sender: ctx\.proposal\.sender, layout: [^,]+, attachPdf: [^}]+\}\)/);
  for (const id of ["proposal-attach", "proposal-messengers", "proposal-bold", "proposal-copy-link"]) {
    assert.ok(dialog.includes(`data-testid="${id}"`), id);
  }
  assert.match(
    dialog,
    /JSON\.stringify\(\{ \.\.\.body\(\), to, subject: [^,]+, message, attachPdf, attachRequest, telegram, max \}\)/,
    "the send carries the attachment flag and the messenger recipients",
  );
  assert.match(dialog, /ctx\.proposal\.bots\[/, "a chip without a configured bot is disabled");
  assert.match(dialog, /t\("proposal\.messengersNone"\)/);
  assert.doesNotMatch(dialog, /ctx\.proposal\.message\b/, "the default letter is computed in the window");
});

test("окно КП: текст по умолчанию прошлого КП снова следует за вариантом и галкой PDF", () => {
  const dialog = block("ProposalDialog");
  assert.match(dialog, /proposalSendStart\(ctx\.proposal\.last, \{[^}]*\bdefaultMessage,?\s*\}\)/, "the restore compares the letter with the window's default");
  // useState(() => proposalSendStart(...)) runs at once: defaultMessage must already be declared.
  assert.ok(dialog.indexOf("const defaultMessage = ") !== -1);
  assert.ok(dialog.indexOf("const defaultMessage = ") < dialog.indexOf("proposalSendStart(ctx.proposal.last"));
  assert.match(dialog, /useState\(sendStart\.message !== null\)/, "only the sender's own text counts as edited");
});

test("окно КП: «Ж» выделяет через `emphasizeSelection` — каждый абзац своей парой", () => {
  const dialog = block("ProposalDialog");
  assert.match(dialog, /emphasizeSelection\(area\.value, area\.selectionStart, area\.selectionEnd\)/);
  assert.doesNotMatch(dialog, /`\$\{value\.slice\(0, from \+ lead\)\}\*\*/, "no own pair across the whole selection");
  assert.match(dialog, /area\.setSelectionRange\(next\.selectFrom, next\.selectTo\)/);
});

test("«Скопировать ссылку»: ClipboardItem с обещанием, затем writeText, затем вручную; «Поделиться» — только где есть", () => {
  assert.ok(SOURCE.includes('data-testid="proposal-link-box"'));
  assert.ok(SOURCE.includes('data-testid="proposal-share"'));
  assert.match(SOURCE, /typeof ClipboardItem !== "undefined"/, "ClipboardItem is guarded");
  assert.match(SOURCE, /new ClipboardItem\(\{ "text\/plain": /, "the clipboard gets a promise inside the click");
  assert.match(SOURCE, /navigator\.clipboard\.writeText\(/, "writeText fallback");
  assert.match(SOURCE, /typeof navigator\.share === "function"/, "Web Share is guarded");
  assert.match(SOURCE, /t\("proposal\.linkCopyFailed"\)/, "manual fallback message");
  assert.match(SOURCE, /`\$\{base\}\/proposal\/link`/);
});

test("панель: «Отправленные КП» — каналы, открытия, открыть, скопировать, PDF, отключить с подтверждением", () => {
  const history = block("ProposalHistory");
  for (const id of ["proposal-history", "proposal-history-revoke"]) assert.ok(history.includes(`data-testid="${id}"`), id);
  assert.match(SOURCE, /ctx\.proposal\.history\.length > 0 \?/, "only when something was sent");
  assert.match(history, /method: "DELETE"/);
  assert.match(history, /`\$\{base\}\/proposal\/links\/\$\{/);
  assert.match(history, /t\("proposal\.revokeTitle"\)/);
  assert.match(history, /t\("proposal\.revokeText"\)/);
  assert.match(history, /t\("proposal\.historyRevoked", \{ date: /);
  assert.match(history, /pdfUrl\}\?download=1/);
});

const SHARE_KEYS = [
  "channels",
  "channelEmail",
  "channelMessengers",
  "messengersNone",
  "messengersHint",
  "botOff",
  "message",
  "bold",
  "boldLabel",
  "boldHint",
  "attach",
  "attachHint",
  "copyLink",
  "linkLabel",
  "linkHint",
  "linkCopy",
  "linkOpen",
  "linkShare",
  "linkCopied",
  "linkCopyFailed",
  "sentTelegram",
  "sentMax",
  "history",
  "historyHead",
  "historyBy",
  "historyEmail",
  "historyTelegram",
  "historyMax",
  "historyLink",
  "historyNotOpened",
  "historyRevoked",
  "historyOpen",
  "historyPdf",
  "historyRevoke",
  "revokeTitle",
  "revokeText",
  "revokeConfirm",
  "revoked",
] as const;

const PLACEHOLDERS: Partial<Record<(typeof SHARE_KEYS)[number] | "sent", string[]>> = {
  botOff: ["messenger"],
  sent: ["list"],
  sentTelegram: ["names"],
  sentMax: ["names"],
  historyHead: ["date", "layout", "plan"],
  historyBy: ["head", "name"],
  historyEmail: ["list"],
  historyTelegram: ["list"],
  historyMax: ["list"],
  historyRevoked: ["date"],
};

test("отправка по каналам и история — тексты во всех словарях (ru, en, uz) с теми же подстановками", () => {
  for (const locale of ["ru", "en", "uz"]) {
    const messages = JSON.parse(readFileSync(path.join(process.cwd(), `src/i18n/messages/${locale}.json`), "utf8")) as {
      rootClientDocuments: { proposal: Record<string, unknown> };
    };
    const proposal = messages.rootClientDocuments.proposal;
    for (const key of SHARE_KEYS) {
      assert.equal(typeof proposal[key], "string", `${locale}: proposal.${key}`);
      assert.ok((proposal[key] as string).trim(), `${locale}: proposal.${key} is empty`);
    }
    for (const [key, names] of Object.entries(PLACEHOLDERS)) {
      for (const name of names ?? []) assert.ok((proposal[key] as string).includes(`{${name}}`), `${locale}: proposal.${key} lacks {${name}}`);
    }
    assert.ok(!(proposal.sent as string).includes("{emails}"), `${locale}: proposal.sent still names {emails}`);
  }
  const ru = JSON.parse(readFileSync(path.join(process.cwd(), "src/i18n/messages/ru.json"), "utf8")) as {
    rootClientDocuments: { proposal: Record<string, string> & { layoutHints: Record<string, string> } };
  };
  const p = ru.rootClientDocuments.proposal;
  assert.equal(p.messengersNone, "Никто из сотрудников клиента не привязал Telegram или MAX");
  assert.equal(p.messengersHint, "Сообщение придёт от бота СЕТАП с кнопкой «Открыть предложение»");
  assert.equal(p.boldHint, "Выделите слова и нажмите «Ж» — в письме и в мессенджерах они будут жирными");
  assert.equal(p.bold, "Ж");
  assert.equal(p.attach, "Приложить PDF-копию");
  assert.equal(p.attachHint, "Без вложения клиент откроет КП по ссылке — там тоже есть «Скачать PDF».");
  assert.equal(p.copyLink, "Скопировать ссылку");
  assert.equal(p.linkCopied, "Ссылка скопирована — отправьте её клиенту");
  assert.equal(p.linkCopyFailed, "Не удалось скопировать — скопируйте ссылку вручную");
  assert.equal(p.history, "Отправленные КП");
  assert.equal(p.historyNotOpened, "Ещё не открывали");
  assert.equal(p.historyRevoked, "Ссылка отключена {date}");
  assert.equal(p.revokeTitle, "Отключить ссылку?");
  assert.equal(p.revokeText, "Клиент больше не откроет это КП по ссылке. Вернуть её нельзя — понадобится отправить КП заново.");
  assert.equal(p.revoked, "Ссылка отключена");
  assert.equal(p.layoutHints.detailed, "Таблица цен, что входит и порядок подключения — самый полный вариант");
  assert.doesNotMatch(p.dialogDescription, /Письмо уйдёт с PDF во вложении/, "the PDF is optional now");
});

test("даты панели — по Москве: история и плитки не расходятся с сервером (гидратация)", () => {
  assert.match(SOURCE, /const fmtDate = useMemo\(\(\) => clientDocumentsDateFormatter\(locale\), \[locale\]\);/);
  const formats = SOURCE.match(/new Intl\.DateTimeFormat\([^;]*?\}\)/g) ?? [];
  assert.ok(formats.length > 0);
  for (const format of formats) assert.match(format, /timeZone: "Europe\/Moscow"/, format);
});

test("окно КП на телефоне: цены объектов не обрезаются, подписи «· Telegram» не разрываются", () => {
  const editor = block("IndividualPricesEditor");
  // «Скидка» — до «-99 %»: 3.75rem хватает, остальное — полям «Объектов от» и «Цена» (на 390 px было «10(»).
  assert.match(editor, /grid-cols-\[minmax\(0,1fr\)_minmax\(0,1\.25fr\)_3\.75rem_2\.25rem\]/);
  const dialog = block("ProposalDialog");
  assert.match(dialog, /<span className="whitespace-nowrap text-\[11px\] text-\[#9b9fb3\]">\{t\("recipients\.sources\.owner"\)\}<\/span>/);
  assert.match(dialog, /<span className="whitespace-nowrap text-\[11px\] text-\[#9b9fb3\]">· \{label\}<\/span>/);
});
