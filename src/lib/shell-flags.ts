/**
 * Флаги оболочки на `<html>` вместо `body:has(...)` в CSS (Lighthouse
 * 2026-12-11).
 *
 * Раньше стили кабинета и тёмной темы спрашивали у всего документа:
 * `body:has(.app-shell[data-app-theme="dark"]) .bg-white`,
 * `html:not(:has([data-partner-accent]))` и т. п. — почти 800 таких
 * селекторов. С `:has()` на корне браузер при любой правке DOM заново
 * проверяет стили всей страницы: на публичных страницах пересчёт стилей
 * занимал 3–8 с на телефоне (без них — 0,3–2 с).
 *
 * Теперь скрипт в `<head>` смотрит, что есть в документе, и ставит на
 * `<html>` пустые атрибуты `data-s-*`, а CSS проверяет их:
 * `body:is([data-s-dark][data-s-dark] *)`. Атрибут повторён столько раз,
 * сколько классов было внутри `:has()`, — специфичность селекторов не
 * меняется, порядок перекрытия правил остаётся прежним.
 *
 * MutationObserver ставится до `<body>` и видит узлы, которые вставляет
 * парсер, — флаги появляются до первой отрисовки, без вспышки темы. Потом
 * он же следит за переходами по сайту и переключением темы.
 *
 * Модуль без React и без `window` — его берут сервер и тесты.
 */

export type ShellFlag = {
  /** Атрибут на `<html>`. */
  attr: string;
  /** Что ищем. */
  selector: string;
  /** `body` — только внутри `<body>` (было `body:has`), `html` — во всём документе (было `html:has`). */
  scope: "body" | "html";
};

export const SHELL_FLAGS: readonly ShellFlag[] = [
  { attr: "data-s-app", selector: ".app-shell:not(.mini-root, .public-theme)", scope: "body" },
  { attr: "data-s-shell", selector: ".app-shell", scope: "body" },
  { attr: "data-s-dark", selector: '.app-shell[data-app-theme="dark"]', scope: "body" },
  { attr: "data-s-sidebar", selector: "[data-app-sidebar]", scope: "body" },
  { attr: "data-s-mini", selector: ".mini-root", scope: "html" },
  { attr: "data-s-tabbar", selector: "[data-mobile-tabbar]", scope: "html" },
  { attr: "data-s-typing", selector: "[data-mobile-tabbar][data-typing]", scope: "html" },
  { attr: "data-s-dock-open", selector: "[data-page-dock][data-open]", scope: "html" },
  { attr: "data-s-dark-any", selector: '[data-app-theme="dark"]', scope: "html" },
  { attr: "data-s-partner", selector: "[data-partner-accent]", scope: "html" },
  // Плавающая панель общего планшета (2026-12-15): липкие кнопки встают над ней.
  { attr: "data-s-kiosk-dock", selector: "[data-kiosk-dock]", scope: "body" },
];

/**
 * Атрибуты, от которых зависят флаги. `class` не следим: `.app-shell` и
 * `.mini-root` есть у элемента с рождения, а на `<body>` (где скрипт темы
 * добавляет класс) `body:has` и не смотрел.
 */
export const SHELL_FLAG_ATTRIBUTES = [
  "data-app-theme",
  "data-partner-accent",
  "data-open",
  "data-typing",
  "data-mobile-tabbar",
  "data-page-dock",
  "data-app-sidebar",
] as const;

export function shellFlagsBootstrapCode(): string {
  const flags = JSON.stringify(SHELL_FLAGS.map((f) => [f.attr, f.selector, f.scope === "body" ? 1 : 0]));
  const attrs = JSON.stringify(SHELL_FLAG_ATTRIBUTES);
  return `(function(){try{var d=document,h=d.documentElement,F=${flags};function sync(){var b=d.body;for(var i=0;i<F.length;i++){var r=F[i][2]?b:h;h.toggleAttribute(F[i][0],!!(r&&r.querySelector(F[i][1])));}}new MutationObserver(sync).observe(h,{subtree:true,childList:true,attributes:true,attributeFilter:${attrs}});sync();}catch(e){}})();`;
}
