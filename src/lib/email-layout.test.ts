import assert from "node:assert/strict";
import test from "node:test";

import { emailHeading, enlargeEmailHtml, renderEmailLayout } from "@/lib/email";

/**
 * Общий шаблон писем. 21.11.2026: во всю ширину, без тёмной полосы, текст и
 * кнопки крупнее (спека emails-redesign-2026-11-21). 10.12.2026 («письма
 * смотрятся плохо, единый стиль»): бланк как у КП и «Писем» — знак «сетап»,
 * «Ваш электронный ХАССП» и оба телефона на белом, пунктирная линия-маршрут,
 * заголовок тёмным текстом без цветной полосы, подвал с телефонами и почтой.
 */

const BUTTON = 'style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px"';
const plain = (html: string) => html.replace(/&nbsp;/g, " ");

test("шаблон: бланк КП — знак, подпись и оба телефона, линия-маршрут, заголовок тёмным текстом", () => {
  const html = renderEmailLayout("Код подтверждения — СЕТАП", `<p style="margin:0;font-size:14px">Код</p><a href="https://wesetup.ru" ${BUTTON}>Войти</a>`, null, {
    footerHtml: '<p style="margin:16px 0;font-size:12px;color:#a1a1aa;text-align:center">Отписаться</p>',
  });
  assert.doesNotMatch(html, /background:#0b1024/, "нет тёмной полосы");
  assert.doesNotMatch(html, /linear-gradient/, "нет цветной полосы под заголовком");
  assert.doesNotMatch(html, /padding:32px 16px/, "нет серых полей вокруг письма");
  assert.match(html, /max-width:600px/);
  assert.match(html, /<body style="margin:0;padding:0;background:#ffffff/);
  // Шапка: знак на белом, подпись «Ваш электронный ХАССП», справа — 495 и мобильный, сайт.
  const head = html.slice(html.indexOf("data-email-letterhead"), html.indexOf("<h1"));
  assert.match(head, /brand\/logo-email\.png/);
  assert.ok(head.includes("Ваш электронный ХАССП"));
  assert.ok(plain(head).indexOf("+7 (495) 109-65-43") < plain(head).indexOf("+7 (925) 305-80-77"), "сначала 495, потом мобильный");
  assert.match(head, /href="tel:\+74951096543"[\s\S]*href="tel:\+79253058077"/);
  assert.match(head, /data-email-route/, "пунктирная линия-маршрут, как в КП");
  assert.match(html, /<h1 class="ws-title" style="[^"]*color:#0b1024[^"]*">Код подтверждения<\/h1>/, "«— СЕТАП» из темы в заголовок не идёт");
  assert.match(html, /font-size:17px;line-height:1\.55/, "базовый кегль 17 px");
  assert.match(html, /<p style="margin:0;font-size:16px">Код<\/p>/, "14 px тела → 16 px");
  assert.match(html, /padding:15px 28px;border-radius:14px;font-weight:600;font-size:16px/, "кнопка крупнее");
  // Подвал: линия, знак, оба телефона, почта, сайт, Telegram, копирайт СЕТАП.
  const footer = plain(html.slice(html.indexOf("data-email-footer")));
  for (const part of ["data-email-route", "+7 (495) 109-65-43", "+7 (925) 305-80-77", "admin@wesetup.ru", "wesetup.ru", "@wesetup_support", "© 2026 СЕТАП · Ваш электронный ХАССП"]) {
    assert.ok(footer.includes(part.replace("©", "&copy;")) || footer.includes(part), part);
  }
  assert.doesNotMatch(html, /WeSetup/);
  assert.doesNotMatch(html.slice(html.indexOf("Отписаться") - 200), /text-align:center/, "подвал слева");
  assert.match(html, /<meta name="color-scheme" content="light">/);
});

test("заголовок письма из темы: без «— СЕТАП/WeSetup» в конце и «СЕТАП:» в начале, с заглавной", () => {
  assert.equal(emailHeading("Код подтверждения — WeSetup"), "Код подтверждения");
  assert.equal(emailHeading("СЕТАП: видеопрезентация и презентация в PDF"), "Видеопрезентация и презентация в PDF");
  assert.equal(emailHeading("Invitation — SETAP"), "Invitation");
  assert.equal(emailHeading("Счёт № 12 на оплату СЕТАП"), "Счёт № 12 на оплату СЕТАП");
});

test("крупнее только мелкое: 11–16 px +2, заголовки и служебные кегли не трогаем", () => {
  assert.equal(enlargeEmailHtml('<p style="font-size:12px">a</p>'), '<p style="font-size:14px">a</p>');
  assert.equal(enlargeEmailHtml('<p style="font-size: 16px">a</p>'), '<p style="font-size:18px">a</p>');
  for (const size of ["1px", "17px", "18px", "32px"]) {
    assert.equal(enlargeEmailHtml(`<p style="font-size:${size}">a</p>`), `<p style="font-size:${size}">a</p>`);
  }
  assert.equal(enlargeEmailHtml("<p>без стилей</p>"), "<p>без стилей</p>");
});
