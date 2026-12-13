import { AsyncLocalStorage } from "node:async_hooks";
import nodemailer from "nodemailer";
import { closingDocumentFilename } from "@/lib/closing-documents/types";
import { escapeHtml } from "@/lib/html-escape";
import { PREHEADER_FILLER, emailHtmlToText, emailPreheaderFromBody } from "@/lib/email-text";
import { COMPANY_BRAND, COMPANY_EMAIL, COMPANY_MAX_URL, COMPANY_PHONES, COMPANY_PHONES_LINE, COMPANY_SITE, COMPANY_TAGLINE, COMPANY_TELEGRAM } from "@/lib/company-contacts";
import { TRIAL_DAYS } from "@/lib/tariff-plans";
import { translatorFor } from "@/i18n/translator";
import type { Locale } from "@/i18n/locales";
import type { LoginMethod } from "@/lib/login-device";

/**
 * Локальный relay на той же машине. Прод отправляет через exim на
 * 127.0.0.1, а он отдаёт самоподписанный сертификат — проверять его
 * бессмысленно (трафик не покидает хост), но и слать в обход TLS не
 * нужно. Поэтому для петлевых адресов проверку цепочки отключаем,
 * для внешних SMTP — оставляем строгой.
 */
const LOCAL_SMTP_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

function isLocalSmtpHost(): boolean {
  return LOCAL_SMTP_HOSTS.has((process.env.SMTP_HOST ?? "localhost").trim());
}

const FROM = process.env.SMTP_FROM || "СЕТАП <noreply@wesetup.ru>";

/**
 * Домен из SMTP_FROM — «СЕТАП <noreply@wesetup.ru>» → «wesetup.ru».
 * Нужен как дефолт для EHLO: exim на проде представляется именем
 * машины (`yesbeat.ru`), которое не совпадает с доменом отправителя, и
 * часть спам-фильтров это штрафует.
 */
function fromDomain(): string | null {
  const match = FROM.match(/@([^\s>]+)/);
  return match ? match[1].trim().toLowerCase() : null;
}

/**
 * Имя, которым мы представляемся серверу в EHLO. Явно настраивается через
 * `SMTP_HELO_NAME` — если у relay сменится хостнейм или понадобится
 * подогнать имя под PTR-запись, это правка одной переменной окружения.
 */
function heloName(): string | undefined {
  const explicit = process.env.SMTP_HELO_NAME?.trim();
  if (explicit) return explicit;
  return fromDomain() ?? undefined;
}

function createSmtpTransport() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || "localhost",
    port: Number(process.env.SMTP_PORT) || 25,
    secure: false,
    ...(heloName() ? { name: heloName() } : {}),
    tls: {
      rejectUnauthorized: !isLocalSmtpHost(),
    },
    connectionTimeout: 5000,
    socketTimeout: 5000,
  });
}

/**
 * Транспорт письма. Сейчас поддерживается только локальный SMTP (exim на
 * 127.0.0.1) — это дефолт и рабочий вариант: SPF/DKIM для wesetup.ru
 * настроены. Ветка по `EMAIL_TRANSPORT` заложена заранее, чтобы переезд
 * на внешнего провайдера (если письма начнут падать в спам) был правкой
 * одного этого модуля, а не всех вызывающих мест: добавляется ещё один
 * `case` с реализацией `deliver`, всё остальное не меняется.
 */
/**
 * Почтовое вложение. `path` — файл на локальном диске (nodemailer сам
 * читает поток). Суммарный размер контролирует вызывающий: многие SMTP
 * режут письма больше ~25 МБ, поэтому крупные файлы уходят ссылкой.
 */
export type EmailAttachment = {
  filename: string;
  /** Файл на диске или по URL. */
  path?: string;
  /** Содержимое — для PDF, собранных в памяти (закрывающие документы). */
  content?: Buffer | string;
  contentType?: string;
};

type EmailTransport = {
  name: string;
  deliver(message: {
    to: string;
    subject: string;
    html: string;
    attachments?: EmailAttachment[];
    /** Куда уйдёт ответ получателя (например, рекомендующему коллеге). */
    replyTo?: string;
    /** Простой текст рядом с HTML (почтовые клиенты без HTML, антиспам). */
    text?: string;
    /** Свой Message-ID (`<id@wesetup.ru>`), иначе его придумает SMTP-клиент. */
    messageId?: string;
  }): Promise<{ messageId?: string } | void>;
};

let cachedTransport: EmailTransport | null = null;

function getTransport(): EmailTransport {
  if (cachedTransport) return cachedTransport;

  const kind = (process.env.EMAIL_TRANSPORT ?? "smtp").trim().toLowerCase();
  if (kind !== "smtp" && kind !== "") {
    console.error(
      `[email] неизвестный EMAIL_TRANSPORT="${kind}", используем smtp`
    );
  }

  const smtp = createSmtpTransport();
  cachedTransport = {
    name: "smtp",
    async deliver({ to, subject, html, attachments, replyTo, text, messageId }) {
      const info = await smtp.sendMail({
        from: FROM,
        to,
        subject,
        html,
        ...(text ? { text } : {}),
        ...(replyTo ? { replyTo } : {}),
        ...(messageId ? { messageId } : {}),
        ...(attachments && attachments.length > 0 ? { attachments } : {}),
      });
      return { messageId: info?.messageId };
    },
  };
  return cachedTransport;
}

const APP_URL = process.env.NEXTAUTH_URL || "https://wesetup.ru";

/**
 * Откуда почтовый клиент получателя тянет картинки письма. Всегда
 * боевой домен: в dev NEXTAUTH_URL смотрит на localhost, и логотип
 * в отправленном письме просто не загрузился бы.
 */
const EMAIL_ASSET_ORIGIN = "https://wesetup.ru";

/**
 * Партнёрский бренд в письме клиенту: отправитель остаётся
 * `СЕТАП <noreply@wesetup.ru>`, в теле — логотип партнёра и строка
 * «при сопровождении <бренд>» (ТЗ по white-label, п. 4.2).
 */
export type EmailBrand = {
  brandName: string;
  /** Абсолютный URL светлого логотипа партнёра или null. */
  logoUrl: string | null;
};

/**
 * Бренд активного партнёра организации для письма. Лениво импортируем
 * модуль партнёрки, чтобы письма не тянули Prisma там, где он не нужен.
 * Любая ошибка → письмо уходит в стандартном оформлении.
 */
export async function emailBrandForOrganization(
  organizationId: string | null | undefined,
): Promise<EmailBrand | null> {
  if (!organizationId) return null;
  try {
    const { getVisibleOrgBranding, logoUrlFor } = await import("@/lib/partners/branding");
    const branding = await getVisibleOrgBranding(organizationId);
    if (!branding) return null;
    return {
      brandName: branding.brandName,
      logoUrl: branding.hasLogoLight ? `${EMAIL_ASSET_ORIGIN}${logoUrlFor(branding, "light")}` : null,
    };
  } catch {
    return null;
  }
}

export async function emailBrandForPartnerSlug(
  slug: string | null | undefined,
): Promise<EmailBrand | null> {
  if (!slug) return null;
  try {
    const { getPartnerBrandBySlug, logoUrlFor } = await import("@/lib/partners/branding");
    const brand = await getPartnerBrandBySlug(slug);
    if (!brand) return null;
    return {
      brandName: brand.brandName,
      logoUrl: brand.hasLogoLight ? `${EMAIL_ASSET_ORIGIN}${logoUrlFor(brand, "light")}` : null,
    };
  } catch {
    return null;
  }
}

function brandBlock(brand: EmailBrand | null | undefined, tagline?: string): string {
  if (!brand) return "";
  const logo = brand.logoUrl
    ? `<img src="${brand.logoUrl}" height="32" alt="${escapeHtml(brand.brandName)}" style="display:block;border:0;height:32px;max-width:160px;width:auto;margin:0 0 6px">`
    : "";
  return `
  <tr><td class="ws-pad" style="padding:16px 28px;background:#f5f6ff">
    ${logo}
    <p style="margin:0;font-size:14px;color:#3c4053">${escapeHtml(tagline ?? "при сопровождении")} <strong style="color:#0b1024">${escapeHtml(brand.brandName)}</strong></p>
  </td></tr>`;
}

/**
 * Дополнения шаблона для рекламных писем (`src/lib/mailing`): прехедер —
 * строка, которую почта показывает рядом с темой, и подвал с отпиской.
 */
export type EmailLayoutExtras = {
  preheader?: string | null;
  /** HTML под копирайтом (уже экранированный вызывающим). */
  footerHtml?: string | null;
  brandTagline?: string;
  /** Подпись под знаком в шапке и подвале; по умолчанию «Ваш электронный ХАССП». */
  tagline?: string;
  /** Текст после «© 2026» (уже экранированный); по умолчанию «СЕТАП». */
  copyright?: string;
  locale?: Locale;
};

/**
 * Крупнее текст во всех письмах (правки владельца 21.11.2026): кегли тела
 * письма 11–16 px становятся на 2 px больше, кнопки — выше и круглее.
 * Заголовки (17 px и больше) не трогаем. Тело приходит из десятков шаблонов —
 * поэтому одним местом, в общем шаблоне.
 */
export function enlargeEmailHtml(html: string): string {
  return html
    .replace(/font-size:\s*(\d+(?:\.\d+)?)px/g, (whole, size: string) => {
      const value = Number(size);
      return value >= 11 && value <= 16 ? `font-size:${Math.min(18, value + 2)}px` : whole;
    })
    .replace(/style="(display:inline-block;background:[^"]*)"/g, (_whole, style: string) =>
      `style="${style.replace(/padding:\s*\d+px\s+\d+px/, "padding:15px 28px").replace(/border-radius:\s*\d+px/, "border-radius:14px")}"`,
    );
}

/**
 * Плашки в теле писем — одного вида (владелец, 2026-12-13: «пройтись по
 * шаблонам»): нейтральные серые, сиреневые и обведённые плашки из десятков
 * шаблонов становятся одной мягкой заливкой без рамки, радиус 14 px — как
 * поверхности в кабинете. Цветные плашки статусов (ошибка, предупреждение) и
 * кнопки не трогаем.
 */
export const EMAIL_BOX_FILL = "#f4f5fb";
const NEUTRAL_BOX = /style="background:\s*#(?:f4f4f5|f5f6ff|eef1ff|fafbff)\b([^"]*)"/gi;

