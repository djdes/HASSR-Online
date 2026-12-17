import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { QR_FILL_CSS } from "@/lib/journal-fill-html";

const CSS = readFileSync("src/app/mini/mini-theme.css", "utf8");

/**
 * Сторож для `mini-theme.css`.
 *
 * Проверяется не вкус, а две вещи, которые ломались молча и были видны
 * только на телефоне — то есть не в типах, не в тестах и не в dev на
 * ноутбуке. Связь здесь по тексту файла, а не по импортам, поэтому
 * обычный тест её не поймал бы.
 */
describe("mini-theme: позиционирование прямых детей", () => {
  it("возвращает position тем, кто задаёт его сам", () => {
    // `.mini-root > *` задаёт position всем детям и тем самым перебивает
    // утилиты `.fixed` и `.sticky` — вес одинаковый, решает порядок
    // файлов. Из-за этого нижняя навигация уезжала в конец документа, а
    // шапка переставала быть липкой: выглядело как отсутствие навигации.
    for (const selector of [
      ".mini-root > .fixed",
      ".mini-root > .sticky",
      ".mini-root > .absolute",
    ]) {
      assert.ok(
        CSS.includes(selector),
        `нет возврата позиционирования: ${selector}`
      );
    }
  });

  it("«Перейти к содержимому» — вне потока: не сдвигает шапку вниз", () => {
    // Иначе невидимая ссылка занимала строку ~24 px над шапкой на каждом
    // экране приложения (владелец, 2026-12-17: «центруется неправильно»).
    assert.match(CSS, /\.mini-root > \.skip-to-content\s*\{[^}]*position:\s*fixed/);
  });

  it("общее правило про стопку слоёв осталось", () => {
    // Без него содержимое уходит под фоновые слои свечения и зерна.
    assert.match(CSS, /\.mini-root > \*\s*\{[^}]*z-index:\s*1/);
  });
});

describe("mini-theme: токены", () => {
  it("держит безопасные поля, слои и движение в одном месте", () => {
    for (const token of [
      "--mini-safe-t",
      "--mini-safe-b",
      "--mini-z-topbar",
      "--mini-z-nav",
      "--mini-z-overlay",
      "--mini-ease",
      "--mini-dur-fast",
    ]) {
      assert.ok(CSS.includes(token), `пропал токен ${token}`);
    }
  });

  it("не запрещает выделять значения журналов", () => {
    // `user-select: none` можно вешать только на элементы управления:
    // температуру и номер партии человек должен уметь скопировать.
    // Разбираем файл по правилам вручную: флаг `s` недоступен в целевой
    // версии, а без него точка не перешагнёт перенос строки.
    const rules = CSS.split("}");
    const blocked = rules.filter((rule) => /user-select:\s*none/.test(rule));
    for (const rule of blocked) {
      const selector = rule.slice(rule.lastIndexOf("\n", rule.indexOf("{"))).split("{")[0];
      assert.ok(
        /mini-press|mini-nav-rail|mini-topbar|mini-pill/.test(selector),
        `user-select: none на слишком широком селекторе: ${selector.trim()}`
      );
    }
  });
});

/** Без пробелов и ведущих нулей: `rgba(85, 102, 246, 0.55)` ≡ `rgba(85,102,246,.55)`. */
function compact(css: string): string {
  return css.replace(/\s+/g, "").replace(/([,(])0\./g, "$1.");
}

/** Значение объявления внутри блока `selector { … }` (первое вхождение). */
function declaration(css: string, selector: string, property: string): string | null {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) return null;
  const block = css.slice(start, css.indexOf("}", start));
  const match = new RegExp(`${property}:\\s*([^;]+);`).exec(block);
  return match ? match[1].trim() : null;
}

describe("mini-theme: узнаётся как QR-страницы", () => {
  it("шапка — тот же тёмно-синий градиент, что у QR-страниц", () => {
    // Владелец: мини-приложение «ощущается какой-то иной системой».
    // Шапка — главный признак QR-страниц; разъедется — снова разные системы.
    const qrHero = /\.hero\{[^}]*background:([^;}]+)/.exec(QR_FILL_CSS)?.[1];
    assert.ok(qrHero, "в QR_FILL_CSS нет фона шапки .hero");
    const miniHero = /--mini-hero:\s*([^;]+);/.exec(CSS)?.[1];
    assert.ok(miniHero, "нет токена --mini-hero");
    assert.equal(compact(miniHero), compact(qrHero));
    assert.equal(declaration(CSS, ".mini-topbar", "background"), "var(--mini-hero)");
  });

  it("индиго QR-страниц — акцент в обеих темах", () => {
    const accents = [...CSS.matchAll(/--mini-accent:\s*([^;]+);/g)].map((m) => m[1].trim());
    assert.ok(accents.length >= 2, "акцент должен быть задан в обеих темах");
    for (const accent of accents) assert.equal(accent, "#5566f6");
  });

  it("кнопки и поля в оболочке не ниже 48px, шрифт полей не меньше 16px", () => {
    // Под палец, в том числе на страницах кабинета, открытых в оболочке.
    const rules = CSS.split("}").filter((rule) => rule.includes("#mini-root main"));
    assert.ok(
      rules.some((rule) => /button/.test(rule) && /min-height:\s*48px/.test(rule)),
      "нет правила min-height: 48px для кнопок в оболочке"
    );
    assert.ok(
      rules.some((rule) => /textarea/.test(rule) && /min-height:\s*48px/.test(rule)),
      "нет правила min-height: 48px для полей в оболочке"
    );
    assert.ok(
      rules.some((rule) => /input, select, textarea/.test(rule) && /font-size:\s*16px/.test(rule)),
      "нет правила font-size: 16px для полей в оболочке"
    );
    assert.equal(declaration(CSS, ".mini-input", "font-size"), "17px");
    assert.equal(declaration(CSS, ".mini-btn-primary", "min-height"), "56px");
  });
});

