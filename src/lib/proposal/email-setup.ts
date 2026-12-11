import { phoneParts } from "@/lib/brand-docs/phone";
import { escapeHtml } from "@/lib/html-escape";

import { PROPOSAL_SITE_ORIGIN } from "./cta";
import { parseEmphasis, stripEmphasis } from "./rich-text";
import type { ProposalEmailSheet } from "./sheets-email";

/**
 * Письмо КП «Email» (2026-12-11, по схеме письма NATMALL): само письмо и есть
 * предложение. Шапка — знак и дата; синий блок — фото, заголовок, лид, кнопка;
 * «Что вы теряете…» пунктами 01–04; цена крупно с зачёркнутой ценой прайса и
 * кнопкой; бонус; «Сколько стоит…» плашками; карточка контакта с фото.
 *
 * Под почтовые программы: таблицы шириной 600 px, стили инлайн, в `<style>` —
 * только сжатие на телефоне; кнопки — ячейка с заливкой; картинки — абсолютные
 * адреса боевого сайта (`assetOrigin`, для локального показа — путь к файлам).
 */

export type SetupEmailLinks = {
  /** Веб-версия КП (`/kp/c/<токен>`): кнопки письма. */
  web: string;
  /** Откуда грузить картинки: боевой сайт. */
  assetOrigin?: string;
  /** Текст окна «КП для …» — вместо вступления листа. */
  message?: string | null;
  /** PDF-копия во вложении — строкой под контактами. */
  attachment?: string | null;
  /** Факсимиле руководителя (PNG по ссылке КП: `/kp/c/<токен>/facsimile`) — под карточкой контакта. */
  facsimile?: string | null;
};

export type RenderedSetupEmail = { html: string; text: string; preheader: string };

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
const C = {
  page: "#f4f5fb",
  ink: "#0b1024",
  body: "#3c4053",
  muted: "#6f7282",
  faint: "#9b9fb3",
  accent: "#5566f6",
  accentDeep: "#3848c7",
  tint: "#f5f6ff",
  tint2: "#eef1ff",
  line: "#e4e6f1",
  red: "#c24141",
  warn: "#b4462a",
  greenBg: "#e3f7ea",
  greenFg: "#116b2a",
};

const e = escapeHtml;

/** «**жирное**» → `<strong>`. */
function rich(text: string): string {
  return parseEmphasis(text)
    .map((part) => (part.strong ? `<strong style="color:${C.ink};font-weight:700">${e(part.text)}</strong>` : e(part.text)))
    .join("");
}

