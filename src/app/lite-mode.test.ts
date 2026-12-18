import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { deviceLiteBootstrapCode, LITE_ATTR, PAGE_TRANSITION_MS } from "@/lib/device-lite";
import { QR_FILL_CSS, renderKioskDock, renderPage } from "@/lib/journal-fill-html";
import { QR_PAGE_TRANSITION_CSS } from "@/lib/qr-motion-css";

/**
 * Сторож для `lite-mode.css` (спека `.agent/tasks/app-native-smooth-2026-12-17`, AC8–AC9).
 * Связь стилей со страницами — по тексту файлов, импорт её не проверит: новая анимация с
 * размытием в `globals.css` должна попасть и в лёгкий режим.
 */

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

const LITE = stripComments(read("src/app/lite-mode.css"));
const GLOBALS = stripComments(read("src/app/globals.css"));
const LAYOUT = read("src/app/layout.tsx");

/** Innermost rules `selector { body }` — those of `@media` blocks included, `@keyframes` steps skipped. */
function rules(css: string): Array<{ selector: string; body: string }> {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((match) => ({ selector: match[1].trim(), body: match[2] }))
    .filter(({ selector }) => !/^(from|to|\d+%)(\s*,\s*(from|to|\d+%))*$/.test(selector));
}

/** Body of the lite rule that switches the blur filter off. */
function liteNoBlurSelector(): string {
  const rule = rules(LITE).find(({ body }) => /filter:\s*none\s*!important/.test(body) && !/backdrop/.test(body));
  assert.ok(rule, "в лёгком режиме есть правило «без размытия»");
  return rule.selector;
}

