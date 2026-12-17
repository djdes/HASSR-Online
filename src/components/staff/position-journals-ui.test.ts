/* eslint-disable react/no-children-prop -- React 19 provider typings require children in props. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider, createTranslator } from "next-intl";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { loadMessages } from "@/i18n/messages";
import type { Locale } from "@/i18n/locales";
import type { MessageContract } from "@/i18n/message-contract";
import { PositionJournalsSummary } from "./position-journals-summary";
import { PositionJournalsField } from "./position-journals-field";
import { QrAccessSwitch } from "./qr-access-switch";

/**
 * «Журналы должности» в окнах сотрудника, выбор журналов в окне должности и
 * переключатель «Доступ к QR» (2026-12-15) — на трёх языках.
 */

const router: AppRouterInstance = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };
const LOCALES = ["ru", "en", "uz"] as const;

/** Каталог организации: русские названия, как отдаёт сервер. */
const CATALOG = [
  { code: "hygiene", name: "Гигиенический журнал (сотрудники)" },
  { code: "med_books", name: "Медицинские книжки" },
  { code: "cleaning", name: "Журнал уборки" },
  { code: "fryer_oil", name: "Журнал учета использования фритюрных жиров" },
];
const NAMES = Object.fromEntries(CATALOG.map((item) => [item.code, item.name]));

async function render(locale: Locale, element: ReactElement) {
  const messages = await loadMessages(locale);
  const html = renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages,
      timeZone: "Europe/Moscow",
      onError: (error) => {
        throw error;
      },
      children: createElement(AppRouterContext.Provider, { value: router, children: element }),
    })
  );
  const t = createTranslator({ locale, messages: messages as MessageContract, namespace: "staffManagement" });
  const journalName = (code: keyof MessageContract["journals"]["names"]) => messages.journals.names[code];
  return { html, t, journalName };
}

