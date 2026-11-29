import { escapeHtml } from "@/lib/html-escape";
import { C, FONT, button, e, footer, logo, renderDocument, spacer } from "@/lib/mailing/promo-designs/shared";
import { ORG_SPHERES } from "@/lib/org-profile";
import { PROPOSAL_SITE_ORIGIN } from "@/lib/proposal/cta";

import type { MailingTemplate } from "../templates";
import {
  isSafeLinkUrl,
  prepareText,
  substituteVariables,
  toEmailHtml,
  toPlainText,
  toShortText,
  toTelegramHtml,
  type VariableFallbacks,
} from "../text-format";
import { coerceDigestPayload, defaultDigestPayload, digestNumber, validateDigestPayload, type DigestMailPayload } from "./digest-shared";
import { nowrapHyphens, typograph } from "./regular-shared";

/** Текст в HTML: экранирование + слова через дефис без переноса. */
const h = (text: string) => nowrapHyphens(e(text));

/**
 * Тип «Дайджест»: регулярное письмо «что нового в сервисе». Светлый лист
 * на сиреневом фоне: подпись выпуска, крупный заголовок, вступление,
 * новости с номерами 01, 02… (первая — главная, на подложке), кнопка в
 * кабинет, подпись и отписка. Без картинок — письмо целиком читается и с
 * выключенной загрузкой изображений. Референс — продуктовые рассылки
 * SaaS («status update» с нумерованными фичами).
 *
 * Telegram, MAX, колокольчик и push — короткий текст, если он написан,
 * иначе заголовок, вступление и список новостей.
 */

export type { DigestMailPayload } from "./digest-shared";

const TELEGRAM_MAX = 3900;

const CSS = `
a:focus-visible{outline:3px solid ${C.indigo};outline-offset:3px}
@media only screen and (max-width:480px){
.dg-card{padding:28px 20px 8px!important}
.dg-h1{font-size:30px!important;line-height:36px!important}
.dg-num{width:40px!important;font-size:22px!important;line-height:28px!important}
.dg-item{padding:20px 16px!important}
.dg-plain{padding:20px 0!important}
.dg-title{font-size:18px!important;line-height:24px!important}
}
`;

function sphereLabel(sphere: string | null): string | null {
  if (!sphere) return null;
  return ORG_SPHERES.find((s) => s.value === sphere)?.label ?? null;
}

function table(rows: string, attrs = ""): string {
  return `<table role="presentation" ${attrs}cellpadding="0" cellspacing="0" border="0">${rows}</table>`;
}