export function unifyEmailBoxes(html: string): string {
  return html.replace(NEUTRAL_BOX, (_whole, rest: string) => {
    const style = rest
      .replace(/;?\s*border:\s*1px solid #[0-9a-f]{3,6}/gi, "")
      .replace(/border-radius:\s*\d+px/i, "border-radius:14px");
    return `style="background:${EMAIL_BOX_FILL}${/border-radius/i.test(style) ? "" : ";border-radius:14px"}${style}"`;
  });
}

/**
 * Шапка и подвал писем — как бланк КП «в стиле «Письма»» (владелец, 2026-12-10:
 * «видеопрезентация и остальные письма смотрятся плохо — единый стиль»): на
 * белом знак «сетап» с «Ваш электронный ХАССП» слева, телефоны 495 и мобильный
 * справа, под шапкой фирменный маршрут, ниже — заголовок тёмным текстом.
 *
 * 12.12.2026 (владелец: «сверху и снизу одинаково, надо идеально»): шапка и
 * подвал больше не повторяют друг друга. Сверху — крупный знак с подписью и
 * маршрут из редких круглых точек, как в КП (раньше — сплошной частый пунктир).
 * Снизу — тонкая линия, знак мельче и без подписи (без второго «Ваш электронный
 * ХАССП»), справа значки MAX, затем Telegram — ссылками прямо на поддержку в
 * этих каналах; ниже телефоны, почта, сайт и копирайт «© 2026 СЕТАП». Контакты —
 * `company-contacts.ts`, как на сайте.
 */
const INK = "#0b1024";

const ROUTE_NODE = "#5566f6";

/**
 * Фирменный маршрут: залитое кольцо, редкие круглые точки (картинка-плитка
 * 7 × 3 px, повтор по ширине — шаг не зависит от ширины экрана), пустое кольцо.
 */
export function emailRouteLine(): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" data-email-route><tr>
      <td width="10" style="width:10px;line-height:0;font-size:0"><div style="width:10px;height:10px;border-radius:5px;background:${ROUTE_NODE};line-height:0;font-size:0">&nbsp;</div></td>
      <td style="padding:0 5px;line-height:0;font-size:0"><div style="height:3px;background-image:url(${EMAIL_ASSET_ORIGIN}/email/route-dot.png);background-repeat:repeat-x;background-position:left center;background-size:7px 3px;line-height:0;font-size:0">&nbsp;</div></td>
      <td width="10" style="width:10px;line-height:0;font-size:0"><div style="width:6px;height:6px;border:2px solid ${ROUTE_NODE};border-radius:5px;line-height:0;font-size:0">&nbsp;</div></td>
    </tr></table>`;
}

/** Каналы поддержки значками: сначала MAX, затем Telegram — ссылки прямо в чат поддержки. */
function supportChannels(): string {
  const channels = [
    { href: COMPANY_MAX_URL, icon: "icon-max.png", name: "MAX" },
    { href: COMPANY_TELEGRAM.url, icon: "icon-telegram.png", name: "Telegram" },
  ];
  return channels
    .map(
      (channel, index) =>
        `<a href="${channel.href}" style="display:inline-block;text-decoration:none${index ? ";margin-left:10px" : ""}"><img src="${EMAIL_ASSET_ORIGIN}/email/${channel.icon}" width="30" height="30" alt="${channel.name}" style="display:block;border:0;width:30px;height:30px"></a>`,
    )
    .join(" ");
}

/** Телефоны ссылками «tel:» — 495, затем мобильный. */
function phoneLinks(style: string, separator: string): string {
  return COMPANY_PHONES.map(
    (phone) => `<a href="tel:${phone.tel}" style="${style}">${escapeHtml(phone.display).replace(/ /g, "&nbsp;")}</a>`,
  ).join(separator);
}

/**
 * Тёмная тема писем (владелец, 2026-12-13). Почта с тёмной темой, которая
 * понимает `prefers-color-scheme` (Apple Mail, iOS, Outlook для Mac), берёт
 * тёмные цвета отсюда; остальные показывают светлое письмо как есть. Тело
 * писем — десятки шаблонов со встроенными цветами, поэтому цвета меняем по
 * значению: каждому светлому — пара для тёмного фона. Новый цвет в шаблоне —
 * сюда же, иначе в тёмной теме он останется светлым.
 */
const DARK = { page: "#16171d", surface: "#22232b", line: "#2e3039", text: "#ececf1", muted: "#9fa1ae", link: "#a9b2ff" } as const;
const DARK_TEXT: Record<string, string> = {
  ...Object.fromEntries(["#0b1024", "#1f2130", "#18181b", "#111114", "#3f3f46", "#3c4053", "#27272a", "#1f2a7a", "#1d2340"].map((hex) => [hex, DARK.text])),
  ...Object.fromEntries(["#6f7282", "#71717a", "#8a8c99", "#a1a1aa", "#9b9fb3", "#5f6170", "#6a6c7a", "#52525b"].map((hex) => [hex, DARK.muted])),
  "#3848c7": DARK.link,
  "#5566f6": DARK.link,
  "#7f1d1d": "#fca5a5",
  "#dc2626": "#f87171",
  "#7a4a00": "#fcd34d",
  "#136b2a": "#86efac",
};
const DARK_FILL: Record<string, string> = {
  ...Object.fromEntries(["#ffffff", "#fff", EMAIL_BOX_FILL, "#f4f4f5", "#fafbff", "#f5f6ff", "#eef1ff"].map((hex) => [hex, DARK.surface])),
  ...Object.fromEntries(["#e6e7ef", "#e4e4e7", "#ececf4", "#dcdfed", "#e7e7ec"].map((hex) => [hex, DARK.line])),
  "#fef2f2": "#3a1e22",
  "#fefce8": "#3a3318",
  "#fff8eb": "#3a3318",
};
const DARK_BORDER: Record<string, string> = {
  ...Object.fromEntries(["#e6e7ef", "#e4e4e7", "#ececf4", "#dcdfed", "#e7e7ec", "#c9cff8", "#c7ccea"].map((hex) => [hex, DARK.line])),
  "#fecaca": "#6b2b33",
  "#fde68a": "#6b5a1e",
};

/** Селектор по значению во встроенном стиле: «#fff» не должен ловить «#fff8eb». */
function styleHas(property: string, hex: string): string {
  const value = `${property}:${hex}`;
  return hex.length === 4 ? `[style*="${value};"],[style$="${value}"]` : `[style*="${value}"]`;
}

export const EMAIL_DARK_CSS = `@media (prefers-color-scheme:dark){${[
  ".ws-light{display:none!important}",
  ".ws-dark{display:block!important;max-height:none!important;overflow:visible!important}",
  `.ws-line{background:${DARK.line}!important}`,
  ...Object.entries(DARK_TEXT).map(([hex, dark]) => `${styleHas("color", hex)}{color:${dark}!important}`),
  ...Object.entries(DARK_FILL).map(([hex, dark]) => `${styleHas("background", hex)}{background:${dark}!important}`),
  ...Object.entries(DARK_BORDER).map(([hex, dark]) => `${styleHas("border", "1px solid " + hex)},${styleHas("border-bottom", "1px solid " + hex)}{border-color:${dark}!important}`),
  // Кнопки — фирменный индиго и белый текст в обеих темах.
  `[style*="background:#5566f6"]{background:#5566f6!important;color:#ffffff!important}`,
  // Фон страницы — после заливок: у него тоже «background:#ffffff».
  `.ws-bg{background:${DARK.page}!important}`,
].join("")}}`;

type EmailImage = { src: string; width: number; height: number };

/**
 * Шапка: знак и слоган одной картинкой, слоган ровно по ширине знака
 * (`scripts/gen-email-lockups.mjs`, 2026-12-13). Размеры файлов — в пикселях
 * картинки; в письме она втрое уже. Тест сверяет их с файлами.
 */
type LockupLocale = "ru" | "en" | "uz";
export const EMAIL_LOCKUP_FILES: Record<LockupLocale, { width: number; height: number }> = {
  ru: { width: 450, height: 164 },
  en: { width: 450, height: 170 },
  uz: { width: 450, height: 156 },
};
export const EMAIL_LOCKUP_SCALE = 3;

/** Языки без своей картинки берут ближайшую: латиница — английскую, остальные — русскую. */
function lockupLocale(locale: Locale): LockupLocale {
  if (locale === "ru" || locale === "en" || locale === "uz") return locale;
  return locale === "de" || locale === "fr" ? "en" : "ru";
}

function lockupImage(locale: Locale, theme: "light" | "dark"): EmailImage {
  const file = lockupLocale(locale);
  const size = EMAIL_LOCKUP_FILES[file];
  return {
    src: `${EMAIL_ASSET_ORIGIN}/email/lockup-${file}-${theme}.png`,
    width: Math.round(size.width / EMAIL_LOCKUP_SCALE),
    height: Math.round(size.height / EMAIL_LOCKUP_SCALE),
  };
}

/** Знак в подвале — мельче шапки и без слогана (он уже стоит сверху). */
function wordmarkImage(theme: "light" | "dark"): EmailImage {
  return { src: `${EMAIL_ASSET_ORIGIN}/${theme === "light" ? "brand/logo-email.png" : "email/logo-dark.png"}`, width: 72, height: 19 };
}

function imageTag(image: EmailImage, alt: string): string {
  return `<img src="${image.src}" width="${image.width}" height="${image.height}" alt="${alt}" style="display:block;border:0;width:${image.width}px;height:${image.height}px;font-size:${Math.round(image.height * 0.5)}px;font-weight:800;color:${INK}">`;
}

/**
 * Картинка для светлой темы и её пара для тёмной: тёмная спрятана и
 * появляется только в почте с тёмной темой (Apple Mail, iOS) — `EMAIL_DARK_CSS`.
 */
function themedImage(light: EmailImage, dark: EmailImage, alt: string): string {
  return `<div class="ws-light">${imageTag(light, alt)}</div><div class="ws-dark" style="display:none;max-height:0;overflow:hidden;mso-hide:all">${imageTag(dark, alt)}</div>`;
}


/** Заголовок из темы: без «— WeSetup/СЕТАП» в конце и «СЕТАП:» в начале — знак уже стоит сверху. */
export function emailHeading(title: string): string {
  const heading = title
    .replace(/\s+[—–-]\s+(?:WeSetup|СЕТАП|SETAP)\s*$/u, "")
    .replace(/^(?:WeSetup|СЕТАП|SETAP)\s*:\s*/u, "");
  return heading.charAt(0).toLocaleUpperCase("ru") + heading.slice(1);
}

function layout(title: string, body: string, brand?: EmailBrand | null, extras?: EmailLayoutExtras) {
  // Строка во входящих — у каждого письма (21.11.2026): своя у рассылок, иначе
  // первая содержательная фраза тела. Без неё рядом с темой стояли «wesetup.ru»
  // и повтор темы. Заполнение после строки не даёт почте дописать шапку.
  const preheaderText = extras?.preheader?.trim() || emailPreheaderFromBody(body);
  const preheader = preheaderText
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;font-size:1px;line-height:1px;mso-hide:all">${escapeHtml(preheaderText)}${PREHEADER_FILLER}</div>`
    : "";
  const heading = emailHeading(title);
  const locale = extras?.locale ?? "ru";
  const lockupAlt = `сетап — ${escapeHtml(extras?.tagline ?? COMPANY_TAGLINE)}`;
  // Подвал — слева, как копирайт: старые подвалы (рассылки, служебные) были по центру.
  const footer = extras?.footerHtml
    ? `\n      ${enlargeEmailHtml(extras.footerHtml.replace(/;?\s*text-align:\s*center/g, ""))}`
    : "";
  const contactLink = `color:${INK};text-decoration:none;white-space:nowrap`;
  return `<!DOCTYPE html>
<html lang="${locale === "uz" ? "uz-Latn" : locale}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<style>@media (max-width:620px){.ws-pad{padding-left:20px!important;padding-right:20px!important}.ws-title{font-size:24px!important}}${EMAIL_DARK_CSS}</style></head>
<body class="ws-bg" style="margin:0;padding:0;background:#ffffff;-webkit-text-size-adjust:100%;font-family:Manrope,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">${preheader}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="ws-bg" style="background:#ffffff">
<tr><td align="center" style="padding:0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">
  <tr><td class="ws-pad" style="padding:28px 28px 18px" data-email-letterhead>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td style="vertical-align:middle">${themedImage(lockupImage(locale, "light"), lockupImage(locale, "dark"), lockupAlt)}</td>
      <td align="right" style="vertical-align:middle;white-space:nowrap;line-height:0;font-size:0">${supportChannels()}</td>
    </tr></table>
  </td></tr>
  <tr><td class="ws-pad" style="padding:0 28px">${emailRouteLine()}</td></tr>
  <tr><td class="ws-pad" style="padding:26px 28px 2px">
    <h1 class="ws-title" style="margin:0;font-size:27px;line-height:1.22;font-weight:800;letter-spacing:-0.01em;color:${INK}">${heading}</h1>
  </td></tr>${brandBlock(brand, extras?.brandTagline)}
  <tr><td class="ws-pad" style="padding:20px 28px 8px;font-size:17px;line-height:1.55;color:#1f2130">
    ${enlargeEmailHtml(unifyEmailBoxes(body))}
  </td></tr>
  <tr><td class="ws-pad" style="padding:28px 28px 32px" data-email-footer>
    <div class="ws-line" style="height:1px;background:#e6e7ef;line-height:1px;font-size:1px">&nbsp;</div>
    <div style="margin-top:18px">${themedImage(wordmarkImage("light"), wordmarkImage("dark"), "сетап")}</div>
    <p style="margin:12px 0 0;font-size:14px;line-height:1.6;color:${INK}">${phoneLinks(`${contactLink};font-weight:600`, " &nbsp;·&nbsp; ")}<br><a href="mailto:${COMPANY_EMAIL}" style="color:#3848c7;text-decoration:none">${COMPANY_EMAIL}</a> &nbsp;·&nbsp; <a href="${EMAIL_ASSET_ORIGIN}" style="color:#3848c7;text-decoration:none">${COMPANY_SITE}</a></p>
    <div style="margin-top:14px">
      <p style="margin:0;font-size:13px;line-height:1.5;color:#8a8c99">&copy; 2026 ${extras?.copyright ?? `${COMPANY_BRAND}${brand ? ` · Работает на платформе ${COMPANY_BRAND}` : ""}`}</p>${footer}
    </div>
  </td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

/** Для писем партнёрки (src/lib/partners/emails.ts) — тот же шаблон и транспорт. */
function localizedLayout(
  t: Awaited<ReturnType<typeof translatorFor>>,
  locale: Locale,
  title: string,
  body: string,
  brand?: EmailBrand | null,
) {
  // Только бренд: слоган уже стоит под знаком в шапке и подвале (2026-12-13).
  const copyright = `${escapeHtml(t("email.common.brand"))}${brand ? ` · ${escapeHtml(t("email.common.footerBrand"))}` : ""}`;
  return layout(escapeHtml(title), body, brand, {
    locale,
    tagline: t("email.common.tagline"),
    copyright,
    brandTagline: brand ? t("email.common.partnerBrandTagline") : undefined,
  });
}

export function renderEmailLayout(
  title: string,
  body: string,
  brand?: EmailBrand | null,
  extras?: EmailLayoutExtras
) {
  return layout(title, body, brand, extras);
}
export async function sendRawEmail(
  to: string,
  subject: string,
  html: string,
  options?: { replyTo?: string | null; attachments?: EmailAttachment[]; text?: string | null; sensitive?: boolean; messageId?: string | null; senderUserId?: string | null }
): Promise<boolean> {
  return sendEmail(to, subject, html, options?.attachments, options);
}

/**
 * Пустой SMTP_HOST (или дефолтный "localhost" без реального relay) =
 * dev-режим. В этом случае не ломаем регистрацию таймаутом на 127.0.0.1:25,
 * а просто логируем тело в консоль. Так разработчик видит код/ссылку
 * приглашения сразу в выводе dev-сервера.
 */
function isSmtpConfigured(): boolean {
  const host = (process.env.SMTP_HOST ?? "").trim();
  return host.length > 0 && host !== "localhost";
}

/**
 * Настроена ли реальная отправка. `false` от `send*Email` при
 * ненастроенной почте означает «письмо записано в лог» (dev), а не сбой —
 * вызывающему, который показывает человеку «письмо не ушло», нужно это
 * различать.
 */
export function isEmailDeliveryConfigured(): boolean {
  return isSmtpConfigured();
}

/**
 * Возвращает true, если письмо принято транспортом. Раньше функция
 * возвращала void и глотала ошибку в console.error — вызывающий код не мог
 * отличить «ушло» от «упало», и в панели обращений было не видно, что
 * почтовый канал молчит. Fire-and-forget вызовы просто игнорируют результат.
 */
/** Письмо, перехваченное `captureOutgoingEmails` вместо отправки. */
export type CapturedEmail = {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  attachments: EmailAttachment[];
};

const emailCapture = new AsyncLocalStorage<CapturedEmail[]>();

/**
 * Собрать письма настоящими функциями отправки, ничего не отправляя: всё,
 * что внутри `run` уходит через `sendEmail`, попадает в список. Для
 * образцов в ROOT → «Письма» и для тестов. Перехват живёт только внутри
 * вызова (AsyncLocalStorage), обычная отправка его не видит.
 */
export async function captureOutgoingEmails<T>(run: () => Promise<T>): Promise<{ result: T; emails: CapturedEmail[] }> {
  const emails: CapturedEmail[] = [];
  const result = await emailCapture.run(emails, run);
  return { result, emails };
}

/** Параметры отправки сверх адреса, темы и HTML. */
type SendEmailOptions = {
  replyTo?: string | null;
  text?: string | null;
  /**
   * В письме код, пароль или ссылка входа: в журнал исходящих писем
   * (`OutgoingEmail`, его видят сотрудники в «Переписках») попадают только
   * адрес и тема, без текста.
   */
  sensitive?: boolean;
  /** Свой Message-ID: по нему «Переписки» узнают письмо, уже записанное в CRM. */
  messageId?: string | null;
  /** Письмо сотрудника через общую почту (запасной путь личной): в «Переписках» — не «автоматически». */
  senderUserId?: string | null;
};

/**
 * Журнал исходящих писем (спека client-mail-templates-2026-11-24): каждое
 * письмо общей почты — в `OutgoingEmail`, чтобы в «Переписках» клиента были
 * и автоматические напоминания. Модуль с Prisma — лениво, как бренд партнёра;
 * сбой записи письмо не ломает.
 */
async function logOutgoingEmail(
  to: string,
  subject: string,
  text: string | undefined,
  attachments: EmailAttachment[] | undefined,
  options: SendEmailOptions | undefined,
  result: { ok: true; messageId?: string } | { ok: false; error: string },
): Promise<void> {
  try {
    const { recordOutgoingEmail } = await import("@/lib/outgoing-email.server");
    await recordOutgoingEmail({
      to,
      subject,
      text,
      sensitive: options?.sensitive,
      via: "system",
      fromEmail: FROM,
      senderUserId: options?.senderUserId ?? null,
      attachments,
      status: result.ok ? "sent" : "failed",
      error: result.ok ? null : result.error,
      messageId: result.ok ? result.messageId : null,
    });
  } catch (error) {
    console.error("[email] журнал исходящих писем недоступен", error instanceof Error ? error.message : error);
  }
}

async function sendEmail(
  to: string,
  subject: string,
  html: string,
  attachments?: EmailAttachment[],
  options?: SendEmailOptions
): Promise<boolean> {
  const replyTo = options?.replyTo?.trim() || undefined;
  // Текстовая версия — у каждого письма (21.11.2026): своя, если дали, иначе
  // из HTML. Письма одним HTML почтовики чаще считают спамом.
  const text = options?.text?.trim() || emailHtmlToText(html) || undefined;
  const captured = emailCapture.getStore();
  if (captured) {
    captured.push({ to, subject, html, text: text ?? "", ...(replyTo ? { replyTo } : {}), attachments: attachments ?? [] });
    return true;
  }
  if (!isSmtpConfigured()) {
    const stripped = html
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    console.info(
      `[email/dev] SMTP не настроен — письмо не отправлено на ${to}.`
    );
    console.info(`[email/dev] Subject: ${subject}`);
    if (replyTo) console.info(`[email/dev] Reply-To: ${replyTo}`);
    console.info(`[email/dev] Body:    ${options?.sensitive ? "[redacted]" : stripped}`);
    return false;
  }
  try {
    const messageId = options?.messageId?.trim() || undefined;
    const info = await getTransport().deliver({ to, subject, html, attachments, replyTo, text, messageId });
    await logOutgoingEmail(to, subject, text, attachments, options, { ok: true, messageId: info?.messageId ?? messageId });
    return true;
  } catch (error) {
    console.error("Email send error:", options?.sensitive ? "Sensitive message delivery failed" : error);
    await logOutgoingEmail(to, subject, text, attachments, options, { ok: false, error: options?.sensitive ? "Sensitive message delivery failed" : error instanceof Error ? error.message : String(error) });
    return false;
  }
}

export async function sendVerificationEmail(to: string, code: string, locale: Locale = "ru") {
  const t = await translatorFor(locale);
  if (!isSmtpConfigured()) console.info("[email/dev] Verification code for " + to + ": " + code);
  const subject = t("email.verification.subject");
  const body = [
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.verification.greeting")}</p>`,
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.verification.codeIntro")}</p>`,
    `<div style="background:#f4f4f5;border-radius:8px;padding:20px;margin:0 0 24px;text-align:center"><p style="margin:0;font-size:32px;font-weight:700;letter-spacing:8px;color:#18181b">${t("email.verification.codeValue", { code: escapeHtml(code) })}</p></div>`,
    `<p style="margin:0;color:#71717a;font-size:13px">${t("email.verification.expiryNotice")}</p>`,
  ].join("");
  return sendEmail(to, subject, localizedLayout(t, locale, t("email.verification.heading"), body), undefined, { sensitive: true });
}

