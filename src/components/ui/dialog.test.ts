import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("./dialog.tsx", import.meta.url), "utf8");

/** Base classes of `DialogContent`: the first string of its `cn(...)`. */
function contentClasses(): string[] {
  const from = source.indexOf('data-slot="dialog-content"');
  assert.ok(from > 0, "DialogContent");
  const match = source.slice(from).match(/className=\{cn\(\s*(?:\/\/[^\n]*\n\s*)*"([^"]+)"/);
  assert.ok(match, "base classes of DialogContent");
  return match[1].split(/\s+/);
}

test("окно не шире себя: единственная колонка сетки — minmax(0, 1fr)", () => {
  // `grid` без колонок даёт одну колонку `auto`: её ширина — самая широкая
  // непереносимая строка внутри. Название, которое должно обрезаться
  // многоточием, вместо этого раздвигало всё содержимое окна — справа
  // появлялась горизонтальная прокрутка (окно «Шаблон скачивается», PR #457;
  // замер 08.12.2026: колонка 637 px в окне на 460 px). `grid-cols-1` —
  // `repeat(1, minmax(0, 1fr))`: колонка всегда по ширине окна.
  const classes = contentClasses();
  assert.ok(classes.includes("grid"), "окно остаётся сеткой");
  assert.ok(classes.includes("grid-cols-1"), "колонка ограничена шириной окна");
});

test("окно со своими колонками их сохраняет: классы сводит tailwind-merge", async () => {
  const { cn } = await import("../../lib/utils");
  const merged = cn(contentClasses().join(" "), "grid-cols-2 sm:max-w-[640px]").split(/\s+/);
  assert.ok(merged.includes("grid-cols-2"));
  assert.ok(!merged.includes("grid-cols-1"));
});
