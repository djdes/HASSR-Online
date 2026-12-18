import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import vm from "node:vm";

import {
  LITE_ATTR,
  LITE_MAX_ANDROID_CORES,
  LITE_MAX_DEVICE_MEMORY_GB,
  PAGE_TRANSITION_MS,
  REACT_REVEAL_GLOBALS,
  deviceLiteBootstrapCode,
  isLiteDevice,
  type DeviceHints,
} from "@/lib/device-lite";
import { STILL_ATTR } from "@/lib/view-prefs";

const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 11; T10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const ANDROID_APP = `${ANDROID_TABLET} WeSetupApp/1.3.0 (android)`;
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

type Splash = { hide?: () => unknown };

type PageOptions = DeviceHints & {
  reducedMotion?: boolean;
  attributes?: string[];
  splash?: Splash | null;
  matchMedia?: boolean;
};

/** Runs the head script in a page of its own: just enough of `window` and `document` for it. */
function openPage(options: PageOptions) {
  const attributes = new Set(options.attributes ?? []);
  const windowListeners = new Map<string, Array<(event: unknown) => void>>();
  const documentListeners = new Map<string, Array<() => void>>();
  const window: Record<string, unknown> = {
    navigator: { deviceMemory: options.deviceMemory, hardwareConcurrency: options.cores, userAgent: options.userAgent ?? "" },
    addEventListener(type: string, listener: (event: unknown) => void) {
      windowListeners.set(type, [...(windowListeners.get(type) ?? []), listener]);
    },
  };
  if (options.app !== undefined) window.__wesetupDevice = options.app;
  if (options.matchMedia !== false) {
    window.matchMedia = (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" && Boolean(options.reducedMotion) });
  }
  if (options.splash) window.Capacitor = { Plugins: { SplashScreen: options.splash } };
  const document = {
    documentElement: {
      setAttribute: (name: string) => void attributes.add(name),
      hasAttribute: (name: string) => attributes.has(name),
    },
    addEventListener(type: string, listener: () => void) {
      documentListeners.set(type, [...(documentListeners.get(type) ?? []), listener]);
    },
  };
  vm.runInNewContext(deviceLiteBootstrapCode(), { window, document });
  return {
    win: window,
    lite: () => attributes.has(LITE_ATTR),
    setAttribute: (name: string) => attributes.add(name),
    /** A `pageswap` / `pagereveal` with a transition: was it skipped? */
    transition(type: "pageswap" | "pagereveal"): boolean {
      let skipped = false;
      for (const listener of windowListeners.get(type) ?? []) listener({ type, viewTransition: { skipTransition: () => (skipped = true) } });
      return skipped;
    },
    fire(type: string, event: unknown) {
      for (const listener of windowListeners.get(type) ?? []) listener(event);
    },
    domContentLoaded() {
      for (const listener of documentListeners.get("DOMContentLoaded") ?? []) listener();
    },
  };
}

const DEVICES: Array<[name: string, hints: DeviceHints, lite: boolean]> = [
  ["приложение: слабый планшет (решение приложения)", { app: { lite: true }, deviceMemory: 8, cores: 8, userAgent: ANDROID_APP }, true],
  ["приложение: сильный планшет, хотя ядер 4", { app: { lite: false }, deviceMemory: 2, cores: 4, userAgent: ANDROID_APP }, false],
  ["приложение без решения — как браузер", { app: { ram: 2 }, cores: 4, userAgent: ANDROID_APP }, true],
  ["браузер: 2 ГБ памяти", { deviceMemory: 2, cores: 8, userAgent: DESKTOP }, true],
  ["браузер: 0,5 ГБ памяти", { deviceMemory: 0.5, userAgent: DESKTOP }, true],
  ["браузер: 4 ГБ памяти, 8 ядер", { deviceMemory: 4, cores: 8, userAgent: ANDROID_TABLET }, false],
  ["Android с 4 ядрами", { deviceMemory: 4, cores: 4, userAgent: ANDROID_TABLET }, true],
  ["Android с 8 ядрами без deviceMemory", { cores: 8, userAgent: ANDROID_TABLET }, false],
  ["iPhone с 4 ядрами — не Android", { cores: 4, userAgent: IPHONE }, false],
  ["компьютер с 4 ядрами", { cores: 4, userAgent: DESKTOP }, false],
  ["ничего не известно", { userAgent: DESKTOP }, false],
  ["мусор вместо чисел", { deviceMemory: "1", cores: "2", userAgent: ANDROID_TABLET }, false],
  ["нули — не данные", { deviceMemory: 0, cores: 0, userAgent: ANDROID_TABLET }, false],
];

describe("isLiteDevice: какое устройство слабое", () => {
  for (const [name, hints, lite] of DEVICES) {
    it(name, () => assert.equal(isLiteDevice(hints), lite));
  }

  it("пороги — из спеки: ≤ 2 ГБ, Android ≤ 4 ядер", () => {
    assert.equal(LITE_MAX_DEVICE_MEMORY_GB, 2);
    assert.equal(LITE_MAX_ANDROID_CORES, 4);
    assert.ok(PAGE_TRANSITION_MS > 0 && PAGE_TRANSITION_MS <= 240, "переход не дольше 240 мс");
  });
});

describe("deviceLiteBootstrapCode: флаг до первой отрисовки", () => {
  for (const [name, hints, lite] of DEVICES) {
    it(`${name} — как isLiteDevice`, () => assert.equal(openPage(hints).lite(), lite));
  }

  it("не падает без navigator, matchMedia и addEventListener у окна", () => {
    const code = deviceLiteBootstrapCode();
    assert.doesNotThrow(() => vm.runInNewContext(code, { window: {}, document: { documentElement: {} } }));
    assert.doesNotThrow(() => vm.runInNewContext(code, {}));
  });

  it("ES5: без стрелок, let/const и шаблонных строк", () => {
    const code = deviceLiteBootstrapCode();
    assert.doesNotMatch(code, /=>|\blet\b|\bconst\b|`/);
  });
});

describe("переход между страницами: кто его пропускает", () => {
  it("обычное устройство — переход идёт на старой и на новой странице", () => {
    const page = openPage({ cores: 8, deviceMemory: 8, userAgent: ANDROID_TABLET });
    assert.equal(page.transition("pageswap"), false);
    assert.equal(page.transition("pagereveal"), false);
  });

  it("лёгкий режим — пропуск", () => {
    const page = openPage({ app: { lite: true }, userAgent: ANDROID_APP });
    assert.equal(page.transition("pageswap"), true);
    assert.equal(page.transition("pagereveal"), true);
  });

  it("«Без анимации» — пропуск, даже если флаг поставили после скрипта", () => {
    const page = openPage({ userAgent: DESKTOP });
    assert.equal(page.transition("pagereveal"), false);
    page.setAttribute(STILL_ATTR);
    assert.equal(page.transition("pageswap"), true);
  });

  it("системное «Уменьшить движение» — пропуск", () => {
    const page = openPage({ userAgent: DESKTOP, reducedMotion: true });
    assert.equal(page.transition("pagereveal"), true);
  });

  it("без перехода (первая загрузка) и без matchMedia — ничего не ломается", () => {
    const page = openPage({ userAgent: DESKTOP, matchMedia: false });
    assert.doesNotThrow(() => page.fire("pagereveal", { viewTransition: null }));
    assert.doesNotThrow(() => page.fire("pageswap", {}));
    assert.equal(page.transition("pageswap"), false);
  });
});

describe("новая страница: отложенные блоки React открываются до снимка перехода", () => {
  const { queue: QUEUE, reveal: REVEAL } = REACT_REVEAL_GLOBALS;

  /** A page whose streamed `<Suspense>` content has arrived but waits for React's next-frame reveal. */
  function pendingReveal(options: PageOptions) {
    const page = openPage(options);
    const revealed: unknown[][] = [];
    const pending: unknown[] = ["B:0", "S:0"];
    page.win[QUEUE] = pending;
    page.win[REVEAL] = (list: unknown[]) => {
      revealed.push([...list]);
      list.length = 0;
    };
    return { page, revealed, pending };
  }

  it("переход идёт — pagereveal открывает пришедшие блоки (React сделал бы это кадром позже)", () => {
    const { page, revealed, pending } = pendingReveal({ cores: 8, deviceMemory: 8, userAgent: ANDROID_APP });
    assert.equal(page.transition("pagereveal"), false, "переход не пропущен");
    assert.deepEqual(revealed, [["B:0", "S:0"]]);
    assert.equal(pending.length, 0, "очередь React пуста: его собственный показ кадром позже ничего не делает");
  });

  it("старая страница, пропущенный переход, первая загрузка и пустая очередь — не трогает", () => {
    const swap = pendingReveal({ cores: 8, deviceMemory: 8, userAgent: ANDROID_APP });
    swap.page.transition("pageswap");
    assert.deepEqual(swap.revealed, [], "pageswap — старая страница");

    const lite = pendingReveal({ app: { lite: true }, userAgent: ANDROID_APP });
    assert.equal(lite.page.transition("pagereveal"), true);
    assert.deepEqual(lite.revealed, [], "переход пропущен — React покажет блоки сам");

    const first = pendingReveal({ userAgent: DESKTOP });
    first.page.fire("pagereveal", { type: "pagereveal", viewTransition: null });
    assert.deepEqual(first.revealed, [], "без перехода");

    const empty = pendingReveal({ userAgent: DESKTOP });
    empty.pending.length = 0;
    empty.page.transition("pagereveal");
    assert.deepEqual(empty.revealed, [], "нечего открывать");
  });

  it("страница без React (наклейка) и сбой показа — тихо, переход не ломается", () => {
    assert.equal(openPage({ userAgent: DESKTOP }).transition("pagereveal"), false);
    const broken = openPage({ userAgent: DESKTOP });
    broken.win[QUEUE] = ["B:0", "S:0"];
    broken.win[REVEAL] = () => {
      throw new Error("React changed");
    };
    assert.doesNotThrow(() => broken.transition("pagereveal"));
  });

  it("имена — те же, что у React, которым Next рисует страницы (обновление React их не сломает молча)", () => {
    const files = ["react-dom", "react-dom-experimental"]
      .flatMap((pkg) => ["node", "edge"].map((runtime) => `node_modules/next/dist/compiled/${pkg}/cjs/react-dom-server.${runtime}.production.js`))
      .filter((file) => existsSync(join(process.cwd(), file)));
    assert.ok(files.length >= 2, "серверный React из Next найден");
    for (const file of files) {
      const source = readFileSync(join(process.cwd(), file), "utf8");
      assert.ok(source.includes(`${QUEUE}=[];${REVEAL}=function(`), `${file}: очередь ${QUEUE} и показ ${REVEAL}`);
      assert.ok(source.includes(`${QUEUE}.push(`), `${file}: готовые блоки встают в ${QUEUE}`);
      assert.ok(source.includes(`requestAnimationFrame(${REVEAL}.bind(null,${QUEUE}))`), `${file}: React открывает их кадром позже`);
    }
  });
});

describe("заставка приложения", () => {
  it("закрывается по DOMContentLoaded, не раньше", () => {
    let hidden = 0;
    const page = openPage({ app: { lite: false }, userAgent: ANDROID_APP, splash: { hide: () => void (hidden += 1) } });
    assert.equal(hidden, 0, "до разбора разметки заставка на месте");
    page.domContentLoaded();
    assert.equal(hidden, 1);
  });

  it("отказ плагина не превращается в необработанную ошибку", async () => {
    let rejected = 0;
    const onUnhandled = () => (rejected += 1);
    process.on("unhandledRejection", onUnhandled);
    try {
      const page = openPage({ userAgent: ANDROID_APP, splash: { hide: () => Promise.reject(new Error("no splash")) } });
      page.domContentLoaded();
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(rejected, 0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("сайт в браузере (нет Capacitor) и плагин без hide — тихо", () => {
    assert.doesNotThrow(() => openPage({ userAgent: DESKTOP }).domContentLoaded());
    assert.doesNotThrow(() => openPage({ userAgent: ANDROID_APP, splash: {} }).domContentLoaded());
    assert.doesNotThrow(() =>
      openPage({
        userAgent: ANDROID_APP,
        splash: {
          hide: () => {
            throw new Error("bridge gone");
          },
        },
      }).domContentLoaded(),
    );
  });
});
