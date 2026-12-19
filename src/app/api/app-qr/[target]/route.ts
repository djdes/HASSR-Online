import { isLocale } from "@/i18n/locales";
import { appDownloadQrPayload, isAppDownloadQrTarget } from "@/lib/app-links";
import { brandQrSvg } from "@/lib/brand-qr";
import { resolveQrPosterOrigin } from "@/lib/qr-poster-origin";
import { decodeRouteParam } from "@/lib/route-param";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/app-qr/<rustore|apk|iphone>?locale=<язык> — фирменный QR WeSetup
 * (SVG) для окна «QR-код для скачивания» в блоке приложения
 * (`AppStoresTeaser`: подвал сайта и настройки уведомлений) и для страницы
 * установки на iPhone (`/iphone`, на компьютере). Картинка грузится, только
 * когда её показали, — в HTML страниц кода нет.
 *
 * Рисует только постоянные адреса (`appDownloadQrPayload`), это не открытый
 * генератор QR: другой адрес — 404. Язык меняет подпись «Отсканировать» на
 * плитке, а у iPhone — и язык инструкции в коде; неизвестный — русский.
 */
export async function GET(request: Request, { params }: { params: Promise<{ target: string }> }) {
  const { target } = await params;
  const name = decodeRouteParam(target);
  if (!isAppDownloadQrTarget(name)) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const requested = new URL(request.url).searchParams.get("locale");
  const locale = isLocale(requested) ? requested : "ru";
  // Публичный адрес сайта, а не внутренний localhost:3002 за nginx — как у остальных QR.
  const origin = resolveQrPosterOrigin({
    configured: process.env.NEXTAUTH_URL ?? null,
    production: process.env.NODE_ENV === "production",
  });
  const svg = await brandQrSvg(appDownloadQrPayload(name, origin, locale), { locale });
  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      // Код зависит только от постоянного адреса и языка — сутки в кэше браузера.
      "Cache-Control": "public, max-age=86400",
      // SVG открывают и напрямую: ни скриптов, ни внешних ресурсов.
      "Content-Security-Policy": "default-src 'none'",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
