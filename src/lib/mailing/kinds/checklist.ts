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
import {
  checklistCount,
  checksLabel,
  coerceChecklistPayload,
  defaultChecklistPayload,
  validateChecklistPayload,
  type ChecklistMailPayload,
} from "./checklist-shared";
import { nowrapHyphens, typograph } from "./regular-shared";

/** Текст в HTML: экранирование + слова через дефис без переноса. */
const h = (text: string) => nowrapHyphens(e(text));

/**
 * Тип «Чек-лист»: регулярное письмо «что проверить на неделе / в сезон».
 * Тёмная шапка с плашкой и крупным заголовком, под ней белый лист:
 * вступление, разделы с пустыми квадратами-галочками под пунктирной
 * линией, совет и кнопка в кабинет. Лист печатается как есть — его вешают
 * на кухне. Референс — печатные чек-листы и плакаты по безопасности
 * питания: разделы «каждый день / раз в неделю», квадраты для отметок.
 *
 * Тёмная шапка продублирована однотонным linear-gradient: тёмная тема
 * Gmail перекрашивает `background-color`, но не картинку-градиент.
 */

export type { ChecklistMailPayload } from "./checklist-shared";

const TELEGRAM_MAX = 3900;
const LAVENDER = "#a3aef8";

const CSS = `
a:focus-visible{outline:3px solid ${C.indigo};outline-offset:3px}
@media only screen and (max-width:480px){
.cl-hero{padding:28px 20px 30px!important}
.cl-h1{font-size:28px!important;line-height:34px!important}
.cl-sheet{padding:28px 20px 8px!important}
.cl-item{font-size:15px!important;line-height:22px!important}
}
`;

function sphereLabel(sphere: string | null): string | null {
  if (!sphere) return null;
  return ORG_SPHERES.find((s) => s.value === sphere)?.label ?? null;
}

function table(rows: string, attrs = ""): string {
  return `<table role="presentation" ${attrs}cellpadding="0" cellspacing="0" border="0">${rows}</table>`;
}

/** Пустой квадрат для отметки ручкой — таблицей, чтобы держался и в Outlook. */
function box(): string {
  return table(
    `<tr><td class="d-card" width="14" height="14" bgcolor="#ffffff" style="width:14px;height:14px;border:2px solid ${C.indigo};border-radius:4px;background-color:#ffffff;font-size:1px;line-height:1px">&nbsp;</td></tr>`,
    'style="border-collapse:separate" '
  );
}