export async function sendInviteTokenEmail(params: {
  to: string;
  name: string;
  organizationName: string;
  inviteUrl: string;
  organizationId?: string | null;
  locale?: Locale;
  /** Своя тема письма (по умолчанию «Вас пригласили в … — WeSetup»). */
  subject?: string;
  /** Абзац о роли приглашённого — например, для сотрудника мастер-кабинета справочников. */
  intro?: string;
}) {
  const { to, name, organizationName, inviteUrl, organizationId, intro } = params;
  const t = await translatorFor(params.locale ?? "ru");
  const brand = await emailBrandForOrganization(organizationId);
  const subject = params.subject ?? t("email.invitation.subject", { organization: organizationName });
  const introHtml = intro
    ? `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${escapeHtml(intro)}</p>`
    : "";
  const body = [
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.invitation.greeting", { name: escapeHtml(name) })}</p>`,
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.invitation.body", { organization: escapeHtml(organizationName) })}</p>`,
    introHtml,
    `<p style="margin:0 0 16px;color:#71717a;font-size:13px;line-height:1.6">${t("email.invitation.loginLabel", { email: escapeHtml(to) })}</p>`,
    `<a href="${escapeHtml(inviteUrl)}" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${t("email.invitation.setPasswordAction")}</a>`,
    `<p style="margin:24px 0 0;font-size:13px;color:#a1a1aa">${t("email.invitation.expiryNotice")}</p>`,
  ].join("");
  // Своя тема у письма (params.subject) — тогда и заголовок её; иначе короткий «Осталось задать пароль».
  const heading = params.subject ?? t("email.invitation.heading");
  return sendEmail(to, subject, localizedLayout(t, params.locale ?? "ru", heading, body, brand), undefined, { sensitive: true });
}

