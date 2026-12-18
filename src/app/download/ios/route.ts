import { resolveRequestLocale } from "@/i18n/site-locale";
import { iphoneInstallHref } from "@/lib/iphone-install";
import { relativeRedirect } from "@/lib/relative-redirect";

export const dynamic = "force-dynamic";

/**
 * GET /download/ios — постоянная ссылка «WeSetup для iPhone», пара
 * `/download/android`. Приложения в App Store нет: ведёт на инструкцию
 * установки с сайта на экран «Домой» (`/iphone`) на языке посетителя.
 * Язык берётся из его куки, поэтому ответ не кэшируется ни здесь, ни в
 * `proxy.ts` (`/download/ios` — в `NON_CACHEABLE_PUBLIC_PREFIXES`).
 */
export function GET(request: Request) {
  const response = relativeRedirect(iphoneInstallHref(resolveRequestLocale(request)));
  response.headers.set("Cache-Control", "no-store");
  return response;
}