describe("лёгкий режим: что выключено", () => {
  it("размытие подложки — у всех элементов, их псевдоэлементов и подложки окон", () => {
    const rule = rules(LITE).find(({ body }) => /(^|[^-])backdrop-filter:\s*none\s*!important/.test(body));
    assert.ok(rule, "правило backdrop-filter: none !important");
    assert.match(rule.body, /-webkit-backdrop-filter:\s*none\s*!important/);
    for (const selector of ["html[data-lite] *", "html[data-lite] *::before", "html[data-lite] *::after", "html[data-lite] ::backdrop"]) {
      assert.ok(rule.selector.split(",").map((part) => part.trim()).includes(selector), selector);
    }
  });

  it("каждая анимация с blur() в globals.css снимается в лёгком режиме", () => {
    const blurred = [...GLOBALS.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)]
      .filter((match) => /blur\(\s*[1-9]/.test(match[2]))
      .map((match) => match[1]);
    assert.deepEqual(blurred.sort(), ["landing-rise", "motion-pop-in", "motion-swap-in"], "список анимаций с размытием");
    const covered = liteNoBlurSelector();
    const users = rules(GLOBALS).filter(({ body }) =>
      blurred.some((name) => new RegExp(`animation(-name)?:[^;]*\\b${name}\\b`).test(body)),
    );
    assert.ok(users.length >= 5, "нашлись правила, которые их запускают");
    for (const { selector } of users) {
      for (const part of selector.split(",")) {
        const classes = [...part.replace(/:not\([^)]*\)/g, "").matchAll(/\.([\w-]+)/g)].map((match) => match[1]);
        const subject = classes[classes.length - 1];
        assert.ok(subject, `у «${part.trim()}» есть класс`);
        assert.ok(covered.includes(`.${subject}`), `.${subject} (${part.trim()}) — без размытия в лёгком режиме`);
      }
    }
  });

  it("размытие в переходах (кнопка отправки, подпись кнопки контактов, секции лендинга)", () => {
    const covered = liteNoBlurSelector();
    for (const name of [".motion-submit-label", ".motion-fab-label"]) assert.ok(covered.includes(name), name);
    assert.match(covered, /html\[data-lite\]\.landing-motion-ready \.landing-page > :is\(section, footer\)/);
    // Других статичных blur() в globals.css, кроме этих правил и анимаций, нет.
    const staticBlur = rules(GLOBALS).filter(({ body }) => /(^|[;\s])filter:\s*blur\(\s*[1-9]/.test(body));
    for (const { selector } of staticBlur) {
      assert.ok(
        /motion-submit-label|motion-fab-label|landing-motion-ready \.landing-page/.test(selector),
        `новое размытие «${selector}» — добавьте его в lite-mode.css`,
      );
    }
  });

  it("каскады появления и блик скелетонов", () => {
    assert.match(LITE, /html\[data-lite\] :is\(\[data-motion-stagger\], \[data-mini-stagger\]\) > \*\s*\{\s*animation:\s*none !important;/);
    assert.match(LITE, /html\[data-lite\] \.skeleton-shimmer::after\s*\{\s*content:\s*none !important;/);
    assert.match(LITE, /html\[data-lite\] \.mini-skeleton-bar\s*\{\s*animation:\s*none !important;\s*background:\s*var\(--mini-skeleton-base\) !important;/);
  });

  it("атрибут тот же, что ставит скрипт", () => {
    assert.equal(LITE_ATTR, "data-lite");
    assert.ok(!/\[data-(?!lite|view-still|motion-stagger|mini-stagger|kiosk-dock|testid)[\w-]+\]/.test(LITE), "в стилях только известные атрибуты");
  });
});

describe("переход между страницами", () => {
  const media = LITE.slice(LITE.indexOf("@media (prefers-reduced-motion: no-preference)"));

  it("включён для полных переходов и только без «Уменьшить движение»", () => {
    assert.match(media, /^@media \(prefers-reduced-motion: no-preference\) \{\s*@view-transition \{\s*navigation: auto;\s*\}/);
    assert.equal(LITE.match(/@view-transition/g)?.length, 1, "одно правило @view-transition");
  });

  it("длится PAGE_TRANSITION_MS (≤ 240 мс): старая страница гаснет, новая поднимается", () => {
    const durations = [...LITE.matchAll(/animation-duration:\s*(\d+)ms/g)].map((match) => Number(match[1]));
    assert.deepEqual(durations, [PAGE_TRANSITION_MS]);
    assert.ok(PAGE_TRANSITION_MS <= 240);
    assert.match(LITE, /::view-transition-old\(root\)\s*\{\s*animation-name: wesetup-page-out;/);
    assert.match(LITE, /::view-transition-new\(root\)\s*\{\s*animation-name: wesetup-page-in;/);
    assert.match(LITE, /@keyframes wesetup-page-out \{\s*to \{\s*opacity: 0;/);
    assert.match(LITE, /@keyframes wesetup-page-in \{\s*from \{\s*opacity: 0;\s*transform: translateY\(8px\);/);
  });

  it("старая и новая страницы складываются (plus-lighter): середина перехода не темнеет", () => {
    assert.match(media, /::view-transition-old\(root\),\s*::view-transition-new\(root\)\s*\{\s*mix-blend-mode: plus-lighter;\s*\}/);
  });

  it("шапка, нижнее меню и панель планшета — свои слои, каждый с одним именем", () => {
    const names = [...media.matchAll(/([^{}]+)\{\s*view-transition-name:\s*([\w-]+);\s*\}/g)].map((match) => ({
      selector: match[1].trim(),
      name: match[2],
    }));
    assert.deepEqual(
      names.map(({ name }) => name),
      ["wesetup-topbar", "wesetup-nav", "wesetup-dock"],
    );
    for (const { selector } of names) {
      assert.ok(selector.startsWith("html:not([data-lite]):not([data-view-still])"), `${selector}: имя только там, где переход идёт`);
    }
    assert.match(names[0].selector, /\.mini-topbar, \[data-testid="offline-app"\] > header/);
    assert.match(names[1].selector, /\.mini-nav-rail$/);
    assert.match(names[2].selector, /\[data-kiosk-dock\] > div$/);
  });
});

describe("смена экрана планшета без загрузки страницы", () => {
  it("проявление за 0,2 с, только прозрачность — fixed внутри экрана не съезжает", () => {
    assert.match(LITE, /\.kiosk-page-enter\s*\{\s*animation: kiosk-page-in 0\.2s ease-out backwards;\s*\}/);
    const frames = LITE.match(/@keyframes kiosk-page-in \{([\s\S]*?)\n\}/);
    assert.ok(frames, "кадры проявления");
    assert.match(frames[1], /opacity: 0;/);
    assert.doesNotMatch(frames[1], /transform|translate|scale|filter/);
  });

  it("его надевают экраны планшета со связью и без неё — со второго экрана", () => {
    // Первый экран после загрузки страницы показывает переход между страницами: два проявления
    // сразу давали бы тусклый, запоздалый экран.
    const template = read("src/app/mini/kiosk/template.tsx");
    assert.match(template, /let screenShown = false;/);
    assert.match(template, /className=\{enter \? "kiosk-page-enter flex flex-1 flex-col" : "flex flex-1 flex-col"\}/);
    assert.match(template, /useEffect\(\(\) => \{\s*screenShown = true;\s*\}, \[\]\);/);
    const offline = read("src/components/offline/app/offline-app.tsx");
    assert.match(offline, /if \(!viewChanged && view !== firstView\) setViewChanged\(true\);/);
    assert.match(offline, /<div key=\{view\} className=\{viewChanged \? "kiosk-page-enter" : undefined\}>/);
  });
});

describe("подключение", () => {
  it("стили и скрипт — в корневом layout, скрипт сразу после «Удобства чтения»", () => {
    assert.match(LAYOUT, /import "\.\/lite-mode\.css";/);
    const viewPrefs = LAYOUT.indexOf("viewPrefsBootstrapCode() }}");
    const lite = LAYOUT.indexOf("deviceLiteBootstrapCode() }}");
    const shell = LAYOUT.indexOf("shellFlagsBootstrapCode() }}");
    assert.ok(viewPrefs > 0 && lite > viewPrefs && shell > lite, "порядок: viewPrefs → лёгкий режим → флаги оболочки");
  });
});

describe("страница журнала по QR (без React): тот же переход и лёгкий режим", () => {
  /** Без пробелов и последней `;` перед `}` — так сравнимы оформленный и сжатый CSS. */
  const norm = (css: string) => css.replace(/\s+/g, "").replace(/;\}/g, "}");
  const keyframes = (css: string, name: string) =>
    norm(css.match(new RegExp(`@keyframes ${name}\\s*\\{((?:[^{}]*\\{[^{}]*\\})*)[^{}]*\\}`))?.[0] ?? "");
  const allTransitions = (css: string) =>
    norm(css.match(/::view-transition-group\(\*\),\s*::view-transition-old\(\*\),\s*::view-transition-new\(\*\)\s*\{[^}]*\}/)?.[0] ?? "");
  const QR = QR_PAGE_TRANSITION_CSS;

  it("стили — в CSS страницы, скрипт лёгкого режима — в <head>, до стилей", () => {
    assert.ok(QR_FILL_CSS.includes(QR), "QR_FILL_CSS включает QR_PAGE_TRANSITION_CSS");
    const page = renderPage({ orgName: "Кафе", title: "Журнал", body: "<p>—</p>" });
    const head = page.slice(0, page.indexOf("</head>"));
    const script = head.indexOf(`<script>${deviceLiteBootstrapCode()}</script>`);
    assert.ok(script > 0, "скрипт в <head>");
    assert.ok(script < head.indexOf("<style>"), "флаг стоит раньше, чем браузер разберёт стили");
  });

  it("лёгкий режим снимает размытие подложки (панель планшета, листы)", () => {
    assert.match(
      QR,
      /html\[data-lite\] \*,html\[data-lite\] \*::before,html\[data-lite\] \*::after,html\[data-lite\] ::backdrop\{-webkit-backdrop-filter:none!important;backdrop-filter:none!important\}/,
    );
  });

  it("одно правило перехода — с той же длительностью, кривой и кадрами, что у сайта", () => {
    assert.match(QR, /@media \(prefers-reduced-motion:no-preference\)\{@view-transition\{navigation:auto\}/);
    assert.equal(QR.match(/@view-transition/g)?.length, 1);
    assert.deepEqual([...QR.matchAll(/animation-duration:(\d+)ms/g)].map((match) => Number(match[1])), [PAGE_TRANSITION_MS]);
    assert.ok(allTransitions(LITE), "правило ::view-transition-*(*) сайта");
    assert.equal(allTransitions(QR), allTransitions(LITE));
    for (const name of ["wesetup-page-out", "wesetup-page-in"]) {
      assert.ok(keyframes(LITE, name), `${name} на сайте`);
      assert.equal(keyframes(QR, name), keyframes(LITE, name), name);
    }
    assert.match(QR, /::view-transition-old\(root\)\{animation-name:wesetup-page-out\}/);
    assert.match(QR, /::view-transition-new\(root\)\{animation-name:wesetup-page-in\}/);
    assert.match(QR, /::view-transition-old\(root\),::view-transition-new\(root\)\{mix-blend-mode:plus-lighter\}/);
  });

  it("панель планшета — тот же слой wesetup-dock, что [data-kiosk-dock] > div экранов React", () => {
    assert.match(QR, /html:not\(\[data-lite\]\):not\(\[data-view-still\]\) \.kd-bar\{view-transition-name:wesetup-dock\}/);
    assert.equal(QR.match(/view-transition-name:/g)?.length, 1, "других имён на странице нет");
    const dock = renderKioskDock({ label: "Панель", home: "Домой", inspection: "Проверка", scan: "Сканировать QR" });
    assert.match(dock, /<nav class="kd"[^>]*\bdata-kiosk-dock\b[^>]*><div class="kd-bar">/);
  });
});