/** Текст в разметке React: кавычки и амперсанды экранированы. */
function escaped(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

test("summary: a configured position lists its journals, «and N more» and the link to its window", async () => {
  for (const locale of LOCALES) {
    const position = { id: "pos-1", name: "Повар", categoryKey: "staff", journalCodes: ["hygiene", "med_books", "cleaning", "fryer_oil"] };
    const { html, t, journalName } = await render(locale, createElement(PositionJournalsSummary, { position, journalNames: NAMES, canEdit: true }));
    assert.ok(html.includes(escaped(t("positionJournals.title"))), locale);
    const shown = (["hygiene", "med_books", "cleaning", "fryer_oil"] as const).map(journalName).filter((name) => html.includes(escaped(name)));
    assert.equal(shown.length, 3, `${locale}: three names, the fourth behind «and N more»`);
    assert.ok(html.includes(escaped(t("positionJournals.more", { count: "1" }))), locale);
    assert.ok(html.includes('href="/settings/positions?edit=pos-1"'), locale);
    assert.ok(html.includes(escaped(t("positionJournals.configure"))), locale);

    const readOnly = await render(locale, createElement(PositionJournalsSummary, { position, journalNames: NAMES, canEdit: false }));
    assert.ok(!readOnly.html.includes("/settings/positions?edit="), `${locale}: no link without the right to edit positions`);
  }
});

test("summary: «Автоматически» — all journals including new ones; a list without journals — hygiene and medical books by default", async () => {
  for (const locale of LOCALES) {
    // Старая должность без журналов (флаг не задан) — тоже «авто» (вариант «а»).
    for (const position of [
      { id: "pos-2", name: "Мойщик", categoryKey: "staff", journalCodes: [] },
      { id: "pos-2", name: "Мойщик", categoryKey: "staff", journalCodes: ["hygiene"], journalsAuto: true },
    ]) {
      const { html, t, journalName } = await render(locale, createElement(PositionJournalsSummary, { position, journalNames: NAMES, canEdit: true }));
      assert.ok(html.includes(escaped(t("positionJournals.autoSummary"))), locale);
      assert.ok(!html.includes(escaped(journalName("hygiene"))), `${locale}: no list for an «auto» position`);
      assert.ok(html.includes('href="/settings/positions?edit=pos-2"'), locale);
    }
    const empty = { id: "pos-2", name: "Мойщик", categoryKey: "staff", journalCodes: [], journalsAuto: false };
    const none = await render(locale, createElement(PositionJournalsSummary, { position: empty, journalNames: NAMES, canEdit: true }));
    // Люди такой должности видят гигиену и медкнижки (`followedPositionJournals`), а не «ничего» (2026-12-17).
    assert.ok(none.html.includes(escaped(none.t("positionJournals.defaultJournals"))), locale);
  }
});

test("summary: nothing for the commission or when no position is chosen", async () => {
  for (const locale of LOCALES) {
    const commission = await render(locale, createElement(PositionJournalsSummary, { position: { id: "pos-3", name: "Комиссия", categoryKey: "commission", journalCodes: [] }, journalNames: NAMES, canEdit: true }));
    assert.equal(commission.html, "");
    const none = await render(locale, createElement(PositionJournalsSummary, { position: null, journalNames: NAMES, canEdit: true }));
    assert.equal(none.html, "");
  }
});

test("summary: nothing when the position's journals were not loaded (no false «sees all journals»)", async () => {
  for (const locale of LOCALES) {
    const unknown = await render(locale, createElement(PositionJournalsSummary, { position: { id: "pos-5", name: "Повар", categoryKey: "staff" }, journalNames: NAMES, canEdit: true }));
    assert.equal(unknown.html, "", locale);
  }
});

test("summary: a management position adds that management sees all journals", async () => {
  for (const locale of LOCALES) {
    const position = { id: "pos-4", name: "Управляющий", categoryKey: "management", journalCodes: ["hygiene"] };
    const { html, t } = await render(locale, createElement(PositionJournalsSummary, { position, journalNames: NAMES, canEdit: true }));
    assert.ok(html.includes(escaped(t("positionJournals.management"))), locale);
  }
});

test("summary: a position not created yet shows the default journals of a new position", async () => {
  for (const locale of LOCALES) {
    const position = { id: "", name: "Кондитер", categoryKey: "staff" };
    const { html, t, journalName } = await render(locale, createElement(PositionJournalsSummary, { position, journalNames: NAMES, canEdit: true, isNew: true }));
    const names = [journalName("hygiene"), journalName("med_books")].sort((a, b) => a.localeCompare(b, "ru")).join(", ");
    assert.ok(html.includes(escaped(t("positionJournals.newPosition", { names }))), `${locale}: ${html}`);
    assert.ok(!html.includes("/settings/positions?edit="), `${locale}: nothing to open yet`);
    // Гигиена выключена в организации — новая должность её не получит.
    const noHygiene = await render(locale, createElement(PositionJournalsSummary, { position, journalNames: { med_books: NAMES.med_books }, canEdit: true, isNew: true }));
    assert.ok(noHygiene.html.includes(escaped(t("positionJournals.newPosition", { names: journalName("med_books") }))), locale);
  }
});

test("QR switch: the label and the hint follow the state", async () => {
  for (const locale of LOCALES) {
    const on = await render(locale, createElement(QrAccessSwitch, { checked: true, onChange: () => {} }));
    assert.ok(on.html.includes(escaped(on.t("qrAccess.label"))), locale);
    assert.ok(on.html.includes(escaped(on.t("qrAccess.hintOn"))), locale);
    assert.ok(on.html.includes('aria-checked="true"'), locale);
    const off = await render(locale, createElement(QrAccessSwitch, { checked: false, onChange: () => {} }));
    assert.ok(off.html.includes(escaped(off.t("qrAccess.hintOff"))), locale);
    assert.ok(off.html.includes('aria-checked="false"'), locale);
  }
});

test("journals field: search and «select all / clear all», the «Автоматически» checkbox off", async () => {
  for (const locale of LOCALES) {
    const field = await render(locale, createElement(PositionJournalsField, { options: CATALOG, value: ["hygiene", "med_books"], onChange: () => {}, auto: false, onAutoChange: () => {} }));
    const ja = createTranslator({ locale, messages: (await loadMessages(locale)) as MessageContract, namespace: "staffManagement.journalAccess" });
    assert.ok(field.html.includes(escaped(ja("selectAll"))), locale);
    assert.ok(field.html.includes(escaped(ja("clearAll"))), locale);
    assert.ok(field.html.includes(escaped(ja("searchPlaceholder"))), locale);
    assert.ok(field.html.includes(escaped(field.t("positionJournals.fieldHint"))), locale);
    assert.ok(field.html.includes(escaped(field.t("positionJournals.auto"))), locale);
    assert.match(field.html, /data-testid="position-journals-auto"/, locale);
    // Две отмеченные строки, две нет, «Автоматически» выключен.
    assert.equal(field.html.match(/aria-checked="true"/g)?.length, 2, locale);
  }
});

test("journals field: «Автоматически» on — every journal ticked and locked, the hint about new journals", async () => {
  for (const locale of LOCALES) {
    const on = await render(locale, createElement(PositionJournalsField, { options: CATALOG, value: ["hygiene"], onChange: () => {}, auto: true, onAutoChange: () => {} }));
    assert.ok(on.html.includes(escaped(on.t("positionJournals.autoHint"))), locale);
    assert.ok(!on.html.includes(escaped(on.t("positionJournals.fieldHint"))), locale);
    // Все строки и сам флажок отмечены, неотмеченных нет.
    assert.equal(on.html.match(/aria-checked="true"/g)?.length, CATALOG.length + 1, locale);
    assert.equal(on.html.match(/aria-checked="false"/g), null, locale);
    assert.equal(pickedLine(on.html), null, `${locale}: no «ticked» line under «auto»`);
  }
});

/** Текст строки «Отмечены: …» в разметке поля или null, если строки нет. */
function pickedLine(html: string): string | null {
  const match = /data-testid="position-journals-picked"[^>]*>(.*?)<\/p>/.exec(html);
  return match ? match[1] : null;
}

test("field: the ticked journals are named above the list, so the hygiene and med-book defaults show without scrolling", async () => {
  // Список длинный, и гигиена с медкнижками стоят не первыми: без этой
  // строки отметки по умолчанию видны только после прокрутки (2026-12-15).
  const catalog = [...CATALOG, { code: "finished_product", name: "Бракераж готовой продукции" }, { code: "incoming_control", name: "Входной контроль" }];
  for (const locale of LOCALES) {
    const defaults = await render(locale, createElement(PositionJournalsField, { options: catalog, value: ["hygiene", "med_books"], onChange: () => {}, auto: false, onAutoChange: () => {} }));
    const line = pickedLine(defaults.html);
    assert.ok(line, `${locale}: no «ticked» line`);
    assert.ok(line.startsWith(escaped(defaults.t("positionJournals.picked", { names: "" }).trim())), `${locale}: ${line}`);
    assert.ok(line.includes(escaped(defaults.journalName("hygiene"))), `${locale}: ${line}`);
    assert.ok(line.includes(escaped(defaults.journalName("med_books"))), `${locale}: ${line}`);
    const moreTemplate = escaped(defaults.t("positionJournals.more", { count: "§" })).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.doesNotMatch(line, new RegExp(moreTemplate.replace("§", "\\d+")), `${locale}: two names need no «and N more»`);

    const many = await render(locale, createElement(PositionJournalsField, { options: catalog, value: catalog.map((item) => item.code), onChange: () => {}, auto: false, onAutoChange: () => {} }));
    assert.ok(pickedLine(many.html)?.includes(escaped(many.t("positionJournals.more", { count: "3" }))), `${locale}: ${pickedLine(many.html)}`);

    const none = await render(locale, createElement(PositionJournalsField, { options: catalog, value: [], onChange: () => {}, auto: false, onAutoChange: () => {} }));
    assert.equal(pickedLine(none.html), null, `${locale}: nothing ticked, no line`);
  }
});
