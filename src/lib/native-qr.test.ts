import test from "node:test";
import assert from "node:assert/strict";

import type { NativeBridge } from "./native-bridge";
import { hasNativeQrScanner, nativeQrFailure, startNativeQrScan } from "./native-qr";

/** Приложение с плагином QrScanner: запоминает вызовы, шлёт события. */
function fakeApp(options: { startError?: { code: string }; session?: number; noPlugin?: boolean } = {}) {
  const calls: Array<{ method: string; arg: unknown }> = [];
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const plugin = {
    start: async () => undefined,
    accept: async () => undefined,
    reject: async () => undefined,
    stop: async () => undefined,
  };
  const bridge: NativeBridge = {
    platform: "android",
    plugin: (name) => (name === "QrScanner" && !options.noPlugin ? (plugin as never) : null),
    async call<T>(pluginName: string, method: string, arg?: unknown) {
      calls.push({ method, arg });
      if (method === "start" && options.startError) {
        throw Object.assign(new Error("start failed"), options.startError);
      }
      if (method === "start") return { session: options.session ?? 1 } as T;
      return undefined;
    },
    async on(pluginName, event, cb) {
      const set = listeners.get(event) ?? new Set();
      set.add(cb);
      listeners.set(event, set);
      return { remove: () => void set.delete(cb) };
    },
  };
  const emit = (event: string, payload: unknown) => {
    for (const cb of [...(listeners.get(event) ?? [])]) cb(payload);
  };
  const methods = () => calls.map((c) => c.method);
  const listenerCount = () => [...listeners.values()].reduce((n, s) => n + s.size, 0);
  return { bridge, calls, emit, methods, listenerCount };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test("без плагина сканер сайта: unsupported", async () => {
  assert.equal(hasNativeQrScanner(null), false);
  const app = fakeApp({ noPlugin: true });
  assert.equal(hasNativeQrScanner(app.bridge), false);
  const result = await startNativeQrScan({}, { onCode: () => true, onClosed: () => {} }, app.bridge);
  assert.deepEqual(result, { ok: false, reason: "unsupported" });
  assert.deepEqual(app.methods(), []);
});

test("start получает тексты и форматы; по умолчанию только QR", async () => {
  const app = fakeApp();
  assert.equal(hasNativeQrScanner(app.bridge), true);
  const result = await startNativeQrScan(
    { title: "Наведите", hint: "Наклейка", closeLabel: "Закрыть", torchOnLabel: "Вкл", torchOffLabel: "Выкл" },
    { onCode: () => true, onClosed: () => {} },
    app.bridge,
  );
  assert.equal(result.ok, true);
  assert.deepEqual(app.calls[0], {
    method: "start",
    arg: { title: "Наведите", hint: "Наклейка", formats: "qr", closeLabel: "Закрыть", torchOnLabel: "Вкл", torchOffLabel: "Выкл" },
  });
  await startNativeQrScan({ formats: "all" }, { onCode: () => true, onClosed: () => {} }, app.bridge);
  assert.equal((app.calls.at(-1)?.arg as { formats: string }).formats, "all");
});

test("код подошёл — accept, потом stop() не обрывает галочку", async () => {
  const app = fakeApp();
  const seen: string[] = [];
  const result = await startNativeQrScan(
    {},
    { onCode: (text, format) => (seen.push(`${format}:${text}`), true), onClosed: () => assert.fail("не закрывали") },
    app.bridge,
  );
  assert.ok(result.ok);
  app.emit("code", { text: "https://wesetup.ru/q/abc", format: "qr", session: 1 });
  await flush();
  assert.deepEqual(seen, ["qr:https://wesetup.ru/q/abc"]);
  assert.deepEqual(app.methods(), ["start", "accept"]);
  // Следующий кадр с тем же кодом уже не спрашиваем.
  app.emit("code", { text: "https://wesetup.ru/q/abc", format: "qr", session: 1 });
  result.session.stop();
  await flush();
  assert.deepEqual(app.methods(), ["start", "accept"], "stop после принятого не шлём");
  // Закрытие после галочки — не «отмена».
  app.emit("closed", { reason: "accepted", session: 1 });
  assert.equal(app.listenerCount(), 0, "подписки сняты");
});

test("чужой код — reject с текстом сайта, сканируем дальше", async () => {
  const app = fakeApp();
  let answer = false;
  const result = await startNativeQrScan(
    {},
    { onCode: () => answer, wrongMessage: "Это не наклейка WeSetup", onClosed: () => {} },
    app.bridge,
  );
  assert.ok(result.ok);
  app.emit("code", { text: "https://example.com", format: "qr", session: 1 });
  await flush();
  assert.deepEqual(app.calls.at(-1), { method: "reject", arg: { message: "Это не наклейка WeSetup" } });
  answer = true;
  app.emit("code", { text: "https://wesetup.ru/q/ok", format: "qr", session: 1 });
  await flush();
  assert.equal(app.calls.at(-1)?.method, "accept");
});

test("ошибка в обработчике сайта — как чужой код, не падаем", async () => {
  const app = fakeApp();
  const result = await startNativeQrScan(
    {},
    {
      onCode: () => {
        throw new Error("boom");
      },
      onClosed: () => {},
    },
    app.bridge,
  );
  assert.ok(result.ok);
  app.emit("code", { text: "x", format: "qr", session: 1 });
  await flush();
  assert.equal(app.calls.at(-1)?.method, "reject");
});

test("«Закрыть» или «Назад» — onClosed(cancel); сбой камеры — onClosed(error)", async () => {
  for (const [reason, expected] of [
    ["cancel", "cancel"],
    ["error", "error"],
  ] as const) {
    const app = fakeApp();
    const closed: string[] = [];
    const result = await startNativeQrScan({}, { onCode: () => false, onClosed: (r) => closed.push(r) }, app.bridge);
    assert.ok(result.ok);
    app.emit("closed", { reason, session: 1 });
    app.emit("closed", { reason, session: 1 });
    assert.deepEqual(closed, [expected], "один раз");
    await flush();
    assert.equal(app.listenerCount(), 0);
  }
});

test("наш stop() — native stop без onClosed; повторный stop ничего не шлёт", async () => {
  const app = fakeApp();
  const result = await startNativeQrScan({}, { onCode: () => false, onClosed: () => assert.fail("сами закрыли") }, app.bridge);
  assert.ok(result.ok);
  result.session.stop();
  result.session.stop();
  await flush();
  assert.deepEqual(app.methods(), ["start", "stop"]);
  app.emit("closed", { reason: "stopped", session: 1 });
  app.emit("code", { text: "late", format: "qr", session: 1 });
  await flush();
  assert.deepEqual(app.methods(), ["start", "stop"]);
});

test("события прошлого показа пропускаем", async () => {
  const app = fakeApp({ session: 7 });
  const closed: string[] = [];
  const seen: string[] = [];
  const result = await startNativeQrScan(
    {},
    { onCode: (text) => (seen.push(text), false), onClosed: (r) => closed.push(r) },
    app.bridge,
  );
  assert.ok(result.ok);
  app.emit("closed", { reason: "stopped", session: 6 });
  app.emit("closed", { reason: "cancel", session: 6 });
  app.emit("code", { text: "old", format: "qr", session: 6 });
  await flush();
  assert.deepEqual(closed, []);
  assert.deepEqual(seen, []);
  app.emit("code", { text: "new", format: "qr", session: 7 });
  assert.deepEqual(seen, ["new"]);
});

test("ошибки запуска приложения → причина для сайта", async () => {
  for (const code of ["denied", "no-camera", "unavailable"] as const) {
    const app = fakeApp({ startError: { code } });
    const result = await startNativeQrScan({}, { onCode: () => true, onClosed: () => {} }, app.bridge);
    assert.deepEqual(result, { ok: false, reason: code });
    await flush();
    assert.equal(app.listenerCount(), 0, "подписки сняты");
  }
  assert.equal(nativeQrFailure(new Error("x")), "unavailable");
  assert.equal(nativeQrFailure(null), "unavailable");
  assert.equal(nativeQrFailure({ code: "weird" }), "unavailable");
});

test("пустой или кривой код не уходит сайту", async () => {
  const app = fakeApp();
  const seen: string[] = [];
  const result = await startNativeQrScan({}, { onCode: (t) => (seen.push(t), false), onClosed: () => {} }, app.bridge);
  assert.ok(result.ok);
  app.emit("code", { text: "", format: "qr" });
  app.emit("code", null);
  app.emit("code", { format: "qr" });
  assert.deepEqual(seen, []);
});
