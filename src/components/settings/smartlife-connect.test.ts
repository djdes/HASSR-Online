import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { primarySmartLifeConnections, preferredSmartLifeConnection, showSmartLifeStartForm, smartLifeTemperature, smartLifeBindingReading } from "../../lib/smartlife-policy";
import { hasTemperatureSensor } from "../../lib/equipment-sensor";

test("connected dialog shows equipment and value without failed attempts or duplicate setup instructions", () => {
  const messages = JSON.parse(readFileSync("src/i18n/messages/ru.json", "utf8")).smartLife;
  const hooks: unknown[] = [true, [
    { id: "failed", label: "Old failed attempt", status: "unavailable", bindings: [] },
    { id: "working", label: "Smart Life", status: "connected", bindings: [{ id: "binding", entityId: "sensor.mine", equipmentId: "freezer" }] },
  ], "working", { status: "connected", devices: [{ entityId: "sensor.mine", name: "Long provider device Temperature", state: "22.4", unit: "°C", timestamp: new Date().toISOString() }] }, "Smart Life", "", false, "", {}];
  const require = createRequire(import.meta.url), module = { exports: {} };
  const node = (tag: string) => ({ children, ...props }: { children?: React.ReactNode }) => React.createElement(tag, props, children);
  const source = ts.transpileModule(readFileSync("src/components/settings/smartlife-connect.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, { exports: module.exports, module, Date, Set, console, require: (id: string) => {
    if (id === "react") return { ...React, useState: () => [hooks.shift(), () => {}], useRef: (value: unknown) => ({ current: value }), useCallback: (fn: unknown) => fn, useEffect: () => {} };
    if (id === "next-intl") return { useTranslations: () => (key: string) => key.split(".").reduce((value, segment) => value[segment], messages) };
    if (id === "next/navigation") return { useRouter: () => ({ refresh() {}, push() {} }) };
    if (id === "sonner") return { toast: { success() {} } };
    if (id === "@/lib/smartlife-policy") return { primarySmartLifeConnections, preferredSmartLifeConnection, showSmartLifeStartForm, smartLifeTemperature };
    if (id === "@/components/ui/button") return { Button: node("button") };
    if (id === "@/components/ui/input") return { Input: node("input") };
    if (id === "@/components/ui/dialog") return { Dialog: node("div"), DialogContent: node("section"), DialogHeader: node("header"), DialogTitle: node("h2"), DialogDescription: node("p"), DialogTrigger: ({ children }: { children?: React.ReactNode }) => React.createElement("div", null, children) };
    return require(id);
  } });
  const Component = (module.exports as { SmartLifeConnect: React.ComponentType<{ equipment: { id: string; name: string; area: string }[] }> }).SmartLifeConnect;
  const html = renderToStaticMarkup(React.createElement(Component, { equipment: [{ id: "freezer", name: "Морозильник 1", area: "Цех" }] }));
  const main = html.split("<details")[0];
  assert.ok(main.includes("Морозильник 1"));
  assert.ok(main.includes("22.4 °C"));
  assert.ok(main.includes("Подключён"));
  assert.ok(main.includes("Открыть журнал"));
  assert.doesNotMatch(main, /Old failed attempt|Long provider device|Подключить Smart Life|Выберите холодильник/);
  assert.ok(html.slice(main.length).includes("Old failed attempt"), "failed accounts remain accessible in secondary management");
});

test("mobile equipment card renders the bound sample without a journal row and distinguishes stale data from lost authorization", () => {
  const require = createRequire(import.meta.url), module = { exports: {} };
  const source = ts.transpileModule(readFileSync("src/app/(dashboard)/settings/equipment/page.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
  }).outputText + "\nexports.TestTable = EquipmentTable;";
  vm.runInNewContext(source, { exports: module.exports, module, Date, Set, console, require: (id: string) => {
    if (id === "next-intl") return { useTranslations: () => (key: string) => ({ connected: "Подключён", unavailable: "Нет связи", noReading: "Нет свежего показания" })[key as "connected" | "unavailable" | "noReading"] || key };
    if (id === "next-intl/server") return {};
    if (id === "@/lib/uv-lamp") return { isUvLampEquipment: () => false };
    if (id === "@/lib/equipment-sensor") return { hasTemperatureSensor };
    if (id.startsWith("@/lib/")) return {};
    if (id.startsWith("@/components/")) return new Proxy({}, { get: () => () => null });
    return require(id);
  } });
  const Component = (module.exports as { TestTable: React.ComponentType<Record<string, unknown>> }).TestTable;
  const binding = { lastValue: 22.4, lastReadingAt: new Date(), connection: { status: "connected" } };
  const item = { id: "freezer", name: "Морозильник 1", type: "freezer", area: { name: "Цех", buildingId: "point" }, smartLifeBinding: binding, sensorMappings: [], tempMin: null, tempMax: null };
  const render = (now: number) => {
    const html = renderToStaticMarkup(React.createElement(Component, { items: [item], readings: { freezer: smartLifeBindingReading(binding, now) }, canManage: false, dialog: {} }));
    return html.slice(html.indexOf("data-equipment-mobile"), html.indexOf("<table"));
  };
  assert.match(render(Date.now()), /Морозильник 1/);
  assert.match(render(Date.now()), /22.4 °C/);
  assert.match(render(Date.now()), /Подключён/);
  assert.doesNotMatch(render(Date.now()), /Нет связи/);
  assert.match(render(Date.now() + 121 * 60000), /Нет свежего показания/);
  assert.doesNotMatch(render(Date.now() + 121 * 60000), /Нет связи/);
  binding.connection.status = "reauth";
  assert.match(render(Date.now()), /Нет связи/);
});

test("equipment refresh pauses for hidden tabs and open connection dialogs, then cleans up", () => {
  let refreshes = 0, dialogOpen = false, disposed = false;
  let tick: () => void = () => { throw Error("No refresh timer installed"); };
  const effect: { cleanup?: () => void } = {};
  const document = { visibilityState: "visible", querySelector: () => dialogOpen ? {} : null };
  const module = { exports: {} };
  const source = ts.transpileModule(readFileSync("src/components/settings/smartlife-connect.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, { exports: module.exports, module, document,
    setInterval: (fn: () => void, ms: number) => { assert.equal(ms, 30000); tick = fn; return 7; },
    clearInterval: (id: number) => { assert.equal(id, 7); disposed = true; },
    require: (id: string) => {
      if (id === "react") return { useEffect: (fn: () => (() => void) | undefined) => { effect.cleanup = fn(); } };
      if (id === "next/navigation") return { useRouter: () => ({ refresh: () => { refreshes++; } }) };
      return {};
    },
  });
  const Component = (module.exports as { EquipmentSensorRefresh: (props: { enabled: boolean }) => null }).EquipmentSensorRefresh;
  Component({ enabled: false }); assert.throws(tick, /No refresh timer installed/);
  Component({ enabled: true }); tick(); assert.equal(refreshes, 1);
  document.visibilityState = "hidden"; tick(); assert.equal(refreshes, 1);
  document.visibilityState = "visible"; dialogOpen = true; tick(); assert.equal(refreshes, 1);
  dialogOpen = false; tick(); assert.equal(refreshes, 2);
  assert.ok(effect.cleanup); effect.cleanup(); assert.equal(disposed, true);
});