export const digestTemplate: MailingTemplate<DigestMailPayload> = {
  kind: "digest",
  label: "Дайджест",
  defaultPayload: defaultDigestPayload,
  validate: validateDigestPayload,
  async render(raw, ctx) {
    const payload = coerceDigestPayload(raw);
    const values = { name: ctx.name, company: ctx.companyName, sphere: sphereLabel(ctx.sphere) };
    const fallbacks: VariableFallbacks = payload.fallbacks ?? {};
    const fill = (text: string) => typograph(substituteVariables(text, values, fallbacks).replace(/\s+/g, " ").trim());
    const subject = substituteVariables(payload.subject, values, fallbacks).replace(/\s+/g, " ").trim();
    const headline = fill(payload.headline);
    const edition = fill(payload.edition);
    const signature = fill(payload.signature);
    const intro = prepareText(typograph(payload.intro), values, fallbacks);
    const short = payload.shortBody?.trim() ? prepareText(typograph(payload.shortBody), values, fallbacks) : null;
    const items = payload.items
      .filter((item) => item.title.trim())
      .map((item) => ({
        tag: fill(item.tag),
        title: fill(item.title),
        text: fill(item.text),
        linkText: fill(item.linkText),
        url: item.linkUrl.trim() && item.linkText.trim() && isSafeLinkUrl(item.linkUrl.trim()) ? item.linkUrl.trim() : null,
      }));
    const hasButton = Boolean(payload.buttonText && payload.buttonUrl && isSafeLinkUrl(payload.buttonUrl));
    const buttonText = hasButton ? fill(payload.buttonText) : "";

    // Порядок учёта ссылок — как в письме: вступление, новости, кнопка.
    const introHtml = toEmailHtml(intro, {
      linkHref: ctx.trackUrl,
      paragraphStyle: `margin:0 0 14px;font-family:${FONT};font-size:16px;line-height:26px;color:${C.body}`,
      linkStyle: `color:${C.indigoDeep};text-decoration:underline;font-weight:700`,
    }).replace(/<p style=/g, '<p class="d-body" style=');
    const tracked = items.map((item) => (item.url ? ctx.trackUrl(item.url) : null));
    const trackedButton = hasButton ? ctx.trackUrl(payload.buttonUrl) : null;
    const preheader = payload.preheader.trim() ? fill(payload.preheader) : toShortText(intro, 120);

    const itemRows = items
      .map((item, i) => {
        const featured = i === 0;
        const href = tracked[i];
        const tag = item.tag
          ? `<p class="d-link" style="margin:0 0 6px;font-family:${FONT};font-size:12px;line-height:16px;font-weight:800;letter-spacing:1.4px;text-transform:uppercase;color:${C.indigo}">${e(item.tag)}</p>`
          : "";
        const link = href
          ? `<p style="margin:12px 0 0;font-family:${FONT};font-size:15px;line-height:22px;font-weight:800"><a class="d-link" href="${e(href)}" style="color:${C.indigoDeep};text-decoration:underline">${e(item.linkText)}&nbsp;→</a></p>`
          : "";
        const content = `<td valign="top" class="dg-num" width="56" style="width:56px;padding:0 0 0 0;font-family:${FONT};font-size:28px;line-height:30px;font-weight:800;letter-spacing:-.5px;color:${C.indigo}"><span class="d-link" style="color:${C.indigo}">${digestNumber(i)}</span></td>
<td valign="top" style="padding:0">
${tag}<h2 class="dg-title d-ink" style="margin:0;font-family:${FONT};font-size:${featured ? 22 : 19}px;line-height:${featured ? 28 : 25}px;font-weight:800;letter-spacing:-.3px;color:${C.ink}">${h(item.title)}</h2>
<p class="d-body" style="margin:8px 0 0;font-family:${FONT};font-size:15px;line-height:24px;color:${C.body}">${h(item.text)}</p>
${link}
</td>`;
        if (featured) {
          return `<tr><td style="padding:4px 0 8px">${table(
            `<tr><td class="dg-item d-tint" bgcolor="${C.tintA}" style="padding:24px 24px 24px 20px;background-color:${C.tintA};border-radius:18px">${table(`<tr>${content}</tr>`, 'width="100%" ')}</td></tr>`,
            'width="100%" style="border-collapse:separate" '
          )}</td></tr>`;
        }
        return `<tr><td class="dg-plain d-line" style="padding:24px 0 24px 20px;border-top:1px solid ${C.line}">${table(`<tr>${content}</tr>`, 'width="100%" ')}</td></tr>`;
      })
      .join("\n");

    const header = `<tr><td style="padding:4px 8px 18px">${table(
      `<tr><td valign="middle">${logo({ origin: PROPOSAL_SITE_ORIGIN }, "dark-on-light", 24)}</td></tr>`,
      'width="100%" '
    )}</td></tr>`;
    const card = `<tr><td class="dg-card d-card" bgcolor="#ffffff" style="padding:40px 40px 12px;background-color:#ffffff;border-radius:24px">
${edition ? `<p class="d-link" style="margin:0 0 10px;font-family:${FONT};font-size:12px;line-height:16px;font-weight:800;letter-spacing:1.6px;text-transform:uppercase;color:${C.indigo}">${e(edition)}</p>` : ""}
<h1 class="dg-h1 d-ink" style="margin:0 0 18px;font-family:${FONT};font-size:40px;line-height:46px;font-weight:800;letter-spacing:-1.2px;color:${C.ink}">${h(headline)}</h1>
${introHtml}
<div style="height:10px;line-height:10px;font-size:0">&nbsp;</div>
${table(itemRows, 'width="100%" ')}
${
  trackedButton
    ? `<div style="height:20px;line-height:20px;font-size:0">&nbsp;</div>${button({ href: trackedButton, label: buttonText, bg: C.indigo })}<div style="clear:both;height:4px;line-height:4px;font-size:0">&nbsp;</div>`
    : ""
}
${signature ? `<p class="d-ink" style="margin:24px 0 28px;font-family:${FONT};font-size:15px;line-height:22px;font-weight:700;color:${C.ink}">${e(signature)}</p>` : `<div style="height:28px;line-height:28px;font-size:0">&nbsp;</div>`}
</td></tr>`;
    const foot = `<tr><td class="m-px" style="padding:22px 12px 8px">${footer({ unsubscribeUrl: ctx.unsubscribeUrl }, "light")}</td></tr>`;
    const html = renderDocument({
      view: { subject, preheader },
      bodyBg: C.tintB,
      light: true,
      css: CSS,
      body: [header, card, spacer(4), foot].join("\n"),
    });

    const text = [
      edition ? `${edition}. ${headline}` : headline,
      toPlainText(intro, { linkHref: ctx.trackUrl }),
      ...items.map((item, i) =>
        [`${digestNumber(i)}. ${item.title}`, item.text, tracked[i] ? `${item.linkText}: ${tracked[i]}` : null].filter(Boolean).join("\n")
      ),
      trackedButton ? `${buttonText}: ${trackedButton}` : null,
      signature || null,
      "—",
      "WeSetup — электронные журналы СанПиН и ХАССП.",
      `Отписаться от новостей и предложений: ${ctx.unsubscribeUrl}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const list = items.map((item, i) => `<b>${digestNumber(i)}</b> ${escapeHtml(item.title)}`).join("\n");
    let telegram = short
      ? `<b>${escapeHtml(headline)}</b>\n\n${toTelegramHtml(short, { linkHref: ctx.trackUrl })}`
      : `<b>${escapeHtml(headline)}</b>\n\n${toTelegramHtml(intro, { linkHref: ctx.trackUrl })}\n\n${list}`;
    if (telegram.length > TELEGRAM_MAX) {
      // Без вступления: заголовок и до пяти заголовков новостей всегда короче лимита.
      telegram = `<b>${escapeHtml(headline)}</b>\n\n${list}`;
    }
    if (trackedButton) telegram += `\n\n<a href="${escapeHtml(trackedButton)}">${escapeHtml(buttonText)}</a>`;

    const plainShort = short ? toShortText(short, 500) : [toShortText(intro, 300), ...items.map((item, i) => `${digestNumber(i)} ${item.title}`)].filter(Boolean).join("\n");
    const inAppUrl = hasButton ? payload.buttonUrl : null;
    return {
      email: { subject, preheader, html, text },
      inApp: { title: headline, body: plainShort.slice(0, 500), url: inAppUrl },
      push: {
        title: headline.length > 80 ? `${headline.slice(0, 79)}…` : headline,
        body: (short ? toShortText(short, 180) : items.map((item) => item.title).join(" · ")).slice(0, 180),
        url: inAppUrl && inAppUrl.startsWith("/") ? inAppUrl : null,
      },
      telegram: { text: telegram, url: trackedButton },
    };
  },
};
