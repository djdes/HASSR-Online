import { STILL_ATTR } from "@/lib/view-prefs";

/**
 * Лёгкий режим для слабых устройств и мягкие переходы между страницами
 * (спека `.agent/tasks/app-native-smooth-2026-12-17`, AC7–AC9).
 *
 * Общий планшет на кухне — чаще всего дешёвый: 2–3 ГБ памяти, 4 ядра,
 * старый WebView. На нём дороже всего обходятся размытие подложки под меню
 * и окнами (оно пересчитывается на каждом кадре прокрутки), «проявление через
 * размытие», каскады появления карточек и мерцание скелетонов. Флаг
 * `data-lite` на <html> ставится до первой отрисовки, его стили — в
 * `src/app/lite-mode.css`, а `MotionRuntime` по нему не размывает вкладки.
 *
 * Кто решает, что устройство слабое:
 *   • приложение WeSetup — само, по памяти и ядрам (`DeviceClass.java`):
 *     до первой строки страницы кладёт `window.__wesetupDevice`;
 *   • браузер — `navigator.deviceMemory` ≤ 2 ГБ (есть только в Chromium) или
 *     Android с ≤ 4 ядрами.
 *
 * Тот же скрипт в <head>:
 *   • пропускает переход между страницами (View Transitions) в лёгком режиме,
 *     с «Без анимации» и с системным «Уменьшить движение» — `pageswap` на
 *     старой странице и `pagereveal` на новой;
 *   • если переход идёт, на `pagereveal` открывает уже пришедшие отложенные
 *     блоки React (`REACT_REVEAL_GLOBALS`). Браузер снимает новую страницу
 *     для перехода сразу после `pagereveal`, а React показывает такой блок
 *     только в следующем кадре: без этого переход снимал бы скелет
 *     `mini/loading.tsx` вместо экрана планшета, и его нижняя панель гасла бы
 *     и появлялась снова, а не стояла на месте;
 *   • в приложении убирает заставку, как только разметка страницы разобрана
 *     (`DOMContentLoaded`). Заставка ждёт страницу не дольше 4 с
 *     (`launchShowDuration` в `mobile/capacitor.config.ts`): раньше она
 *     держалась ровно 0,8 с и на медленной сети открывала белый экран.
 *     Именно `DOMContentLoaded`, а не первый кадр: пока заставка на экране,
 *     Android не рисует WebView, и `requestAnimationFrame` мог бы не прийти.
 */

/** Атрибут лёгкого режима на <html>. */
export const LITE_ATTR = "data-lite";

/** Браузер: столько памяти и меньше (`navigator.deviceMemory`, ГБ) — лёгкий режим. */
export const LITE_MAX_DEVICE_MEMORY_GB = 2;

/** Браузер на Android: столько ядер и меньше — лёгкий режим. */
export const LITE_MAX_ANDROID_CORES = 4;

/** Переход между страницами, мс (AC9: не дольше 240). Его же держат стили. */
export const PAGE_TRANSITION_MS = 200;

/**
 * Глобальные имена встроенного скрипта потоковой отрисовки React (`react-dom/server`): `$RB` —
 * очередь готовых к показу блоков `<Suspense>`, `$RV(queue)` — показ. React показывает их не раньше
 * следующего кадра; `pagereveal` открывает их сам, до снимка перехода. Внутренности React: тест
 * `device-lite.test.ts` сверяет имена с установленным React, чтобы обновление их не сломало молча.
 */
export const REACT_REVEAL_GLOBALS = { queue: "$RB", reveal: "$RV" } as const;

/** Что страница знает об устройстве. */
export type DeviceHints = {
  /**
   * `window.__wesetupDevice` из приложения (`{ ram, cores, lowRam, lite }`, `DevicePlugin.java`):
   * его решение `lite` главнее догадок браузера.
   */
  app?: { readonly lite?: unknown; readonly [key: string]: unknown } | null;
  /** `navigator.deviceMemory`, ГБ. */
  deviceMemory?: unknown;
  /** `navigator.hardwareConcurrency`. */
  cores?: unknown;
  userAgent?: string | null;
};

function positive(value: unknown): value is number {
  return typeof value === "number" && value > 0;
}

/** Слабое ли устройство. Тот же расчёт — в `deviceLiteBootstrapCode()`. */
export function isLiteDevice(hints: DeviceHints): boolean {
  const appLite = hints.app?.lite;
  if (typeof appLite === "boolean") return appLite;
  if (positive(hints.deviceMemory) && hints.deviceMemory <= LITE_MAX_DEVICE_MEMORY_GB) return true;
  return /android/i.test(hints.userAgent ?? "") && positive(hints.cores) && hints.cores <= LITE_MAX_ANDROID_CORES;
}

/**
 * Скрипт для <head> корневого layout — сразу после скрипта «Удобства чтения»
 * (`viewPrefsBootstrapCode`), до первой отрисовки. Без синтаксиса новее ES5:
 * он работает и в старых браузерах, где сайт должен хотя бы открыться.
 */
export function deviceLiteBootstrapCode(): string {
  // Порядок: флаг (от него зависит первый кадр), потом заставка, потом переходы. Каждая часть
  // под своим try: сбой одной не отменяет остальные.
  return `(function(){try{var w=window,d=document,h=d.documentElement,n=w.navigator||{};try{var a=w.__wesetupDevice,l;if(a&&typeof a.lite==="boolean")l=a.lite;else{var m=n.deviceMemory,c=n.hardwareConcurrency;l=(typeof m==="number"&&m>0&&m<=${LITE_MAX_DEVICE_MEMORY_GB})||(/android/i.test(n.userAgent||"")&&typeof c==="number"&&c>0&&c<=${LITE_MAX_ANDROID_CORES});}if(l)h.setAttribute("${LITE_ATTR}","");}catch(e){}d.addEventListener("DOMContentLoaded",function(){try{var p=w.Capacitor&&w.Capacitor.Plugins,s=p&&p.SplashScreen,r=s&&s.hide&&s.hide();if(r&&r.catch)r.catch(function(){});}catch(e){}});function calm(){return h.hasAttribute("${LITE_ATTR}")||h.hasAttribute("${STILL_ATTR}")||!!(w.matchMedia&&w.matchMedia("(prefers-reduced-motion: reduce)").matches);}function gate(e){try{var t=e&&e.viewTransition;if(!t)return;if(calm()){t.skipTransition();return;}var q=w.${REACT_REVEAL_GLOBALS.queue},v=w.${REACT_REVEAL_GLOBALS.reveal};if(e.type==="pagereveal"&&q&&q.length&&typeof v==="function")v(q);}catch(x){}}w.addEventListener("pageswap",gate);w.addEventListener("pagereveal",gate);}catch(e){}})();`;
}
