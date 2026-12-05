import assert from "node:assert/strict";
import test from "node:test";

import { emphasisHtml, emphasisTelegram, emphasizeSelection, parseEmphasis, stripEmphasis } from "./rich-text";

/*
 * Жирное выделение (2026-12-05): «**текст**» — жирным в письме, в Telegram и в
 * листах КП. Пара звёздочек нужна с текстом внутри; одиночные «**» и пустые
 * «****» остаются как написаны, а HTML из текста не исполняется.
 */

test("**…** — жирный кусок между обычными", () => {
  assert.deepEqual(parseEmphasis("Первые **14 дней** бесплатно"), [
    { text: "Первые ", strong: false },
    { text: "14 дней", strong: true },
    { text: " бесплатно", strong: false },
  ]);
  assert.deepEqual(parseEmphasis("**всё**"), [{ text: "всё", strong: true }]);
  assert.deepEqual(parseEmphasis("**а** и **б**"), [
    { text: "а", strong: true },
    { text: " и ", strong: false },
    { text: "б", strong: true },
  ]);
});

test("одиночные и пустые звёздочки остаются текстом", () => {
  assert.deepEqual(parseEmphasis("**а"), [{ text: "**а", strong: false }]);
  assert.deepEqual(parseEmphasis("****"), [{ text: "****", strong: false }]);
  assert.deepEqual(parseEmphasis("2 ** 3 = 8"), [{ text: "2 ** 3 = 8", strong: false }]);
  assert.deepEqual(parseEmphasis("**а** и **б"), [
    { text: "а", strong: true },
    { text: " и **б", strong: false },
  ]);
  assert.deepEqual(parseEmphasis(""), []);
});

test("stripEmphasis убирает только парные звёздочки", () => {
  assert.equal(stripEmphasis("Первые **14 дней** бесплатно, 2 ** 3"), "Первые 14 дней бесплатно, 2 ** 3");
  assert.equal(stripEmphasis("без выделения"), "без выделения");
});

test("HTML письма: текст экранирован, жирное — <strong>", () => {
  assert.equal(emphasisHtml('<b>&"**x**'), "&lt;b&gt;&amp;&quot;<strong>x</strong>");
  assert.equal(emphasisHtml("**x**", "color:#0b1024"), '<strong style="color:#0b1024">x</strong>');
  assert.equal(emphasisHtml("**<script>alert(1)</script>**"), "<strong>&lt;script&gt;alert(1)&lt;/script&gt;</strong>");
});

test("HTML Telegram: экранирован, жирное — <b>", () => {
  assert.equal(emphasisTelegram("**<i>** & co"), "<b>&lt;i&gt;</b> &amp; co");
  assert.equal(emphasisTelegram("строка\n\n**вторая**"), "строка\n\n<b>вторая</b>");
});

test("«Ж»: каждый абзац выделения — своей парой «**»; письмо делит текст на абзацы, и пара через абзац оставалась звёздочками", () => {
  const text = "Здравствуйте!\n\nПервая мысль.\n\nВторая мысль.";
  const many = emphasizeSelection(text, text.indexOf("Первая"), text.length);
  assert.equal(many.value, "Здравствуйте!\n\n**Первая мысль.**\n\n**Вторая мысль.**");
  assert.equal(stripEmphasis(many.value), text);
  // Как рисует письмо: по абзацам — оба выделенных абзаца жирные, звёздочек не видно.
  assert.deepEqual(
    many.value.split(/\n{2,}/).map((paragraph) => parseEmphasis(paragraph).map((part) => part.strong)),
    [[false], [true], [true]],
  );
  assert.equal(many.value.slice(many.selectFrom, many.selectTo), "Первая мысль.**\n\n**Вторая мысль.");
  // Внутри одного абзаца — как раньше: пробелы по краям остаются снаружи, выделен сам текст.
  const one = emphasizeSelection("Первые 14 дней бесплатно", 6, 15);
  assert.equal(one.value, "Первые **14 дней** бесплатно");
  assert.equal(one.value.slice(one.selectFrom, one.selectTo), "14 дней");
  // Перенос строки внутри абзаца письмо рисует <br> в том же абзаце — пара одна.
  assert.equal(emphasizeSelection("а\nб", 0, 3).value, "**а\nб**");
  // Пустое выделение — «****» с курсором внутри.
  const empty = emphasizeSelection("Текст", 5, 5);
  assert.equal(empty.value, "Текст****");
  assert.equal(empty.selectFrom, 7);
  assert.equal(empty.selectTo, 7);
});
