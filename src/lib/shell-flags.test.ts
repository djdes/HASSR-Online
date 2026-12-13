import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { SHELL_FLAGS, shellFlagsBootstrapCode } from "@/lib/shell-flags";

const CSS = ["app-theme.css", "neutral-palette.css", "borderless.css", "view-prefs.css", "globals.css"].map((name) => ({
  name,
  text: readFileSync(path.join(process.cwd(), "src/app", name), "utf8"),
}));

/** Убирает блоки `@media print { … }` — там `body:has` пересчитывается только при печати. */
function withoutPrint(css: string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const start = css.indexOf("@media print", i);
    if (start < 0) return out + css.slice(i);
    out += css.slice(i, start);
    let depth = 0;
    let j = css.indexOf("{", start);
    for (; j < css.length; j++) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}" && --depth === 0) break;
    }
    i = j + 1;
  }
}

test("стили кабинета не спрашивают у корня документа :has() (пересчёт стилей на публичных страницах)", () => {
  for (const { name, text } of CSS) {
    const rootHas = withoutPrint(text.replace(/\/\*[\s\S]*?\*\//g, "")).match(
      /(?:^|[\s,(])(?:html|body|:root)(?:\[[^\]]*\])*:(?:not\()?has\((?!\[data-home-page\])/gm,
    );
    assert.equal(rootHas, null, `${name}: ${rootHas?.join(" | ")}`);
  }
});

test("каждый data-s-* из CSS ставит скрипт оболочки", () => {
  const known = new Set(SHELL_FLAGS.map((flag) => flag.attr));
  for (const { name, text } of CSS) {
    for (const [, attr] of text.matchAll(/\[(data-s-[a-z-]+)\]/g)) {
      assert.ok(known.has(attr), `${name}: ${attr} нет в SHELL_FLAGS`);
    }
  }
});

test("скрипт оболочки — валидный JS со всеми флагами", () => {
  const code = shellFlagsBootstrapCode();
  assert.doesNotThrow(() => new Function(code));
  for (const flag of SHELL_FLAGS) assert.ok(code.includes(flag.attr), flag.attr);
});
