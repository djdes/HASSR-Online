import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("./select.tsx", import.meta.url), "utf8");

/** Base classes of `SelectTrigger`: the first string of its `cn(...)`. */
function triggerClasses(): string[] {
  const from = source.indexOf('data-slot="select-trigger"');
  assert.ok(from > 0, "SelectTrigger");
  const match = source.slice(from).match(/className=\{cn\(\s*(?:\/\/[^\n]*\n\s*)*"([^"]+)"/);
  assert.ok(match, "base classes of SelectTrigger");
  return match[1].split(/\s+/);
}

test("поле списка не шире своего контейнера: длинное значение обрезается внутри поля", () => {
  // Поле — `w-fit` и `whitespace-nowrap`: его ширина равна выбранному значению.
  // Длинное значение (ФИО ответственного, название) выталкивало поле за карточку,
  // а в «Новом плане» поле приоритета (183 px в ячейке на 150 px) заходило под
  // кнопку удаления строки (замер 08.12.2026). `max-w-full` действует, только
  // когда поле уже шире контейнера, и поля, которые помещаются, не меняет.
  const classes = triggerClasses();
  assert.ok(classes.includes("w-fit"), "поле по-прежнему по ширине значения");
  assert.ok(classes.includes("max-w-full"), "но не шире контейнера");
  // Значение обрезается: одна строка без переноса, лишнее скрыто.
  assert.ok(classes.includes("whitespace-nowrap"));
  assert.ok(classes.includes("*:data-[slot=select-value]:line-clamp-1"));
});

test("свой предел ширины у поля сохраняется: классы сводит tailwind-merge", async () => {
  const { cn } = await import("../../lib/utils");
  const merged = cn(triggerClasses().join(" "), "max-w-[240px]").split(/\s+/);
  assert.ok(merged.includes("max-w-[240px]"));
  assert.ok(!merged.includes("max-w-full"));
});
