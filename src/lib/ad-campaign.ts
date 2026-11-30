export const AD_CAMPAIGN_ID = "akciya_setup10";
export const AD_VISIT_ENTITY = "AdCampaignVisit";
export const AD_CAMPAIGN_ERID = "sKjnGhcf5iyz4yJ3P5kFicuGJe9X3kdfF8JHMV7Yq6Tsw8o";
export const AD_CAMPAIGN_CURRENT_ERID = "F7NfYUJJzpz1gsPNLRfm";
// Keep the original distributed link and its attribution history valid.
export const AD_CAMPAIGN_ERIDS: readonly string[] = [AD_CAMPAIGN_ERID, AD_CAMPAIGN_CURRENT_ERID];
export const AD_CAMPAIGN_COOKIE = "wesetup.ad-campaign";
export const AD_CAMPAIGN_MAX_AGE = 180 * 24 * 60 * 60;
/** Welcome bonus credited immediately upon registration from the /akciya ad campaign. */
export const AD_SIGNUP_BONUS_RUB = 10_000;
export const AD_CAMPAIGN_CURRENT_URL = `https://wesetup.ru/akciya?erid=${AD_CAMPAIGN_CURRENT_ERID}`;
export const AD_CAMPAIGN_CREATIVE_IMAGE_URL = "/uploads/ads/wesetup-20261126-30.png";
export const AD_CAMPAIGN_ORD_CREATIVE_ID = "p30";
export const AD_CAMPAIGN_ORD_ERIR_ID = "c-B6qk-p30";

export const AD_CAMPAIGN_POST_MARKDOWN = [
  "📋 **Электронные журналы для всех**",
  "",
  "**СЕТАП — это:**",
  "✓ Работа по QR и без интернета",
  "✓ Автоматизация контрольных точек",
  "✓ Электронная программа производственного контроля",
  "✓ Консалтинг",
  "✓ Успешное прохождение аудитов сетей и проверок РОСПОТРЕБНАДЗОРА",
  "",
  "> 📱 **Для сотрудника** — сканирует QR, проходит короткий опрос, и система сама заполняет журнал.",
  "> 🔍 **Для проверяющего** — по QR мгновенный просмотр всех журналов и необходимых документов.",
  "",
  "🎁 **14 дней бесплатно**, далее — *1 журнал и 1 сотрудник навсегда*.",
  "",
  "🔥 **Предложение для этого чата:** при регистрации по ссылке ниже — **10 000 ₽** на счёт вашего аккаунта сразу после регистрации.",
  "",
  `👉 [**Перейти на сайт**](${AD_CAMPAIGN_CURRENT_URL})`,
].join("\n");

export const AD_CAMPAIGN_POST_HTML = [
  "📋 <b>Электронные журналы для всех</b>",
  "",
  "<b>СЕТАП — это:</b>",
  "✓ Работа по QR и без интернета",
  "✓ Автоматизация контрольных точек",
  "✓ Электронная программа производственного контроля",
  "✓ Консалтинг",
  "✓ Успешное прохождение аудитов сетей и проверок РОСПОТРЕБНАДЗОРА",
  "",
  "<blockquote>📱 <b>Для сотрудника</b> — сканирует QR, проходит короткий опрос, и система сама заполняет журнал.",
  "🔍 <b>Для проверяющего</b> — по QR мгновенный просмотр всех журналов и необходимых документов.</blockquote>",
  "",
  "🎁 <b>14 дней бесплатно</b>, далее — <i>1 журнал и 1 сотрудник навсегда</i>.",
  "",
  "🔥 <b>Предложение для этого чата:</b> при регистрации по ссылке ниже — <b>10 000 ₽</b> на счёт вашего аккаунта сразу после регистрации.",
  "",
  `👉 <a href="${AD_CAMPAIGN_CURRENT_URL}"><b>Перейти на сайт</b></a>`,
].join("\n");

export type AdAttribution = { id: string; visitorId: string };

export function readAdAttribution(raw: unknown): AdAttribution | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  return value.id === AD_CAMPAIGN_ID && typeof value.visitorId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.visitorId)
    ? { id: AD_CAMPAIGN_ID, visitorId: value.visitorId } : null;
}

/** Count document navigations, not link previews, RSC fetches or prefetches. */
export function isAdCampaignNavigation(request: { method: string; url: string; headers: { get(name: string): string | null } }): boolean {
  const url = new URL(request.url);
  if (request.method !== "GET" || url.pathname !== "/akciya" || !AD_CAMPAIGN_ERIDS.includes(url.searchParams.get("erid") ?? "")) return false;
  if (request.headers.get("rsc") === "1" || request.headers.get("next-router-prefetch") || /prefetch/i.test(`${request.headers.get("purpose") ?? ""} ${request.headers.get("sec-purpose") ?? ""}`)) return false;
  const destination = request.headers.get("sec-fetch-dest");
  if (destination && destination !== "document") return false;
  const ua = request.headers.get("user-agent") ?? "";
  return !!ua && !/bot|crawler|spider|preview|facebookexternalhit|whatsapp|curl|wget|headless/i.test(ua);
}