export async function sendInviteEmail(params: {
  to: string;
  name: string;
  password: string;
  organizationName: string;
  organizationId?: string | null;
  locale?: Locale;
}) {
  const { to, name, password, organizationName, organizationId } = params;
  const t = await translatorFor(params.locale ?? "ru");
  const brand = await emailBrandForOrganization(organizationId);
  const subject = t("email.inviteWithPassword.subject", { organization: organizationName });

  const body = [
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.inviteWithPassword.greeting", { name: escapeHtml(name) })}</p>`,
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.inviteWithPassword.body", { organization: escapeHtml(organizationName) })}</p>`,
    `<div style="background:#f4f4f5;border-radius:8px;padding:20px;margin:0 0 24px"><p style="margin:0 0 8px;font-size:13px;color:#71717a">${t("email.inviteWithPassword.credentialsIntro")}</p><p style="margin:0 0 4px;color:#18181b"><strong>${t("email.inviteWithPassword.emailLabel")}</strong> ${escapeHtml(to)}</p><p style="margin:0;color:#18181b"><strong>${t("email.inviteWithPassword.passwordLabel")}</strong> ${escapeHtml(password)}</p></div>`,
    `<a href="${escapeHtml(APP_URL + "/login")}" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${t("email.inviteWithPassword.signInAction")}</a>`,
    `<p style="margin:24px 0 0;font-size:13px;color:#a1a1aa">${t("email.inviteWithPassword.passwordHint")}</p>`,
  ].join("");
  return sendEmail(to, subject, localizedLayout(t, params.locale ?? "ru", t("email.inviteWithPassword.title"), body, brand), undefined, { sensitive: true });
}
/**
 * Преимущества платформы в письме после быстрой регистрации — коротко, по
 * одному предложению: что человек получает в первые дни пробного срока.
 * Порядок — как на лендинге (QR → напоминания → автозаполнение → PDF).
 */
export const ACCOUNT_BENEFITS = ["qr", "reminders", "autofill", "inspection"] as const;

/**
 * Письмо после быстрой регистрации — общее для всех мест, где кабинет
 * заводится «по почте»: лендинг (`via: "landing"`, человек уже вошёл) и
 * галка «Быстрая регистрация» в окне скачивания шаблона (`via: "blank"`,
 * вход — по одноразовой ссылке `autoLoginUrl`).
 *
 * Пароль генерируется за пользователя и существует только здесь — в
 * интерфейсе он нигде не показывается, поэтому письмо критично: без
 * него человек не сможет войти со второго устройства. Отправляется
 * fire-and-forget, регистрация от него не зависит.
 *
 * Сборка отделена от отправки ради тестов: письмо проверяется целиком,
 * без SMTP.
 */
export async function renderAccountPasswordEmail(params: {
  to: string;
  password: string;
  locale?: Locale;
  brand?: EmailBrand | null;
  via?: "landing" | "blank";
  /** Одноразовая ссылка входа без пароля (`/api/auth/magic/<токен>`). */
  autoLoginUrl?: string | null;
  /** Сколько дней работает ссылка входа — в подписи под кнопкой. */
  autoLoginDays?: number;
}): Promise<{ subject: string; html: string }> {
  const { to, password } = params;
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const subject = t("email.accountPassword.subject");
  const autoLoginUrl = params.autoLoginUrl?.trim() || null;
  const notice = params.via === "blank"
    ? t("email.accountPassword.blankCreatedNotice")
    : t("email.accountPassword.createdNotice");
  const action = autoLoginUrl
    ? `<a href="${escapeHtml(autoLoginUrl)}" data-auto-login style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:13px 26px;border-radius:12px;font-weight:600;font-size:15px">${escapeHtml(t("email.accountPassword.autoLoginAction"))}</a>` +
      `<p style="margin:10px 0 0;color:#71717a;font-size:12.5px;line-height:1.5">${escapeHtml(t("email.accountPassword.autoLoginNotice", { days: params.autoLoginDays ?? 7 }))}</p>`
    : `<a href="${escapeHtml(APP_URL + "/dashboard")}" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${t("email.accountPassword.openCabinetAction")}</a>`;
  const benefits = ACCOUNT_BENEFITS.map((id) => `<tr>
      <td width="22" valign="top" style="padding:0 0 10px;width:22px;color:#5566f6;font-size:15px;line-height:1.5">&#10003;</td>
      <td valign="top" style="padding:0 0 10px;font-size:14px;line-height:1.5;color:#3c4053"><strong style="color:#0b1024">${escapeHtml(t(`email.accountPassword.benefits.${id}.title`))}</strong> — ${escapeHtml(t(`email.accountPassword.benefits.${id}.text`))}</td>
    </tr>`).join("");
  const body = [
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.accountPassword.greeting")}</p>`,
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${escapeHtml(notice)}</p>`,
    `<div style="background:#f4f4f5;border-radius:8px;padding:20px;margin:0 0 24px"><p style="margin:0 0 4px;color:#18181b"><strong>${t("email.accountPassword.loginLabel")}</strong> ${escapeHtml(to)}</p><p style="margin:0;color:#18181b"><strong>${t("email.accountPassword.passwordLabel")}</strong> <span style="font-family:monospace;font-size:16px;letter-spacing:1px">${escapeHtml(password)}</span></p></div>`,
    action,
    `<div data-account-benefits style="background:#fafbff;border:1px solid #ececf4;border-radius:16px;padding:20px 20px 10px;margin:28px 0 0">`,
    `<p style="margin:0 0 14px;font-size:16px;font-weight:600;color:#0b1024">${escapeHtml(t("email.accountPassword.benefitsTitle"))}</p>`,
    `<table width="100%" cellpadding="0" cellspacing="0" role="presentation">${benefits}</table>`,
    `<p style="margin:4px 0 10px;font-size:14px;line-height:1.5;color:#0b1024;font-weight:600">${escapeHtml(t("email.accountPassword.trial", { trialDays: TRIAL_DAYS }))}</p>`,
    `</div>`,
    `<p style="margin:24px 0 0;color:#71717a;font-size:13px">${t("email.accountPassword.nextSteps")}</p>`,
  ].join("");
  return { subject, html: localizedLayout(t, locale, t("email.accountPassword.title"), body, params.brand) };
}

export async function sendAccountPasswordEmail(params: {
  to: string;
  password: string;
  organizationId?: string | null;
  locale?: Locale;
  via?: "landing" | "blank";
  autoLoginUrl?: string | null;
  autoLoginDays?: number;
}) {
  const brand = await emailBrandForOrganization(params.organizationId);
  const { subject, html } = await renderAccountPasswordEmail({ ...params, brand });
  return sendEmail(params.to, subject, html, undefined, { sensitive: true });
}

/**
 * «Вход в кабинет» — ROOT отправил человеку доступ (`login-access.server.ts`).
 * В письме только одноразовая ссылка входа и логин: пароля нет — его знает
 * тот, кто его задал, а при первом входе кабинет попросит задать свой.
 */
export async function renderLoginAccessEmail(params: {
  to: string;
  name: string | null;
  organizationName: string;
  loginUrl: string;
  autoLoginUrl: string;
  autoLoginDays: number;
  locale?: Locale;
  brand?: EmailBrand | null;
}): Promise<{ subject: string; html: string }> {
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const subject = t("email.loginAccess.subject", { organization: params.organizationName });
  const greeting = params.name?.trim()
    ? t("email.loginAccess.greetingName", { name: params.name.trim() })
    : t("email.loginAccess.greeting");
  const body = [
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${escapeHtml(greeting)}</p>`,
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${escapeHtml(t("email.loginAccess.intro", { organization: params.organizationName }))}</p>`,
    `<div style="background:#f4f4f5;border-radius:8px;padding:20px;margin:0 0 24px"><p style="margin:0 0 4px;color:#18181b"><strong>${escapeHtml(t("email.loginAccess.organizationLabel"))}</strong> ${escapeHtml(params.organizationName)}</p><p style="margin:0;color:#18181b"><strong>${escapeHtml(t("email.loginAccess.loginLabel"))}</strong> ${escapeHtml(params.to)}</p></div>`,
    `<a href="${escapeHtml(params.autoLoginUrl)}" data-auto-login style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:13px 26px;border-radius:12px;font-weight:600;font-size:15px">${escapeHtml(t("email.loginAccess.action"))}</a>`,
    `<p style="margin:10px 0 0;color:#71717a;font-size:12.5px;line-height:1.5">${escapeHtml(t("email.loginAccess.linkNotice", { days: params.autoLoginDays }))}</p>`,
    `<p style="margin:24px 0 0;color:#3f3f46;font-size:14px;line-height:1.6">${escapeHtml(t("email.loginAccess.passwordNote"))}</p>`,
    `<p style="margin:12px 0 0;color:#71717a;font-size:13px;line-height:1.6">${escapeHtml(t("email.loginAccess.fallback"))} <a href="${escapeHtml(params.loginUrl)}" style="color:#5566f6">${escapeHtml(params.loginUrl.replace(/^https?:\/\//, ""))}</a></p>`,
  ].join("");
  return { subject, html: localizedLayout(t, locale, t("email.loginAccess.title"), body, params.brand) };
}

