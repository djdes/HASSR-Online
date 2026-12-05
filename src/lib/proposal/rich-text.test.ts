import assert from "node:assert/strict";
import test from "node:test";

import { emphasisHtml, emphasisTelegram, parseEmphasis, stripEmphasis } from "./rich-text";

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
