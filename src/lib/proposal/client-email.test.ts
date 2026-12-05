import assert from "node:assert/strict";
import test from "node:test";

import { clientProposalEmail } from "./client-email";

/*
 * Письмо с КП из карточки клиента (2026-12-05), вёрстка под телефон: короткий
 * заголовок, текст с жирным, главное о цене, кнопка во всю ширину, адрес ссылки
 * — только мелкой запасной строкой; вложение упоминается, только если оно есть.
 * Текстовая часть — для почтовиков без HTML.
 */

const URL = "https://wesetup.ru/kp/c/cmxlink000001.abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";
const SUMMARY = {
  planName: "Премиум",
  price: "2 490 ₽ в месяц за точку при оплате за год",
  trial: "14 дней — бесплатно и без карты",
  validUntil: "Цены действуют до 31 декабря 2026 г.",
};
const MESSAGE = "Здравствуйте!\n\nПервые **14 дней — бесплатно и без карты**.\n\nС уважением, Анна";

test("заголовок полосы — короткий, тело: текст с жирным, главное о цене, кнопка и запасная ссылка", () => {
  const email = clientProposalEmail({ message: MESSAGE, url: URL, summary: SUMMARY, attachment: "КП WeSetup — ООО «БФС».pdf" });
  assert.equal(email.heading, "Коммерческое предложение");
  assert.match(email.bodyHtml, /<strong style="[^"]+">14 дней — бесплатно и без карты<\/strong>/);
  for (const label of ["Тариф", "Стоимость", "Пробный период"]) assert.ok(email.bodyHtml.includes(`>${label}<`), label);
  assert.ok(email.bodyHtml.includes("«Премиум»"));
  assert.ok(email.bodyHtml.includes(SUMMARY.price));
  assert.ok(email.bodyHtml.includes(SUMMARY.validUntil));
  assert.match(email.bodyHtml, new RegExp(`<a href="${URL.replace(/\./g, "\\.")}"[^>]*>Открыть предложение</a>`));
  assert.match(email.bodyHtml, /<table role="presentation" width="100%"/);
  assert.ok(email.bodyHtml.includes("Откроется в браузере, вход не нужен."));
  assert.ok(email.bodyHtml.includes("Если кнопка не открывается, скопируйте ссылку:"));
  // Рвётся только сам адрес: слова строки («ссылку») на телефоне не режутся посередине.
  assert.ok(email.bodyHtml.includes(`скопируйте ссылку: <span style="word-break:break-all;overflow-wrap:anywhere">${URL}</span>`));
  assert.doesNotMatch(email.bodyHtml, /<p style="[^"]*word-break:break-all[^"]*">Если кнопка/);
  assert.equal(email.bodyHtml.split(URL).length - 1, 2, "адрес — в кнопке и в запасной строке");
  assert.doesNotMatch(email.bodyHtml, /Посмотреть предложение в браузере/);
  assert.ok(email.bodyHtml.includes("PDF-копия — во вложении: КП WeSetup — ООО «БФС».pdf"));
});

test("без вложения — ни строки о нём; имя файла экранировано", () => {
  const plain = clientProposalEmail({ message: MESSAGE, url: URL, summary: SUMMARY, attachment: null });
  assert.doesNotMatch(plain.bodyHtml, /во вложении/);
  assert.doesNotMatch(plain.text, /во вложении/);
  const odd = clientProposalEmail({ message: MESSAGE, url: URL, summary: SUMMARY, attachment: "КП <b>.pdf" });
  assert.ok(odd.bodyHtml.includes("КП &lt;b&gt;.pdf"));
});

test("без срока цен — строки срока нет", () => {
  const email = clientProposalEmail({ message: MESSAGE, url: URL, summary: { ...SUMMARY, validUntil: null }, attachment: null });
  assert.doesNotMatch(email.bodyHtml, /Цены действуют/);
  assert.doesNotMatch(email.text, /Цены действуют/);
});

test("текстовая часть и прехедер: без звёздочек, главное о цене, ссылка, вложение", () => {
  const email = clientProposalEmail({ message: MESSAGE, url: URL, summary: SUMMARY, attachment: "КП.pdf" });
  assert.ok(email.text.startsWith("Здравствуйте!\n\nПервые 14 дней — бесплатно и без карты."));
  assert.doesNotMatch(email.text, /\*\*/);
  assert.ok(email.text.includes("Тариф: «Премиум»"));
  assert.ok(email.text.includes(`Стоимость: ${SUMMARY.price}`));
  assert.ok(email.text.includes(`Пробный период: ${SUMMARY.trial}`));
  assert.ok(email.text.includes(SUMMARY.validUntil));
  assert.ok(email.text.includes(`Открыть предложение: ${URL}`));
  assert.ok(email.text.includes("PDF-копия — во вложении: КП.pdf"));
  assert.equal(email.preheader, `Тариф «Премиум» · ${SUMMARY.price}`);
});

test("текст письма экранирован: HTML из окна не исполняется", () => {
  const email = clientProposalEmail({ message: "<script>alert(1)</script>", url: URL, summary: SUMMARY, attachment: null });
  assert.doesNotMatch(email.bodyHtml, /<script>/);
  assert.ok(email.bodyHtml.includes("&lt;script&gt;"));
});