export async function sendLoginAccessEmail(params: {
  to: string;
  name: string | null;
  organizationId: string;
  organizationName: string;
  loginUrl: string;
  autoLoginUrl: string;
  autoLoginDays: number;
  locale?: Locale;
}): Promise<boolean> {
  const brand = await emailBrandForOrganization(params.organizationId);
  const { subject, html } = await renderLoginAccessEmail({ ...params, brand });
  return sendEmail(params.to, subject, html, undefined, { sensitive: true });
}

/**
 * Пароль, заданный в анкете после регистрации. Пароль из первого письма
 * после этого не подходит — поэтому новый тоже уходит на почту: человек,
 * не заметивший поле в анкете, не должен остаться без входа.
 */
export async function sendPasswordChangedEmail(params: {
  to: string;
  password: string;
  organizationId?: string | null;
  locale?: Locale;
}) {
  const { to, password, organizationId } = params;
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const brand = await emailBrandForOrganization(organizationId);
  const subject = t("email.passwordChanged.subject");
  const body = [
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.passwordChanged.greeting")}</p>`,
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.passwordChanged.body")}</p>`,
    `<div style="background:#f4f4f5;border-radius:8px;padding:20px;margin:0 0 24px"><p style="margin:0 0 4px;color:#18181b"><strong>${t("email.passwordChanged.loginLabel")}</strong> ${escapeHtml(to)}</p><p style="margin:0;color:#18181b"><strong>${t("email.accountPassword.passwordLabel")}</strong> <span style="font-family:monospace;font-size:16px;letter-spacing:1px">${escapeHtml(password)}</span></p></div>`,
    `<a href="${escapeHtml(APP_URL + "/dashboard")}" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${t("email.passwordChanged.dashboardAction")}</a>`,
    `<p style="margin:24px 0 0;color:#71717a;font-size:13px">${t("email.passwordChanged.changeNotice")}</p>`,
  ].join("");
  return sendEmail(to, subject, localizedLayout(t, locale, t("email.passwordChanged.title"), body, brand), undefined, { sensitive: true });
}

export async function sendPasswordResetEmail(params: {
  to: string;
  resetUrl: string;
  locale?: Locale;
}) {
  const { to, resetUrl } = params;
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const subject = t("email.passwordReset.subject");
  const body = [
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.passwordReset.greeting")}</p>`,
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.passwordReset.body", { email: escapeHtml(to) })}</p>`,
    `<a href="${escapeHtml(resetUrl)}" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${t("email.passwordReset.action")}</a>`,
    `<p style="margin:24px 0 0;font-size:13px;color:#a1a1aa">${t("email.passwordReset.expiryNotice")}</p>`,
  ].join("");
  return sendEmail(to, subject, localizedLayout(t, locale, t("email.passwordReset.title"), body), undefined, { sensitive: true });
}

/**
 * Приветственное письмо (спека trial-emails-rename-2026-11): компактное,
 * вторым письмом после логина и пароля — и всем, кто скачал шаблон журнала.
 * Фото кухни, благодарность за выбор WeSetup, зачем он (уйти от рутины,
 * контролировать процессы по журналам), плакат с QR и поддержка с московским
 * телефоном: «поможем, расскажем и научим».
 *
 * Картинки — JPG/PNG с боевого домена: webp показывают не все почтовые
 * клиенты, а в dev NEXTAUTH_URL смотрит на localhost.
 */
export const WELCOME_PHOTO_URL = `${EMAIL_ASSET_ORIGIN}/email/welcome-photo.jpg`;
export const WELCOME_POSTER_URL = `${EMAIL_ASSET_ORIGIN}/email/welcome-poster.png`;
/** Кнопка письма: в кабинет — если он есть, иначе на регистрацию. */
export const WELCOME_CABINET_HREF = "/dashboard";
export const WELCOME_REGISTER_HREF = "/register?source=welcome";

/** Имя для обращения: почта или пустое значение — не имя. */
function welcomeName(name: string | null | undefined): string | null {
  const clean = (name ?? "").trim();
  if (!clean || clean.includes("@")) return null;
  return clean.slice(0, 80);
}

export async function renderWelcomeEmail(params: {
  name?: string | null;
  /** У адресата есть кабинет — кнопка «Открыть кабинет», иначе «Попробовать бесплатно». */
  hasAccount: boolean;
  locale?: Locale;
  brand?: EmailBrand | null;
}): Promise<{ subject: string; html: string; text: string }> {
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const name = welcomeName(params.name);
  const greeting = name ? t("email.welcome.greetingNamed", { name: escapeHtml(name) }) : t("email.welcome.greeting");
  const action = params.hasAccount
    ? { href: `${APP_URL}${WELCOME_CABINET_HREF}`, label: t("email.welcome.openCabinet") }
    : { href: `${APP_URL}${WELCOME_REGISTER_HREF}`, label: t("email.welcome.tryFree") };
  const P = 'style="margin:0 0 14px;color:#3f3f46;line-height:1.6;font-size:15px"';
  const body = [
    `<img src="${WELCOME_PHOTO_URL}" width="520" alt="${escapeHtml(t("email.welcome.photoAlt"))}" data-welcome-photo style="display:block;width:100%;max-width:520px;height:auto;border-radius:16px;margin:0 0 20px;border:0">`,
    `<p ${P}>${greeting}</p>`,
    `<p ${P}>${escapeHtml(t("email.welcome.thanks"))}</p>`,
    `<p ${P}>${escapeHtml(t("email.welcome.value"))}</p>`,
    `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:6px 0 20px;background:#fafbff;border:1px solid #ececf4;border-radius:16px"><tr>`,
    `<td width="132" valign="top" style="padding:14px 0 14px 14px;width:132px"><img src="${WELCOME_POSTER_URL}" width="118" alt="${escapeHtml(t("email.welcome.posterAlt"))}" data-welcome-poster style="display:block;width:118px;height:auto;border-radius:10px;border:0"></td>`,
    `<td valign="middle" style="padding:14px 16px 14px 14px"><p style="margin:0 0 4px;font-size:15px;font-weight:600;color:#0b1024">${escapeHtml(t("email.welcome.posterTitle"))}</p><p style="margin:0;font-size:14px;line-height:1.55;color:#3c4053">${escapeHtml(t("email.welcome.posterBody"))}</p></td>`,
    `</tr></table>`,
    `<p ${P}>${t("email.welcome.support", { phone: phoneLinks("color:#0b1024;font-weight:600;text-decoration:none;white-space:nowrap", ", ") })}</p>`,
    `<p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#3c4053">${escapeHtml(t("email.welcome.channels"))} <a href="${COMPANY_TELEGRAM.url}" style="color:#3848c7">${COMPANY_TELEGRAM.handle}</a> · <a href="mailto:${COMPANY_EMAIL}" style="color:#3848c7">${COMPANY_EMAIL}</a></p>`,
    `<a href="${escapeHtml(action.href)}" data-welcome-action style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:13px 26px;border-radius:12px;font-weight:600;font-size:15px">${escapeHtml(action.label)}</a>`,
  ].join("");
  const text = [
    name ? t("email.welcome.greetingNamed", { name }) : t("email.welcome.greeting"),
    t("email.welcome.thanks"),
    t("email.welcome.value"),
    `${t("email.welcome.posterTitle")} ${t("email.welcome.posterBody")}`,
    t("email.welcome.support", { phone: COMPANY_PHONES_LINE }),
    `${t("email.welcome.channels")} ${COMPANY_TELEGRAM.handle} · ${COMPANY_EMAIL}`,
    `${action.label}: ${action.href}`,
  ].join("\n\n");
  return {
    subject: t("email.welcome.subject"),
    html: localizedLayout(t, locale, t("email.welcome.title"), body, params.brand),
    text,
  };
}

export async function sendWelcomeEmail(params: {
  to: string;
  name?: string | null;
  hasAccount: boolean;
  organizationId?: string | null;
  locale?: Locale;
}) {
  const brand = await emailBrandForOrganization(params.organizationId);
  const { subject, html, text } = await renderWelcomeEmail({
    name: params.name,
    hasAccount: params.hasAccount,
    locale: params.locale,
    brand,
  });
  return sendEmail(params.to, subject, html, undefined, { text, replyTo: COMPANY_EMAIL });
}

/**
 * Письмо после успешной оплаты через Робокассу.
 *
 * Новому клиенту уходит ссылка с одноразовым токеном на достройку
 * профиля (название организации, имя, пароль), существующему —
 * подтверждение продления со ссылкой на вход.
 */
/**
 * Счёт по безналу — клиенту, с PDF во вложении. Здесь же говорим, что
 * будет после оплаты: подписка продлится сама, документы — в кабинете.
 */
/**
 * Вход с нового устройства. Коротко и без паники: что, когда, откуда, и
 * что делать, если это не вы.
 */
export async function sendNewDeviceLoginEmail(params: {
  to: string;
  name: string | null;
  when: string;
  device: string;
  ip: string;
  method: LoginMethod;
  organizationId?: string | null;
  locale?: Locale;
}) {
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const brand = await emailBrandForOrganization(params.organizationId);
  const subject = t("email.newDevice.subject");
  const greeting = params.name
    ? t("email.newDevice.greetingNamed", { name: escapeHtml(params.name) })
    : t("email.newDevice.greeting");
  const methodLabels: Record<LoginMethod, string> = {
    password: t("email.newDevice.methodPassword"),
    phone: t("email.newDevice.methodPhone"),
    telegram: t("email.newDevice.methodTelegram"),
    pair: t("email.newDevice.methodPair"),
    register: t("email.newDevice.methodRegister"),
    magic: t("email.newDevice.methodMagic"),
    passkey: t("email.newDevice.methodPasskey"),
  };
  const body = [
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${greeting}</p>`,
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.newDevice.body")}</p>`,
    `<div style="background:#f4f4f5;border-radius:8px;padding:20px;margin:0 0 24px"><p style="margin:0 0 8px;color:#3f3f46;font-size:14px">${t("email.newDevice.deviceLabel")} <strong>${escapeHtml(params.device)}</strong></p><p style="margin:0 0 8px;color:#3f3f46;font-size:14px">${t("email.newDevice.timeLabel")} <strong>${escapeHtml(params.when)}</strong></p><p style="margin:0 0 8px;color:#3f3f46;font-size:14px">IP: <strong>${escapeHtml(params.ip)}</strong></p><p style="margin:0;color:#3f3f46;font-size:14px">${t("email.newDevice.methodLabel")} <strong>${escapeHtml(methodLabels[params.method])}</strong></p></div>`,
    `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.newDevice.securityNotice")}</p>`,
    `<a href="${escapeHtml(APP_URL + "/settings/security")}" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${t("email.newDevice.securityAction")}</a>`,
    `<p style="margin:24px 0 0;color:#71717a;font-size:13px">${t("email.newDevice.support")}</p>`,
  ].join("");
  return sendEmail(params.to, subject, localizedLayout(t, locale, t("email.newDevice.title"), body, brand));
}