export const checklistTemplate: MailingTemplate<ChecklistMailPayload> = {
  kind: "checklist",
  label: "Чек-лист",
  defaultPayload: defaultChecklistPayload,
  validate: validateChecklistPayload,
  async render(raw, ctx) {
    const payload = coerceChecklistPayload(raw);
    const values = { name: ctx.name, company: ctx.companyName, sphere: sphereLabel(ctx.sphere) };
    const fallbacks: VariableFallbacks = payload.fallbacks ?? {};
    const fill = (text: string) => typograph(substituteVariables(text, values, fallbacks).replace(/\s+/g, " ").trim());
    const subject = substituteVariables(payload.subject, values, fallbacks).replace(/\s+/g, " ").trim();
    const headline = fill(payload.headline);
    const kicker = fill(payload.kicker);
    const tip = fill(payload.tip);
    const intro = prepareText(typograph(payload.intro), values, fallbacks);
    const short = payload.shortBody?.trim() ? prepareText(typograph(payload.shortBody), values, fallbacks) : null;
    const sections = payload.sections
      .map((s) => ({ title: fill(s.title), items: s.items.map(fill).filter(Boolean) }))
      .filter((s) => s.title && s.items.length);
    const count = checklistCount({ sections });
    const hasButton = Boolean(payload.buttonText && payload.buttonUrl && isSafeLinkUrl(payload.buttonUrl));
    const buttonText = hasButton ? fill(payload.buttonText) : "";

    const introHtml = toEmailHtml(intro, {
      linkHref: ctx.trackUrl,
      paragraphStyle: `margin:0 0 14px;font-family:${FONT};font-size:16px;line-height:26px;color:${C.body}`,
      linkStyle: `color:${C.indigoDeep};text-decoration:underline;font-weight:700`,
    }).replace(/<p style=/g, '<p class="d-body" style=');
    const trackedButton = hasButton ? ctx.trackUrl(payload.buttonUrl) : null;
    const preheader = payload.preheader.trim() ? fill(payload.preheader) : toShortText(intro, 120);

    const hero = `<tr><td class="cl-hero" bgcolor="${C.dark}" style="padding:32px 40px 36px;background-color:${C.dark};background-image:linear-gradient(${C.dark},${C.dark});border-radius:24px 24px 0 0">
${logo({ origin: PROPOSAL_SITE_ORIGIN }, "white-on-dark", 22)}
<div style="height:30px;line-height:30px;font-size:0">&nbsp;</div>
<p style="margin:0 0 12px;font-family:${FONT};font-size:12px;line-height:16px;font-weight:800;letter-spacing:1.6px;text-transform:uppercase;color:${C.mint}">${e(kicker || "Чек-лист")}<span style="color:${LAVENDER}">&nbsp;·&nbsp;${e(checksLabel(count))}</span></p>
<h1 class="cl-h1" style="margin:0;font-family:${FONT};font-size:34px;line-height:40px;font-weight:800;letter-spacing:-.8px;color:#ffffff">${h(headline)}</h1>
</td></tr>`;

    const sectionRows = sections
      .map((s, si) => {
        const items = s.items
          .map(
            (item) =>
              `<tr><td valign="top" width="30" style="width:30px;padding:9px 0 0">${box()}</td><td valign="top" class="cl-item d-ink" style="padding:6px 0 6px;font-family:${FONT};font-size:16px;line-height:24px;color:${C.ink}">${h(item)}</td></tr>`
          )
          .join("\n");
        return `<tr><td class="d-line" style="padding:${si === 0 ? 22 : 20}px 0 14px;border-top:2px dotted ${C.line2}">
<p class="d-ink" style="margin:0 0 8px;font-family:${FONT};font-size:13px;line-height:18px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:${C.ink}">${e(s.title)}</p>
${table(items, 'width="100%" ')}
</td></tr>`;
      })
      .join("\n");

    const tipHtml = tip
      ? `<div style="height:10px;line-height:10px;font-size:0">&nbsp;</div>${table(
          `<tr><td class="d-tint" bgcolor="${C.tintB}" style="padding:18px 20px;background-color:${C.tintB};border-radius:16px;font-family:${FONT};font-size:15px;line-height:23px;color:${C.body}"><strong class="d-ink" style="color:${C.indigoDeep}">Совет.</strong> <span class="d-body">${h(tip)}</span></td></tr>`,
          'width="100%" style="border-collapse:separate" '
        )}`
      : "";

    const sheet = `<tr><td class="cl-sheet d-card" bgcolor="#ffffff" style="padding:32px 40px 12px;background-color:#ffffff;border-radius:0 0 24px 24px">
${introHtml}
<div style="height:4px;line-height:4px;font-size:0">&nbsp;</div>
${table(sectionRows, 'width="100%" ')}
${tipHtml}
${
  trackedButton
    ? `<div style="height:24px;line-height:24px;font-size:0">&nbsp;</div>${button({ href: trackedButton, label: buttonText, bg: C.indigo })}<div style="clear:both;height:4px;line-height:4px;font-size:0">&nbsp;</div>`
    : ""
}
<div style="height:30px;line-height:30px;font-size:0">&nbsp;</div>
</td></tr>`;
    const foot = `<tr><td class="m-px" style="padding:22px 12px 8px">${footer({ unsubscribeUrl: ctx.unsubscribeUrl }, "light")}</td></tr>`;
    const html = renderDocument({
      view: { subject, preheader },
      bodyBg: C.page,
      light: true,
      css: CSS,
      body: [hero, sheet, spacer(4), foot].join("\n"),
    });

    const text = [
      `${kicker ? `${kicker}. ` : ""}${headline}`,
      toPlainText(intro, { linkHref: ctx.trackUrl }),
      ...sections.map((s) => [s.title.toLocaleUpperCase("ru-RU"), ...s.items.map((item) => `[ ] ${item}`)].join("\n")),
      tip ? `Совет. ${tip}` : null,
      trackedButton ? `${buttonText}: ${trackedButton}` : null,
      "—",
      "WeSetup — электронные журналы СанПиН и ХАССП.",
      `Отписаться от новостей и предложений: ${ctx.unsubscribeUrl}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const list = sections
      .map((s) => `<b>${escapeHtml(s.title)}</b>\n${s.items.map((item) => `□ ${escapeHtml(item)}`).join("\n")}`)
      .join("\n\n");
    let telegram = short
      ? `<b>${escapeHtml(headline)}</b>\n\n${toTelegramHtml(short, { linkHref: ctx.trackUrl })}`
      : `<b>${escapeHtml(headline)}</b>\n\n${list}`;
    if (telegram.length > TELEGRAM_MAX) {
      // Не влезает (32 пункта по 160 знаков) — только названия разделов.
      telegram = `<b>${escapeHtml(headline)}</b>\n\n${sections.map((s) => `${escapeHtml(s.title)}: ${checksLabel(s.items.length)}`).join("\n")}`;
    }
    if (trackedButton) telegram += `\n\n<a href="${escapeHtml(trackedButton)}">${escapeHtml(buttonText)}</a>`;

    const plainList = sections.map((s) => `${s.title}: ${s.items.join("; ")}`).join("\n");
    const inAppUrl = hasButton ? payload.buttonUrl : null;
    return {
      email: { subject, preheader, html, text },
      inApp: { title: headline, body: (short ? toShortText(short, 500) : plainList).slice(0, 500), url: inAppUrl },
      push: {
        title: headline.length > 80 ? `${headline.slice(0, 79)}…` : headline,
        body: (short ? toShortText(short, 180) : `${checksLabel(count)}: ${sections.map((s) => s.title.toLocaleLowerCase("ru-RU")).join(", ")}`).slice(0, 180),
        url: inAppUrl && inAppUrl.startsWith("/") ? inAppUrl : null,
      },
      telegram: { text: telegram, url: trackedButton },
    };
  },
};
