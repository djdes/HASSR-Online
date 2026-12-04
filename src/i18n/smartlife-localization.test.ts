/* eslint-disable react/no-children-prop -- Typed provider createElement calls. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider, useTranslations } from "next-intl";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { DomainMessagesProvider } from "../components/i18n/domain-messages-provider";
import { SmartLifeConnect } from "../components/settings/smartlife-connect";
import { loadMessages, pickMessages, type MessageNamespace } from "./messages";

function equipmentNamespaces() {
  const require = createRequire(import.meta.url), compiled = { exports: {} };
  const source = ts.transpileModule(readFileSync("src/app/(dashboard)/settings/equipment/layout.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, { module: compiled, exports: compiled.exports, require: (id: string) => {
    if (id === "@/components/i18n/domain-messages-boundary") return { DomainMessagesBoundary: () => null };
    return require(id);
  } });
  const layout = (compiled.exports as { default: (input: { children: ReactNode }) => ReactElement<{ namespaces: MessageNamespace[]; children: ReactNode }> }).default;
  const child = createElement("span", null, "equipment");
  const { props } = layout({ children: child });
  assert.equal(props.children, child);
  return props.namespaces;
}

const dialogKeys = ["title", "intro", "addAccount", "loading", "disconnect", "statuses.preparing", "statuses.connected", "equipment", "choose", "bind", "autofillHint", "openJournal"] as const;
const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} } satisfies AppRouterInstance;
function DialogCopyProbe() {
  const t = useTranslations("smartLife");
  const common = useTranslations("common");
  const equipment = useTranslations("settingsUi.equipmentPage");
  return createElement("div", null, common("save"), equipment("colName"), t("statuses.unavailable"), ...dialogKeys.map(key => createElement("p", { key }, t(key))));
}

test("equipment supplies Smart Life messages to the actual trigger and dialog copy in ru/en/uz", async () => {
  const namespaces = equipmentNamespaces();
  assert.deepEqual(Array.from(namespaces), ["smartLife"], "keep connection copy local to equipment");
  for (const locale of ["ru", "en", "uz"] as const) {
    const all = await loadMessages(locale);
    const errors: string[] = [];
    const html = renderToStaticMarkup(createElement(NextIntlClientProvider, {
      locale, timeZone: "Europe/Moscow", messages: { common: all.common, settingsUi: all.settingsUi }, onError: error => errors.push(error.message),
      children: createElement(DomainMessagesProvider, {
        messages: pickMessages(all, namespaces),
        children: createElement(AppRouterContext.Provider, {
          value: router,
          children: [createElement(SmartLifeConnect, { key: "trigger", equipment: [] }), createElement(DialogCopyProbe, { key: "copy" })],
        }),
      }),
    }));
    assert.deepEqual(errors, [], `${locale}: every client message must be available`);
    assert.ok(html.includes(all.smartLife.connect));
    assert.ok(html.includes(all.smartLife.title));
    assert.ok(html.includes(all.smartLife.statuses.connected));
    assert.ok(html.includes(all.smartLife.bind));
    assert.ok(html.includes(all.smartLife.statuses.unavailable));
    assert.doesNotMatch(html, /smartLife\./);
  }
});