export async function sendInvoiceEmail(params: {
  to: string;
  number: string;
  amountRub: number;
  dueAt: Date;
  organizationId?: string | null;
  pdf: Buffer;
  /** Счёт на пополнение баланса — другой текст «что будет после оплаты». */
  purpose?: "subscription" | "topup";
  locale?: Locale;
}) {
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const brand = await emailBrandForOrganization(params.organizationId);
  const topup = params.purpose === "topup";
  const subject = t(topup ? "email.invoice.subject.topup" : "email.invoice.subject.subscription", { invoiceNumber: params.number });
  const rub = new Intl.NumberFormat("ru-RU").format(params.amountRub) + " ₽";
  // Срок — по Москве, как в PDF счёта (часовой пояс сервера может быть другим).
  const due = params.dueAt.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" });
  const body = `
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.invoice.greeting")}</p>
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t(topup ? "email.invoice.attachment.topup" : "email.invoice.attachment.subscription")}</p>
    <div style="background:#f4f4f5;border-radius:8px;padding:20px;margin:0 0 24px">
      <p style="margin:0 0 8px;color:#3f3f46;font-size:14px">${t("email.invoice.numberLabel")} <strong>№ ${escapeHtml(params.number)}</strong></p>
      <p style="margin:0 0 8px;color:#3f3f46;font-size:14px">${t("email.invoice.amountLabel")} <strong>${escapeHtml(rub)}</strong></p>
      <p style="margin:0;color:#3f3f46;font-size:14px">${t("email.invoice.dueDateLabel")} <strong>${escapeHtml(due)}</strong></p>
    </div>
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t(topup ? "email.invoice.paymentInstructions.topup" : "email.invoice.paymentInstructions.subscription", { invoiceNumber: escapeHtml(params.number) })}</p>
    <p style="margin:24px 0 0;color:#71717a;font-size:13px">${t("email.invoice.support")}</p>`;
  return sendEmail(params.to, subject, localizedLayout(t, locale, t(topup ? "email.invoice.heading.topup" : "email.invoice.heading.subscription"), body, brand), [    { filename: `Invoice-${params.number.replace(/[^0-9A-Za-z_-]/g, "")}.pdf`, content: params.pdf, contentType: "application/pdf" },
  ]);
}

export async function sendPaymentReceiptEmail(params: {
  to: string;
  amountRub: number;
  description: string;
  actionUrl: string;
  isNewClient: boolean;
  subscriptionEnd: Date;
  organizationId?: string | null;
  /** Сколько рублей закрыли баллами — показываем рядом с суммой. */
  pointsSpent?: number | null;
  /** УПД по этому платежу — вложением; null, если документ не выпущен. */
  closingDocument?: { number: string; pdf: Buffer } | null;
  locale?: Locale;
  /** Заказ тарифа ждёт ручного разбора: подписка изменилась после оформления. */
  held?: boolean;
}) {
  const { to, amountRub, description, actionUrl, isNewClient, subscriptionEnd, organizationId } =
    params;
  const held = params.held === true && !isNewClient;
  const closing = params.closingDocument ?? null;
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  // Закрывающие — в том же письме, а не отдельным: бухгалтеру нужен один
  // источник «оплата + документ». Про оригинал и ЭДО говорим сразу:
  // факсимиле для признания расходов принимают не все.
  const points = Math.max(0, Number(params.pointsSpent ?? 0));
  const brand = await emailBrandForOrganization(organizationId);
  const subject = t(
    isNewClient
      ? "email.paymentReceipt.subject.newClient"
      : held
        ? "email.paymentReceipt.subject.held"
        : "email.paymentReceipt.subject.renewal"
  );
  const heading = t(
    isNewClient
      ? "email.paymentReceipt.heading.newClient"
      : held
        ? "email.paymentReceipt.heading.held"
        : "email.paymentReceipt.heading.renewal"
  );
  const rub = (value: number) =>
    new Intl.NumberFormat("ru-RU").format(value) + " ₽";
  // Чек показывает и деньги, и баллы: строка «Сумма: 1 490 ₽» при цене
  // 1 990 ₽ без пояснения выглядит как ошибка списания.
  const amount = amountRub <= 0 && points > 0
    ? t("email.paymentReceipt.pointsOnlyAmount", { points: escapeHtml(rub(points)) })
    : points > 0
      ? t("email.paymentReceipt.amountWithPoints", { amount: escapeHtml(rub(amountRub)), points: escapeHtml(rub(points)) })
      : rub(amountRub);
  const until = subscriptionEnd.toLocaleDateString("ru-RU");

  const closingBlock = closing
    ? `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.paymentReceipt.closingDocumentDisclosure", { documentNumber: escapeHtml(closing.number) })}</p>`
    : "";
  const body = `
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.paymentReceipt.greeting")}</p>
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.paymentReceipt.thankYou")}</p>
    <div style="background:#f4f4f5;border-radius:8px;padding:20px;margin:0 0 24px">
      <p style="margin:0 0 8px;color:#3f3f46;font-size:14px">${t("email.paymentReceipt.planLabel")} <strong>${escapeHtml(description)}</strong></p>
      <p style="margin:0 0 8px;color:#3f3f46;font-size:14px">${t("email.paymentReceipt.amountLabel")} <strong>${escapeHtml(amount)}</strong></p>
      ${held ? "" : `<p style="margin:0;color:#3f3f46;font-size:14px">${t("email.paymentReceipt.subscriptionUntilLabel")} <strong>${escapeHtml(until)}</strong></p>`}
    </div>
    ${closingBlock}
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t(isNewClient ? "email.paymentReceipt.newClientNextStep" : held ? "email.paymentReceipt.heldNextStep" : "email.paymentReceipt.renewalNextStep")}</p>
    <a href="${escapeHtml(actionUrl)}" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${t(isNewClient ? "email.paymentReceipt.newClientAction" : "email.paymentReceipt.renewalAction")}</a>
    <p style="margin:24px 0 0;color:#71717a;font-size:13px">${t("email.paymentReceipt.support")}</p>`;
  const attachments = closing
    ? [
        {
          filename: closingDocumentFilename(closing.number).ascii,
          content: closing.pdf,
          contentType: "application/pdf",
        },
      ]
    : undefined;
  // Новому клиенту в письме ссылка завершения регистрации — в журнал без текста.
  return sendEmail(to, subject, localizedLayout(t, locale, heading, body, brand), attachments, { sensitive: isNewClient });
}

export type FeedbackType =
  | "bug"
  | "suggestion"
  | "partnership"
  | "support";

const FEEDBACK_TYPE_THEME: Record<
  FeedbackType,
  { label: string; color: string; bg: string; border: string }
> = {
  bug: { label: "Ошибка", color: "#dc2626", bg: "#fef2f2", border: "#fecaca" },
  suggestion: {
    label: "Улучшение",
    color: "#5566f6",
    bg: "#eef1ff",
    border: "#c7ccea",
  },
  // Предложение о партнёрстве — не баг и не пожелание по продукту, и
  // разбирает его не поддержка. Отдельная метка нужна, чтобы такие письма
  // не терялись среди «не работает кнопка».
  partnership: {
    label: "Сотрудничество",
    color: "#7a5cff",
    bg: "#f5f3ff",
    border: "#ddd6fe",
  },
  // Обращение из Telegram-бота: человек просто написал в поддержку.
  support: {
    label: "Поддержка",
    color: "#0f7a5a",
    bg: "#ecfdf5",
    border: "#b6e3d2",
  },
};