function button(href: string, label: string, kind: "white" | "accent"): string {
  const bg = kind === "white" ? "#ffffff" : C.accent;
  const fg = kind === "white" ? C.accent : "#ffffff";
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="border-collapse:separate;margin:0 auto">
<tr><td align="center" bgcolor="${bg}" style="border-radius:999px;background:${bg}">
<a href="${e(href)}" target="_blank" style="display:inline-block;padding:16px 40px;font-family:${FONT};font-size:17px;line-height:20px;font-weight:600;color:${fg};text-decoration:none;border-radius:999px;background:${bg}">${e(label)}</a>
</td></tr></table>`;
}

function section(inner: string, bg = "#ffffff", pad = "40px 40px"): string {
  return `<tr><td class="kp-pad" bgcolor="${bg}" style="padding:${pad};background:${bg}">${inner}</td></tr>`;
}

function divider(): string {
  return `<tr><td style="padding:0 40px;background:#ffffff"><div style="height:1px;line-height:1px;font-size:0;background:${C.line}">&nbsp;</div></td></tr>`;
}

function h2(text: string, align = "left"): string {
  return `<h2 class="kp-h2" style="margin:0 0 24px;font-family:${FONT};font-size:30px;line-height:36px;font-weight:700;letter-spacing:-0.5px;color:${C.ink};text-align:${align}">${e(text)}</h2>`;
}

/**
 * Текст окна «КП для …» во вступлении: своё обращение и подпись у письма уже есть
 * (обращение листа и карточка контакта) — «Здравствуйте!» в начале и «С уважением, …»
 * в конце не повторяем.
 */
export function messageBody(message: string | null | undefined): string {
  const paragraphs = (message ?? "")
    .split(/\n{2,}/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (paragraphs.length && /^(здравствуйте|добрый день|добрый вечер|доброе утро)[\s!.,]*$/i.test(paragraphs[0])) paragraphs.shift();
  if (paragraphs.length && /^с уважением/i.test(paragraphs[paragraphs.length - 1])) paragraphs.pop();
  return paragraphs.join("\n\n");
}

export function renderSetupEmailHtml(sheet: ProposalEmailSheet, links: SetupEmailLinks): RenderedSetupEmail {
  const origin = (links.assetOrigin ?? PROPOSAL_SITE_ORIGIN).replace(/\/$/, "");
  const asset = (path: string) => `${origin}${path}`;
  const intro = messageBody(links.message) || sheet.intro;
  const s = sheet;

  const header = `<tr><td class="kp-pad" style="padding:28px 40px 24px;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="top"><img src="${e(asset("/brand/wordmark-dark.png"))}" width="120" alt="СЕТАП" style="display:block;border:0;width:120px;height:auto">
<p style="margin:8px 0 0;font-family:${FONT};font-size:14px;line-height:20px;color:${C.muted}">Ваш электронный ХАССП</p></td>
<td valign="top" align="right" style="font-family:${FONT};font-size:14px;line-height:20px;color:${C.muted}">${e(s.date)}<br><span style="color:${C.accentDeep};font-weight:600">${e(s.kicker)}</span></td>
</tr></table></td></tr>`;

  const greeting = section(
    `<p style="margin:0 0 10px;font-family:${FONT};font-size:19px;line-height:26px;font-weight:700;color:${C.ink}">${e(s.greeting)}</p>
${intro
  .split(/\n{2,}/)
  .map((paragraph) => `<p style="margin:0 0 10px;font-family:${FONT};font-size:16px;line-height:25px;color:${C.body}">${rich(paragraph).replace(/\n/g, "<br>")}</p>`)
  .join("")}`,
    "#ffffff",
    "0 40px 28px",
  );

  const hero = `<tr><td bgcolor="${C.accent}" style="padding:24px 24px 40px;background:${C.accent}">
<img src="${e(asset("/brand/kp-email-hero.jpg"))}" width="552" alt="" style="display:block;border:0;width:100%;max-width:552px;height:auto;border-radius:18px">
<h1 class="kp-h1" style="margin:32px 12px 14px;font-family:${FONT};font-size:34px;line-height:40px;font-weight:700;letter-spacing:-0.6px;color:#ffffff;text-align:center">${e(s.hero.title)}</h1>
<p style="margin:0 12px 28px;font-family:${FONT};font-size:17px;line-height:27px;color:#eef1ff;text-align:center">${e(s.hero.lead)}</p>
${button(links.web, s.hero.cta, "white")}
</td></tr>`;

  const trust = section(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.tint};border:1px solid #dfe3ff;border-radius:16px"><tr>
<td width="64" style="padding:12px 0 12px 16px"><img src="${e(asset("/brand/kp-haccp-seal.png"))}" width="52" alt="ХАССП" style="display:block;border:0;width:52px;height:auto"></td>
<td style="padding:12px 18px 12px 14px;font-family:${FONT};font-size:15px;line-height:21px;font-weight:600;color:${C.ink}">${e(s.trust)}</td>
</tr></table>`,
    "#ffffff",
    "32px 40px 0",
  );

  const question = section(
    `${h2(s.question.title)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${s.question.items
  .map(
    (item, index) => `<tr>
<td width="76" valign="top" style="padding:0 0 22px;font-family:${FONT};font-size:44px;line-height:44px;font-weight:600;color:${C.accent}">${String(index + 1).padStart(2, "0")}</td>
<td valign="top" style="padding:2px 0 22px">
<p style="margin:0;font-family:${FONT};font-size:19px;line-height:25px;font-weight:700;color:${C.ink}">${e(item.title)}</p>
<p style="margin:3px 0 0;font-family:${FONT};font-size:15px;line-height:22px;color:${C.muted}">${e(item.text)}</p>
</td></tr>`,
  )
  .join("")}
</table>`,
  );

  const o = s.offer;
  const offer = section(
    `<p style="margin:0 0 14px;font-family:${FONT};font-size:16px;line-height:22px;font-weight:700;color:${C.warn};text-align:center">${e(o.kicker)}</p>
<p style="margin:0 0 6px;font-family:${FONT};font-size:24px;line-height:30px;color:${C.muted};text-align:center">${e(o.title)}</p>
${
  o.old
    ? `<p style="margin:0;font-family:${FONT};font-size:20px;line-height:26px;color:${C.faint};text-align:center"><s style="text-decoration-color:${C.red}">${e(o.old)}</s>${
        o.percent ? `&nbsp;&nbsp;<span style="display:inline-block;padding:1px 8px;border-radius:999px;background:${C.greenBg};color:${C.greenFg};font-size:15px;font-weight:700">${e(o.percent)}</span>` : ""
      }</p>`
    : ""
}
<p class="kp-price" style="margin:4px 0 0;font-family:${FONT};font-size:56px;line-height:64px;font-weight:800;letter-spacing:-1.5px;color:${C.ink};text-align:center">${e(o.price)}</p>
<p style="margin:0 0 18px;font-family:${FONT};font-size:16px;line-height:22px;color:${C.muted};text-align:center">${e(o.unit)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto 18px">
${o.tiers.map((tier) => `<tr><td style="padding:2px 0;font-family:${FONT};font-size:15px;line-height:21px;color:${C.body};text-align:center">${e(tier)}</td></tr>`).join("")}
</table>
<p style="margin:0 0 26px;font-family:${FONT};font-size:16px;line-height:23px;font-weight:600;color:${C.ink};text-align:center">${e(o.note)}</p>
${button(links.web, o.cta, "accent")}
${o.footnote ? `<p style="margin:18px 0 0;font-family:${FONT};font-size:12px;line-height:17px;color:${C.faint};text-align:center">${e(o.footnote)}</p>` : ""}`,
    C.tint2,
    "40px 40px 40px",
  );

  // «Заморозка» выключена в окне «КП для …» — без бонуса (2026-12-11).
  const bonus = !s.bonus
    ? ""
    : section(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="120" valign="middle" style="padding:0 22px 0 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" valign="middle" height="132" bgcolor="${C.tint2}" style="height:132px;border-radius:16px;background:${C.tint2};font-family:Arial,sans-serif;font-size:56px;line-height:56px;color:${C.accent}">&#10052;</td></tr></table></td>
<td valign="middle">
<p style="margin:0 0 6px;font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;color:${C.accent}">${e(s.bonus.kicker)}</p>
<p style="margin:0 0 8px;font-family:${FONT};font-size:22px;line-height:28px;font-weight:700;color:${C.ink}">${e(s.bonus.title)}</p>
<p style="margin:0;font-family:${FONT};font-size:15px;line-height:22px;color:${C.muted}">${e(s.bonus.text)}</p>
</td></tr></table>`,
  );

  const losses = section(
    `${h2(s.losses.title)}
${s.losses.items
  .map(
    (item) =>
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 10px"><tr><td bgcolor="${C.page}" style="padding:12px 20px;border-radius:999px;background:${C.page};font-family:${FONT};font-size:16px;line-height:22px;color:${C.ink}">${e(item)}</td></tr></table>`,
  )
  .join("")}`,
  );

  const signer = s.signer;
  const phones = phoneParts(signer.phone)
    .map((phone) => `<a href="tel:${e(phone.tel)}" style="color:${C.ink};text-decoration:none">${e(phone.display)}</a>`)
    .join("<br>");
  const contact = section(
    `<h2 class="kp-h2" style="margin:0;font-family:${FONT};font-size:30px;line-height:36px;font-weight:700;letter-spacing:-0.5px;color:${C.ink}">${e(s.contact.title)}</h2>
<p style="margin:8px 0 22px;font-family:${FONT};font-size:16px;line-height:23px;color:${C.muted}">${e(s.contact.lead)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page};border-radius:18px"><tr>
<td width="96" valign="top" style="padding:22px 0 22px 22px"><img src="${e(asset("/brand/kp-signer-photo.jpg"))}" width="76" height="76" alt="" style="display:block;border:0;width:76px;height:76px;border-radius:38px"></td>
<td valign="top" style="padding:22px 22px 22px 18px">
<p style="margin:0;font-family:${FONT};font-size:19px;line-height:25px;font-weight:700;color:${C.ink}">${e(signer.name)}</p>
<p style="margin:3px 0 12px;font-family:${FONT};font-size:14px;line-height:20px;color:${C.muted}">${e(signer.position)}</p>
<p style="margin:0 0 4px;font-family:${FONT};font-size:16px;line-height:23px;color:${C.ink}">${phones}</p>
<p style="margin:0;font-family:${FONT};font-size:16px;line-height:23px"><a href="mailto:${e(signer.email)}" style="color:${C.accent};text-decoration:none">${e(signer.email)}</a></p>
</td></tr></table>
${
  links.facsimile && signer.signature
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 0"><tr><td style="padding:0 0 0 4px">
<p style="margin:0 0 2px;font-family:${FONT};font-size:15px;line-height:21px;color:${C.body}">${e(signer.regards)}</p>
<img src="${e(links.facsimile)}" height="64" alt="Подпись" style="display:block;border:0;height:64px;width:auto;margin:0 0 -10px 6px">
<p style="margin:0;padding-top:4px;border-top:1px solid ${C.faint};width:200px;font-family:${FONT};font-size:13px;line-height:18px;color:${C.muted};text-align:center">/${e(signer.signature)}/</p>
</td></tr></table>`
    : ""
}
${links.attachment ? `<p style="margin:16px 0 0;font-family:${FONT};font-size:13px;line-height:19px;color:${C.muted}">PDF-копия — во вложении: ${e(links.attachment)}</p>` : ""}`,
  );

  const footer = `<tr><td class="kp-pad" style="padding:24px 40px 32px;background:${C.page};font-family:${FONT};font-size:12px;line-height:18px;color:${C.faint};text-align:center">
Предложение не является публичной офертой. Если кнопки не открываются, скопируйте ссылку:<br><span style="word-break:break-all">${e(links.web)}</span>
</td></tr>`;

  const preheader = `${s.offer.title}: ${s.offer.price} ${s.offer.unit}`;
  const filler = "&#8199;&#65279;&#847;".repeat(40);
  const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting">
<title>${e(s.hero.title)}</title>
<style>
@media (max-width:620px){.kp-wrap{width:100%!important}.kp-pad{padding-left:20px!important;padding-right:20px!important}.kp-h1{font-size:28px!important;line-height:34px!important}.kp-h2{font-size:26px!important;line-height:32px!important}.kp-price{font-size:46px!important;line-height:54px!important}}
</style></head>
<body style="margin:0;padding:0;background:${C.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${e(preheader)}${filler}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page}"><tr><td align="center" style="padding:24px 0">
<table role="presentation" class="kp-wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:#ffffff;border-radius:24px;overflow:hidden">
${header}
${greeting}
${hero}
${trust}
${question}
${offer}
${bonus}
${divider()}
${losses}
${divider()}
${contact}
${footer}
</table></td></tr></table></body></html>`;

  const text = [
    s.greeting,
    stripEmphasis(intro),
    `${s.hero.title}. ${s.hero.lead}`,
    `${s.question.title}\n${s.question.items.map((item, index) => `${String(index + 1).padStart(2, "0")}. ${item.title} — ${item.text}`).join("\n")}`,
    `${o.title}: ${o.price} ${o.unit}${o.old ? ` (по прайсу ${o.old})` : ""}\n${o.tiers.join("\n")}\n${o.note}`,
    ...(s.bonus ? [`${s.bonus.title}. ${s.bonus.text}`] : []),
    `Открыть предложение: ${links.web}`,
    `${signer.regards}\n${signer.name}\n${signer.position}\n${signer.phone}\n${signer.email}`,
  ].join("\n\n");
  return { html, text, preheader };
}
