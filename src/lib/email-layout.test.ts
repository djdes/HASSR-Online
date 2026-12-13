import assert from "node:assert/strict";
import test from "node:test";

import { EMAIL_BOX_FILL, emailHeading, enlargeEmailHtml, renderEmailLayout, unifyEmailBoxes } from "@/lib/email";

/**
 * Общий шаблон писем. 21.11.2026: во всю ширину, без тёмной полосы, текст и
 * кнопки крупнее (спека emails-redesign-2026-11-21). 10.12.2026 («письма
 * смотрятся плохо, единый стиль»): бланк как у КП и «Писем» — знак «сетап»,
 * «Ваш электронный ХАССП» и оба телефона на белом, пунктирная линия-маршрут,
 * заголовок тёмным текстом без цветной полосы, подвал с телефонами и почтой.
 * 12.12.2026 («сверху и снизу одинаково»): сверху крупный знак с подписью и
 * маршрут редкими точками; снизу тонкая линия, знак мельче без подписи,
 * значки MAX, затем Telegram — ссылками на поддержку, копирайт без слогана.
 * 13.12.2026 («симметрично»): под знаком в подвале — тот же слоган, что сверху
 * (один раз на подвал); кнопки одного цвета, плашки одного вида.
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
  assert.match(head, /brand\/logo-email\.png" width="136" height="36"/, "знак в шапке крупный");
  assert.ok(head.includes("Ваш электронный ХАССП"));
  assert.ok(plain(head).indexOf("+7 (495) 109-65-43") < plain(head).indexOf("+7 (925) 305-80-77"), "сначала 495, потом мобильный");
  assert.match(head, /href="tel:\+74951096543"[\s\S]*href="tel:\+79253058077"/);
  assert.match(head, /data-email-route/, "линия-маршрут, как в КП");
  assert.match(head, /background-image:url\(https:\/\/wesetup\.ru\/email\/route-dot\.png\);background-repeat:repeat-x/, "редкие круглые точки, не сплошной пунктир");
  assert.doesNotMatch(head, /dotted/);
  assert.match(html, /<h1 class="ws-title" style="[^"]*color:#0b1024[^"]*">Код подтверждения<\/h1>/, "«— СЕТАП» из темы в заголовок не идёт");
  assert.match(html, /font-size:17px;line-height:1\.55/, "базовый кегль 17 px");
  assert.match(html, /<p style="margin:0;font-size:16px">Код<\/p>/, "14 px тела → 16 px");
  assert.match(html, /padding:15px 28px;border-radius:14px;font-weight:600;font-size:16px/, "кнопка крупнее");
  // Подвал: тонкая линия (не маршрут), знак мельче и без подписи, значки MAX → Telegram, контакты, копирайт.
  const footerHtml = html.slice(html.indexOf("data-email-footer"));
  const footer = plain(footerHtml);
  assert.doesNotMatch(footerHtml, /data-email-route/, "подвал не повторяет шапку");
  assert.match(footerHtml, /brand\/logo-email\.png" width="72" height="19"[^>]*><div [^>]*>Ваш электронный ХАССП<\/div>/, "знак в подвале мельче, слоган под ним");
  assert.equal(footer.split("Ваш электронный ХАССП").length - 1, 1, "слоган под знаком подвала — один раз, как в шапке");
  const max = footerHtml.indexOf('href="https://max.ru/u/');
  const telegram = footerHtml.indexOf('href="https://t.me/wesetup_support"');
  assert.ok(max > 0 && telegram > max, "сначала MAX, потом Telegram");
  assert.match(footerHtml, /email\/icon-max\.png"[^>]*alt="MAX"/);
  assert.match(footerHtml, /email\/icon-telegram\.png"[^>]*alt="Telegram"/);
  assert.ok(!footer.includes("@wesetup_support"), "канал — значком, без текста");
  for (const part of ["+7 (495) 109-65-43", "+7 (925) 305-80-77", "admin@wesetup.ru", "wesetup.ru", "&copy; 2026 СЕТАП</p>"]) {
    assert.ok(footer.includes(part), part);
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

test("плашки одного вида: нейтральные заливки и рамки → мягкая заливка без рамки, статусы и кнопки не трогаем", () => {
  assert.equal(
    unifyEmailBoxes('<div style="background:#eef1ff;border:1px solid #c7ccea;border-radius:8px;padding:20px">a</div>'),
    `<div style="background:${EMAIL_BOX_FILL};border-radius:14px;padding:20px">a</div>`,
  );
  assert.equal(unifyEmailBoxes('<div style="background:#f5f6ff">a</div>'), `<div style="background:${EMAIL_BOX_FILL};border-radius:14px">a</div>`);
  for (const keep of ['<div style="background:#fef2f2;border:1px solid #fecaca">a</div>', '<a style="display:inline-block;background:#eef1ff">b</a>']) {
    assert.equal(unifyEmailBoxes(keep), keep);
  }
});

test("письма с переводом: копирайт без слогана, тот же подвал", () => {
  const html = renderEmailLayout("Код", "<p>x</p>");
  assert.match(html, /&copy; 2026 СЕТАП<\/p>/);
});