export async function sendFeedbackAdminEmail(params: {
  to: string;
  type: FeedbackType;
  message: string;
  userName?: string | null;
  userEmail?: string | null;
  organizationName?: string | null;
  phone?: string | null;
  submittedAt?: Date;
  /** Ссылки на вложения (абсолютные URL) — рендерятся списком в письме. */
  attachmentLinks?: Array<{ url: string; filename: string }>;
  /** Файлы, вкладываемые в само письмо (мелкие; крупные — только ссылкой). */
  attachments?: EmailAttachment[];
  /** Абсолютная ссылка на страницу, с которой отправлен репорт. */
  pageUrl?: string | null;
  /** Короткий номер тикета — тот же, что в письме автору. */
  ticket?: string | null;
  locale?: Locale;
}) {
  const {
    to,
    type,
    message,
    userName,
    userEmail,
    organizationName,
    phone,
    submittedAt,
  } = params;
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const theme = FEEDBACK_TYPE_THEME[type] ?? FEEDBACK_TYPE_THEME.suggestion;
  const typeLabel = t(`email.feedbackAdmin.type.${type}`);
  const typeColor = theme.color;
  const typeBg = theme.bg;
  const typeBorder = theme.border;
  const whenLabel = (submittedAt ?? new Date()).toLocaleString("ru-RU", {
    timeZone: "Europe/Moscow",
  });
  const subject = t("email.feedbackAdmin.subject", { feedbackType: typeLabel, sender: userName ?? userEmail ?? t("email.feedbackAdmin.anonymousSender") });

  const row = (label: string, value: string | null | undefined) =>
    value
      ? `<tr><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#71717a;font-size:13px;width:140px">${escapeHtml(label)}</td><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#18181b">${escapeHtml(value)}</td></tr>`
      : "";

  const attachmentsBlock =
    params.attachmentLinks && params.attachmentLinks.length > 0
      ? `<div style="margin:0 0 24px">
      <p style="margin:0 0 8px;font-size:12px;font-weight:600;letter-spacing:1.4px;text-transform:uppercase;color:#71717a">${t("email.feedbackAdmin.attachmentsLabel")}</p>
      ${params.attachmentLinks
        .map(
          (a) =>
            `<p style="margin:0 0 6px"><a href="${escapeHtml(a.url)}" style="color:#5566f6;text-decoration:underline;font-size:14px">${escapeHtml(a.filename)}</a></p>`
        )
        .join("")}
    </div>`
      : "";

  const body = `
    <div style="background:${typeBg};border:1px solid ${typeBorder};border-radius:8px;padding:20px;margin:0 0 24px">
      <p style="margin:0 0 8px;font-size:12px;font-weight:600;letter-spacing:1.4px;text-transform:uppercase;color:${typeColor}">${typeLabel}</p>
      <p style="margin:0;white-space:pre-wrap;color:#18181b;font-size:14px;line-height:1.55">${escapeHtml(message)}</p>
    </div>
    ${attachmentsBlock}
    <table style="width:100%;border-collapse:collapse;margin:0 0 24px">
      ${row(t("email.feedbackAdmin.ticketLabel"), params.ticket)}
      ${row(t("email.feedbackAdmin.senderLabel"), userName)}
      ${row(t("email.feedbackAdmin.emailLabel"), userEmail)}
      ${row(t("email.feedbackAdmin.organizationLabel"), organizationName)}
      ${row(t("email.feedbackAdmin.phoneLabel"), phone)}
      ${params.pageUrl ? `<tr><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#71717a;font-size:13px;width:140px">${t("email.feedbackAdmin.pageLabel")}</td><td style="padding:8px 0;border-bottom:1px solid #e4e4e7"><a href="${escapeHtml(params.pageUrl)}" style="color:#5566f6;word-break:break-all">${escapeHtml(params.pageUrl)}</a></td></tr>` : ""}
      <tr><td style="padding:8px 0;color:#71717a;font-size:13px">${t("email.feedbackAdmin.timeLabel")}</td><td style="padding:8px 0;color:#18181b">${escapeHtml(whenLabel)}</td></tr>
    </table>
    <a href="${APP_URL}/root/feedback" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${t("email.feedbackAdmin.openPanel")}</a>`;

  return sendEmail(
    to,
    subject,
    localizedLayout(t, locale, t("email.feedbackAdmin.layoutTitle", { feedbackType: typeLabel }), body),
    params.attachments
  );
}

/**
 * Подтверждение автору: обращение зарегистрировано, вот его номер.
 *
 * Без него человек отправлял форму в пустоту и через день писал ещё раз
 * «вы получили?». Номер тот же, что видит админ в Telegram и письме, —
 * по нему обращение находится в панели.
 */
export async function sendFeedbackReceivedEmail(params: {
  to: string;
  ticket: string;
  message: string;
  pageUrl?: string | null;
  attachmentsCount?: number;
  locale?: Locale;
}): Promise<boolean> {
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const subject = t("email.feedbackReceived.subject", { ticket: params.ticket });
  const page = params.pageUrl
    ? `<p style="margin:0 0 6px;font-size:13px;color:#71717a">${t("email.feedbackReceived.pageLabel")}: <a href="${escapeHtml(params.pageUrl)}" style="color:#5566f6;word-break:break-all">${escapeHtml(params.pageUrl)}</a></p>`
    : "";
  const files = params.attachmentsCount
    ? `<p style="margin:0;font-size:13px;color:#71717a">${escapeHtml(t("email.feedbackReceived.attachmentsLabel", { count: params.attachmentsCount }))}</p>`
    : "";
  const body = `
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.feedbackReceived.greeting")}</p>
    <p style="margin:0 0 20px;color:#3f3f46;line-height:1.6">${t("email.feedbackReceived.intro")}</p>
    <div style="background:#eef1ff;border:1px solid #c7ccea;border-radius:8px;padding:16px 20px;margin:0 0 20px">
      <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:1.4px;text-transform:uppercase;color:#3848c7">${t("email.feedbackReceived.ticketLabel")}</p>
      <p style="margin:0;font-size:22px;font-weight:700;letter-spacing:2px;color:#0b1024">${escapeHtml(params.ticket)}</p>
    </div>
    <div style="border-left:3px solid #e4e4e7;padding:0 0 0 14px;margin:0 0 24px">
      <p style="margin:0 0 6px;font-size:12px;color:#a1a1aa">${t("email.feedbackReceived.messageLabel")}</p>
      <p style="margin:0 0 10px;white-space:pre-wrap;color:#3f3f46;font-size:14px;line-height:1.5">${escapeHtml(params.message)}</p>
      ${page}${files}
    </div>
    <a href="${APP_URL}/dashboard" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${t("email.feedbackReceived.openWorkspace")}</a>
    <p style="margin:24px 0 0;color:#71717a;font-size:13px">${t("email.feedbackReceived.footer")}</p>`;
  return sendEmail(
    params.to,
    subject,
    localizedLayout(t, locale, t("email.feedbackReceived.layoutTitle"), body)
  );
}

/**
 * Ответ поддержки автору обращения.
 *
 * Раньше ответ жил только во внутреннем колокольчике — человек, который
 * написал с телефона и больше на сайт не заходил, его не видел. Письмо
 * цитирует исходное обращение, чтобы получатель понял, о чём речь.
 */
export async function sendFeedbackReplyEmail(params: {
  to: string; replyMessage: string; originalMessage: string; respondedByName?: string | null; locale?: Locale;
}): Promise<boolean> {
  const { to, replyMessage, originalMessage, respondedByName } = params;
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const subject = t("email.feedbackReply.subject");
  const intro = respondedByName
    ? t("email.feedbackReply.introWithName", { respondentName: escapeHtml(respondedByName) })
    : t("email.feedbackReply.intro");
  const body = `
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.feedbackReply.greeting")}</p>
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${intro}</p>
    <div style="background:#eef1ff;border:1px solid #c7ccea;border-radius:8px;padding:20px;margin:0 0 20px"><p style="margin:0;white-space:pre-wrap;color:#18181b;font-size:14px;line-height:1.55">${escapeHtml(replyMessage)}</p></div>
    <div style="border-left:3px solid #e4e4e7;padding:0 0 0 14px;margin:0 0 24px"><p style="margin:0 0 6px;font-size:12px;color:#a1a1aa">${t("email.feedbackReply.originalMessageLabel")}</p><p style="margin:0;white-space:pre-wrap;color:#71717a;font-size:13px;line-height:1.5">${escapeHtml(originalMessage)}</p></div>
    <a href="${APP_URL}/dashboard" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${t("email.feedbackReply.openWorkspace")}</a>
    <p style="margin:24px 0 0;color:#71717a;font-size:13px">${t("email.feedbackReply.footer")}</p>`;
  return sendEmail(to, subject, localizedLayout(t, locale, t("email.feedbackReply.layoutTitle"), body));
}
export async function sendPlatformAdminTestEmail(params: { to: string; triggeredBy: string; locale?: Locale }): Promise<boolean> {
  const { to, triggeredBy } = params;
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const subject = t("email.adminTest.subject");
  const when = new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" });
  const body = `
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.adminTest.body")}</p>
    <table style="width:100%;border-collapse:collapse;margin:0 0 24px">
      <tr><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#71717a;font-size:13px;width:140px">${t("email.adminTest.addressLabel")}</td><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#18181b">${escapeHtml(to)}</td></tr>
      <tr><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#71717a;font-size:13px">${t("email.adminTest.triggeredByLabel")}</td><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#18181b">${escapeHtml(triggeredBy)}</td></tr>
      <tr><td style="padding:8px 0;color:#71717a;font-size:13px">${t("email.adminTest.timeLabel")}</td><td style="padding:8px 0;color:#18181b">${escapeHtml(when)}</td></tr>
    </table>
    <p style="margin:0;color:#71717a;font-size:13px">${t("email.adminTest.diagnostics")}</p>`;
  return sendEmail(to, subject, localizedLayout(t, locale, t("email.adminTest.layoutTitle"), body));
}
export async function sendDeviationAlertEmail(params: {
  to: string; journalName: string; journalCode: string; deviationType: string; details: string; filledBy: string; organizationId?: string | null; locale?: Locale;
}) {
  const { to, journalName, journalCode, deviationType, details, filledBy, organizationId } = params;
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const brand = await emailBrandForOrganization(organizationId);
  const subject = t("email.alerts.deviation.subject", { deviationType, journalName });
  const when = new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" });
  const body = `
    <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:20px;margin:0 0 24px">
      <p style="margin:0 0 8px;font-size:16px;font-weight:700;color:#dc2626">${escapeHtml(deviationType)}</p>
      <p style="margin:0;color:#7f1d1d;font-size:14px;line-height:1.6">${escapeHtml(details)}</p>
    </div>
    <table style="width:100%;border-collapse:collapse;margin:0 0 24px">
      <tr><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#71717a;font-size:13px;width:140px">${t("email.alerts.deviation.journalLabel")}</td><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#18181b;font-weight:600">${escapeHtml(journalName)}</td></tr>
      <tr><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#71717a;font-size:13px">${t("email.alerts.deviation.recordedByLabel")}</td><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#18181b">${escapeHtml(filledBy)}</td></tr>
      <tr><td style="padding:8px 0;color:#71717a;font-size:13px">${t("email.alerts.deviation.timeLabel")}</td><td style="padding:8px 0;color:#18181b">${escapeHtml(when)}</td></tr>
    </table>
    <a href="${APP_URL}/journals/${encodeURIComponent(journalCode)}" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${t("email.alerts.deviation.openJournal")}</a>`;
  return sendEmail(to, subject, localizedLayout(t, locale, t("email.alerts.deviation.title"), body, brand));
}

export async function sendComplianceReminderEmail(params: {
  to: string; missingJournals: string[]; organizationName: string; organizationId?: string | null; locale?: Locale;
}) {
  const { to, missingJournals, organizationName, organizationId } = params;
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const brand = await emailBrandForOrganization(organizationId);
  const subject = t("email.alerts.compliance.subject", { organizationName });
  const listHtml = missingJournals.map((j) => `<li style="margin:0 0 4px;color:#18181b;font-size:14px">${escapeHtml(j)}</li>`).join("");
  const body = `
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.alerts.compliance.intro")}</p>
    <div style="background:#fefce8;border:1px solid #fde68a;border-radius:8px;padding:20px;margin:0 0 24px"><ul style="margin:0;padding:0 0 0 20px">${listHtml}</ul></div>
    <a href="${APP_URL}/journals" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${t("email.alerts.compliance.fillJournals")}</a>`;
  return sendEmail(to, subject, localizedLayout(t, locale, t("email.alerts.compliance.title"), body, brand));
}

export async function sendTemperatureAlertEmail(params: {
  to: string; equipmentName: string; temperature: number; tempMin: number | null; tempMax: number | null; areaName?: string; filledBy: string; organizationId?: string | null; locale?: Locale;
}) {
  const { to, equipmentName, temperature, tempMin, tempMax, areaName, filledBy, organizationId } = params;
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const brand = await emailBrandForOrganization(organizationId);
  const subject = t("email.alerts.temperature.subject", { equipmentName });
  const limits = tempMin != null && tempMax != null
    ? t("email.alerts.temperature.range.both", { minimum: tempMin, maximum: tempMax })
    : tempMin != null
      ? t("email.alerts.temperature.range.minimumOnly", { minimum: tempMin })
      : t("email.alerts.temperature.range.maximumOnly", { maximum: tempMax ?? 0 });
  const body = `
    <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:20px;margin:0 0 24px">
      <p style="margin:0 0 8px;font-size:16px;font-weight:700;color:#dc2626">${t("email.alerts.temperature.title")}</p>
      <p style="margin:0;color:#7f1d1d;font-size:14px;line-height:1.6">${t("email.alerts.temperature.description")}</p>
    </div>
    <table style="width:100%;border-collapse:collapse;margin:0 0 24px">
      <tr><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#71717a;font-size:13px;width:140px">${t("email.alerts.temperature.equipmentLabel")}</td><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#18181b;font-weight:600">${escapeHtml(equipmentName)}</td></tr>
      ${areaName ? `<tr><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#71717a;font-size:13px">${t("email.alerts.temperature.areaLabel")}</td><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#18181b">${escapeHtml(areaName)}</td></tr>` : ""}
      <tr><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#71717a;font-size:13px">${t("email.alerts.temperature.actualLabel")}</td><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#dc2626;font-weight:700;font-size:18px">${t("email.alerts.temperature.actualValue", { temperature })}</td></tr>
      <tr><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#71717a;font-size:13px">${t("email.alerts.temperature.allowedRangeLabel")}</td><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#18181b">${escapeHtml(limits)}</td></tr>
      <tr><td style="padding:8px 0;color:#71717a;font-size:13px">${t("email.alerts.temperature.recordedByLabel")}</td><td style="padding:8px 0;color:#18181b">${escapeHtml(filledBy)}</td></tr>
    </table>
    <a href="${APP_URL}/journals/temp_control" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${t("email.alerts.temperature.openJournal")}</a>`;
  return sendEmail(to, subject, localizedLayout(t, locale, t("email.alerts.temperature.title"), body, brand));
}
/**
 * Сотрудник просит выдать или сменить PIN для QR-журналов (2026-12-09):
 * письмо руководителям — вдобавок к колокольчику и Telegram. Telegram у
 * части руководителей не привязан или бот заблокирован, и запрос
 * оставался незамеченным, а сотрудник — без доступа к QR.
 */
export async function sendPinRequestEmail(params: {
  to: string; employeeName: string; kind: "issue" | "change"; organizationId?: string | null; locale?: Locale;
}) {
  const { to, employeeName, kind, organizationId } = params;
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const brand = await emailBrandForOrganization(organizationId);
  const action = kind === "change" ? t("email.alerts.pinRequest.change") : t("email.alerts.pinRequest.issue");
  const subject = t("email.alerts.pinRequest.subject", { employeeName, action });
  const when = new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" });
  const body = `
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${escapeHtml(t("email.alerts.pinRequest.intro", { employeeName, action }))}</p>
    <table style="width:100%;border-collapse:collapse;margin:0 0 24px">
      <tr><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#71717a;font-size:13px;width:140px">${t("email.alerts.pinRequest.employeeLabel")}</td><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#18181b;font-weight:600">${escapeHtml(employeeName)}</td></tr>
      <tr><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#71717a;font-size:13px">${t("email.alerts.pinRequest.requestLabel")}</td><td style="padding:8px 0;border-bottom:1px solid #e4e4e7;color:#18181b">${escapeHtml(action)}</td></tr>
      <tr><td style="padding:8px 0;color:#71717a;font-size:13px">${t("email.alerts.pinRequest.timeLabel")}</td><td style="padding:8px 0;color:#18181b">${escapeHtml(when)}</td></tr>
    </table>
    <a href="${APP_URL}/settings/users?pinRequests=1#pin-requests" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${t("email.alerts.pinRequest.open")}</a>`;
  return sendEmail(to, subject, localizedLayout(t, locale, t("email.alerts.pinRequest.title"), body, brand));
}
/**
 * Письмо со ссылками на скачанный с сайта шаблон журнала. Файл уже
 * скачался в браузере — письмо дублирует его, чтобы шаблон можно было
 * открыть с другого устройства или переслать. Ссылки подписаны и живут
 * `expiresDays` дней; адрес печатается и текстом — кнопки режут
 * некоторые почтовые клиенты.
 *
 * Сборка отделена от отправки ради тестов: письмо проверяется целиком,
 * без SMTP.
 */
export async function buildBlankDownloadEmail(params: {
  journalTitle: string;
  files: Array<{ label: string; url: string }>;
  pageUrl: string | null;
  registerUrl: string;
  expiresDays: number;
  locale?: Locale;
  /**
   * Кабинет уже создан галкой «Быстрая регистрация» — доступ ушёл отдельным
   * письмом, звать в регистрацию незачем: блок «можно не печатать» не нужен.
   */
  accountCreated?: boolean;
}): Promise<{ subject: string; html: string }> {
  const { journalTitle, files, pageUrl, registerUrl, expiresDays } = params;
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const subject = t("email.blankDownload.subject", { journalTitle });
  const [main, ...more] = files;
  const moreHtml = more.map((file) => `<p style="margin:12px 0 0;font-size:14px"><a href="${escapeHtml(file.url)}" style="color:#3848c7">${escapeHtml(file.label)}</a></p>`).join("");
  const pageHtml = pageUrl
    ? `<p style="margin:16px 0 0;color:#3f3f46;font-size:14px;line-height:1.6">${t("email.blankDownload.journalPageIntro")} <a href="${escapeHtml(pageUrl)}" style="color:#3848c7">${escapeHtml(pageUrl)}</a></p>`
    : "";
  const body = `
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.blankDownload.greeting")}</p>
    <p style="margin:0 0 20px;color:#3f3f46;line-height:1.6">${t("email.blankDownload.downloadNotice", { journalTitle: escapeHtml(journalTitle), expiresDays })}</p>
    ${main ? `<a href="${escapeHtml(main.url)}" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">${escapeHtml(main.label)}</a><p style="margin:12px 0 0;color:#a1a1aa;font-size:12px;line-height:1.5;word-break:break-all">${t("email.blankDownload.fallbackLinkNotice")} ${escapeHtml(main.url)}</p>` : ""}${moreHtml}${pageHtml}
    ${params.accountCreated ? "" : `<div style="background:#f5f6ff;border-radius:8px;padding:20px;margin:24px 0 0">
      <p style="margin:0 0 8px;font-size:14px;font-weight:600;color:#18181b">${t("email.blankDownload.paperlessTitle")}</p>
      <p style="margin:0 0 16px;color:#3f3f46;font-size:14px;line-height:1.6">${t("email.blankDownload.paperlessBody", { freeTier: t("email.blankDownload.freeTier", { count: TRIAL_DAYS }) })}</p>
      <a href="${escapeHtml(registerUrl)}" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:10px 20px;border-radius:8px;font-weight:600;font-size:14px">${t("email.blankDownload.startUsingAction")}</a>
    </div>`}
    <p style="margin:24px 0 0;font-size:12px;color:#a1a1aa;line-height:1.5">${t("email.blankDownload.disclaimer")}</p>`;
  return { subject, html: localizedLayout(t, locale, t("email.blankDownload.heading"), body) };
}
/**
 * Одно письмо через сутки после скачивания шаблона тем, кто так и не
 * зарегистрировался (спека conversion-pack-2026-11): как вести именно этот
 * журнал — подсказки, ссылка на образец и FAQ, предложение вести с телефона.
 * Письмо про скачанный файл, не рассылка: второго по тому же адресу нет.
 */
export async function buildBlankFollowupEmail(params: {
  journalTitle: string;
  tips: readonly string[];
  pageUrl: string;
  registerUrl: string;
  locale?: Locale;
}): Promise<{ subject: string; html: string }> {
  const locale = params.locale ?? "ru";
  const t = await translatorFor(locale);
  const subject = t("email.blankFollowup.subject", { journalTitle: params.journalTitle });
  const tips = params.tips.slice(0, 3);
  const body = `
    <p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${t("email.blankFollowup.greeting")}</p>
    <p style="margin:0 0 12px;color:#3f3f46;line-height:1.6">${t("email.blankFollowup.intro", { journalTitle: escapeHtml(params.journalTitle) })}</p>
    ${tips.length ? `<ul style="margin:0 0 16px;padding-left:20px;color:#3f3f46;line-height:1.6">${tips.map((tip) => `<li style="margin:0 0 6px">${escapeHtml(tip)}</li>`).join("")}</ul>` : ""}
    <p style="margin:0 0 20px;color:#3f3f46;font-size:14px;line-height:1.6">${t("email.blankFollowup.pageIntro")} <a href="${escapeHtml(params.pageUrl)}" style="color:#3848c7">${escapeHtml(params.pageUrl)}</a></p>
    <div style="background:#f5f6ff;border-radius:8px;padding:20px;margin:0 0 20px">
      <p style="margin:0 0 8px;font-size:14px;font-weight:600;color:#18181b">${t("email.blankFollowup.paperlessTitle")}</p>
      <p style="margin:0 0 16px;color:#3f3f46;font-size:14px;line-height:1.6">${t("email.blankFollowup.paperlessBody", { freeTier: t("email.blankDownload.freeTier", { count: TRIAL_DAYS }) })}</p>
      <a href="${escapeHtml(params.registerUrl)}" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:10px 20px;border-radius:8px;font-weight:600;font-size:14px">${t("email.blankFollowup.action")}</a>
    </div>
    <p style="margin:0 0 16px;color:#3f3f46;font-size:14px;line-height:1.6">${t("email.blankFollowup.help", { phone: escapeHtml(COMPANY_PHONES_LINE) })}</p>
    <p style="margin:24px 0 0;font-size:12px;color:#a1a1aa;line-height:1.5">${t("email.blankFollowup.disclaimer")}</p>`;
  return { subject, html: localizedLayout(t, locale, t("email.blankFollowup.heading"), body) };
}

export async function sendBlankFollowupEmail(
  params: Parameters<typeof buildBlankFollowupEmail>[0] & { to: string },
): Promise<boolean> {
  const { subject, html } = await buildBlankFollowupEmail(params);
  return sendEmail(params.to, subject, html);
}

export async function sendBlankDownloadEmail(
  params: Parameters<typeof buildBlankDownloadEmail>[0] & { to: string }
): Promise<boolean> {
  const { subject, html } = await buildBlankDownloadEmail(params);
  return sendEmail(params.to, subject, html);
}
