import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A one-column grid whose track is `1fr` (that is `minmax(auto, 1fr)`) or `auto` grows to the
 * widest unbreakable line inside: a name with `truncate` is not cut, the card or the window gets
 * wider than the screen (spec `.agent/tasks/stretched-windows-sweep-2026-12-08`). The track of
 * such a grid is `minmax(0, 1fr)` — in Tailwind `grid-cols-1`.
 */

const SRC = join(process.cwd(), "src");

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(path);
    return entry.name.endsWith(".css") ? [path] : [];
  });
}

test("в CSS нет одноколоночной сетки с колонкой `1fr` или `auto`: только `minmax(0, 1fr)`", () => {
  for (const file of cssFiles(SRC)) {
    const bare = readFileSync(file, "utf8").match(/grid-template-columns:\s*(?:1fr|auto)\s*(?:!important)?\s*;/g) ?? [];
    assert.deepEqual(bare, [], `${file}: колонку раздвинет длинная строка, нужен minmax(0, 1fr)`);
  }
});

test("телефон: одна колонка кабинета не шире экрана, даже если внутри длинное название", () => {
  // These rules are `!important`, so they also decide for a grid that has `grid-cols-1`.
  const css = readFileSync(join(SRC, "app/globals.css"), "utf8");
  for (const selector of [".app-shell main .grid.md\\:grid-cols-2", ".app-shell main .grid.grid-cols-2:not(.no-mobile-shrink)"]) {
    const from = css.indexOf(`${selector} {`);
    assert.ok(from > 0, selector);
    const rule = css.slice(from, css.indexOf("}", from));
    assert.match(rule, /grid-template-columns:\s*minmax\(0, 1fr\) !important;/, selector);
  }
});