describe("mini-theme: карточки темы в профиле", () => {
  it("тёмная тема: выбранная карточка — индиго тёмной темы кабинета, как в меню сайта", () => {
    // Тёмный индиго кнопок оболочки (#5566f6) на карточке #3a3757 — 2.5:1,
    // выбор терялся.
    const selector = '#mini-root[data-app-theme="dark"] [data-theme-tile]';
    assert.equal(declaration(CSS, selector, "--app-indigo"), "#7081f8");
    assert.equal(declaration(CSS, selector, "--app-indigo-deep"), "#a3adff");
  });

  it("у карточек нет невидимой подложки переключателя — она стоит ниже общего правила", () => {
    // Подложка `inset: -10px` у крупных карточек залезала на ссылку
    // «Логотип и цвета». Вес селекторов одинаковый — решает порядок.
    const general = CSS.indexOf('.mini-root main :is([role="checkbox"], [role="radio"], [role="switch"])::after {');
    const tiles = CSS.indexOf(".mini-root main [data-theme-tile]::after {");
    assert.ok(general > 0, "нет общего правила подложки");
    assert.ok(tiles > general, "правило карточек должно стоять ниже общего");
    assert.equal(declaration(CSS, ".mini-root main [data-theme-tile]::after", "content"), "none");
  });
});

describe("mini-theme: modern-web-guidance", () => {
  it("учитывает отступы прокрутки под фиксированные панели и безопасные зоны", () => {
    assert.match(CSS, /scroll-padding-top:\s*calc\(var\(--mini-safe-t\)/);
    assert.match(CSS, /scroll-padding-bottom:\s*calc\(var\(--mini-safe-b\)/);
  });

  it("использует container queries для упрощения мобильного вида и перенос текста", () => {
    assert.match(CSS, /container:\s*mini-main\s*\/\s*inline-size/);
    assert.match(CSS, /@container\s+mini-main\s*\(inline-size\s*<\s*34rem\)/);
    assert.match(CSS, /text-wrap:\s*balance/);
    assert.match(CSS, /text-wrap:\s*pretty/);
  });

  it("описывает нативный диалог редактирования с ::backdrop и полосу ролей", () => {
    assert.ok(CSS.includes(".mini-dialog {"));
    assert.ok(CSS.includes(".mini-dialog::backdrop {"));
    assert.ok(CSS.includes(".mini-role-bar {"));
  });
});

/**
 * Движение экранов (раунд 4): метки `data-mini-*` оживают только при
 * `prefers-reduced-motion: no-preference` и без «Без анимации»
 * (`data-view-still` на <html>). Иначе — статичный экран в конечном
 * состоянии: общее правило `reduce` выше гасит длительности, но не
 * задержки, и с `fill-mode: backwards` строки висели бы прозрачными.
 */
describe("mini-theme: движение экранов выключается", () => {
  const start = CSS.indexOf("@keyframes miniEnter");
  // Без комментариев: в них упоминаются запрещённые приёмы.
  const layer = CSS.slice(start).replace(/\/\*[\s\S]*?\*\//g, "");

  it("слой на месте", () => {
    assert.ok(start > 0, "нет слоя движения экранов");
    for (const mark of ["data-mini-stagger", "data-mini-done", "data-mini-tick", "data-mini-count", "data-mini-skeleton"]) {
      assert.ok(layer.includes(`[${mark}]`), `нет правила для ${mark}`);
    }
  });

  it("каждое правило с animation — под no-preference и без data-view-still", () => {
    const blocks = layer.split("@media (prefers-reduced-motion: no-preference)");
    // До первого блока — только @keyframes, вне блоков анимаций нет.
    assert.doesNotMatch(blocks[0].replace(/@keyframes[^{]*\{(?:[^{}]*\{[^}]*\})*[^}]*\}/g, ""), /animation(-delay)?:/);
    const rules = layer.split("}").filter((rule) => /\banimation(-delay)?:/.test(rule));
    assert.ok(rules.length >= 5);
    for (const rule of rules) {
      const head = rule.slice(0, rule.lastIndexOf("{"));
      const selector = head.slice(head.lastIndexOf("{") + 1);
      assert.match(selector, /html:not\(\[data-view-still\]\)/, `без выключателя: ${selector.trim()}`);
    }
    assert.match(layer, /html:not\(\[data-view-still\]\) \.mini-disclosure::details-content\s*\{\s*transition:/);
  });

  it("sibling-index() — за @supports с литералом, запас — :nth-child", () => {
    assert.ok(layer.includes("@supports (animation-delay: calc(sibling-index() * 0.1s))"));
    assert.ok(layer.includes("@supports not (animation-delay: calc(sibling-index() * 0.1s))"));
    assert.doesNotMatch(layer, /@supports[^{]*var\(/);
  });

  it("без will-change, fill-mode both/forwards и отскока сверх пружины", () => {
    assert.doesNotMatch(layer, /will-change/);
    assert.doesNotMatch(layer, /animation:[^;]*\b(both|forwards)\b/);
    assert.doesNotMatch(layer, /cubic-bezier\([^)]*,\s*-|cubic-bezier\([^,]*,\s*[^,]*,\s*[^,]*,\s*1\.[1-9]/);
    assert.doesNotMatch(layer, /\btransition-behavior:\s*allow-discrete\b[^;]*,|transition:[^;]*allow-discrete/);
  });
});
