import { messageHtml } from "@/lib/client-documents";

import { stripEmphasis } from "./rich-text";
import type { ProposalSummary } from "./summary";

/**
 * Письмо с КП из карточки клиента (2026-12-05), вёрстка под телефон. Раньше
 * письмо было текстом окна, длинным адресом ссылки и строкой «Вложение: …»:
 * на телефоне адрес занимал три строки, а главного — цены — в письме не было.
 * Теперь: текст окна (с жирным), главное о цене блоком на светлой заливке
 * (подпись над значением — без двух колонок, которые на телефоне сжимаются),
 * кнопка «Открыть предложение» во всю ширину, адрес — мелкой запасной строкой,
 * вложение упоминается, только если оно есть. Шрифты здесь на 2 px меньше
 * итоговых: общий шаблон (`renderEmailLayout`) их увеличивает.
 */

export type ClientProposalEmail = {
  /** Заголовок полосы письма. */
  heading: string;
  bodyHtml: string;
  /** Текстовая часть — для почтовиков без HTML. */
  text: string;
  /** Строка во входящих рядом с темой. */
  preheader: string;
};

const ACCENT = "#5566f6";

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function factHtml(label: string, value: string, last: boolean): string {
  return (
    `<p style="margin:0 0 2px;font-size:13px;line-height:1.4;color:#6a6c7a">${escapeHtml(label)}</p>` +
    `<p style="margin:0${last ? "" : " 0 12px"};font-size:16px;line-height:1.4;font-weight:700;color:#0b1024">${escapeHtml(value)}</p>`
  );
}

export function clientProposalEmail(args: {
  message: string;
  url: string;
  summary: ProposalSummary;
  /** Имя PDF во вложении; null — письмо без вложения. */
  attachment: string | null;
}): ClientProposalEmail {
  const { message, url, summary, attachment } = args;
  const plan = `«${summary.planName}»`;
  const href = escapeHtml(url);
  const facts = [
    factHtml("Тариф", plan, false),
    factHtml("Стоимость", summary.price, false),
    factHtml("Пробный период", summary.trial, summary.validUntil === null),
    summary.validUntil
      ? `<p style="margin:12px 0 0;font-size:13px;line-height:1.4;color:#6a6c7a">${escapeHtml(summary.validUntil)}</p>`
      : "",
  ].join("");
  const bodyHtml = [
    messageHtml(message),
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 22px;background:#f4f5fb;border-radius:14px">` +
      `<tr><td style="padding:16px 18px">${facts}</td></tr></table>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 10px">` +
      `<tr><td align="center" bgcolor="${ACCENT}" style="background:${ACCENT};border-radius:14px">` +
      `<a href="${href}" style="display:block;padding:15px 20px;font-size:16px;line-height:1.3;font-weight:700;color:#ffffff;text-decoration:none;border-radius:14px">Открыть предложение</a>` +
      `</td></tr></table>`,
    `<p style="margin:0 0 18px;font-size:13px;line-height:1.4;color:#6a6c7a;text-align:center">Откроется в браузере, вход не нужен.</p>`,
    attachment
      ? `<p style="margin:0 0 12px;font-size:13px;line-height:1.5;color:#3c4053">PDF-копия — во вложении: ${escapeHtml(attachment)}</p>`
      : "",
    `<p style="margin:0 0 6px;font-size:12px;line-height:1.5;color:#8a8c99">Если кнопка не открывается, скопируйте ссылку: <span style="word-break:break-all;overflow-wrap:anywhere">${href}</span></p>`,
  ].join("");
  const text = [
    stripEmphasis(message).trim(),
    [`Тариф: ${plan}`, `Стоимость: ${summary.price}`, `Пробный период: ${summary.trial}`, summary.validUntil]
      .filter(Boolean)
      .join("\n"),
    [`Открыть предложение: ${url}`, attachment ? `PDF-копия — во вложении: ${attachment}` : null].filter(Boolean).join("\n"),
  ].join("\n\n");
  return {
    heading: "Коммерческое предложение",
    bodyHtml,
    text,
    preheader: `Тариф ${plan} · ${summary.price}`,
  };
}
