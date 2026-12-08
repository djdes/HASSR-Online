import { NextResponse } from "next/server";
import { getLocale } from "next-intl/server";
import { isLocale } from "@/i18n/locales";
import { brandQrPngDataUrl } from "@/lib/brand-qr";
import { ownJournalFillUrl, ownJournalTelegramUrl } from "@/lib/own-journal-links";
import { OWN_JOURNAL_NOT_FOUND, loadOwnJournal, requireOwnJournalAccess } from "@/lib/own-journals.server";
import { publicBaseUrl } from "@/lib/public-api/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/journals/own/[id]/qr — коды журнала для окна «QR-код»: адрес страницы
 * с окном записи и, когда настроен бот, ссылка «Открыть в Telegram». Картинки
 * строит общий помощник QR сайта. Только тем, кто ведёт журналы.
 */
export async function GET(_request: Request, ctx: Ctx) {
  const auth = await requireOwnJournalAccess("manage", { source: "own-journals:qr" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const journal = await loadOwnJournal(auth.session, auth.organizationId, id);
  if (!journal) return NextResponse.json({ error: OWN_JOURNAL_NOT_FOUND }, { status: 404 });

  const asked = await getLocale();
  const locale = isLocale(asked) ? asked : "ru";
  const siteUrl = ownJournalFillUrl(publicBaseUrl(), journal.id);
  const telegramUrl = ownJournalTelegramUrl(process.env.TELEGRAM_BOT_USERNAME, journal.id);
  const [site, telegram] = await Promise.all([
    brandQrPngDataUrl(siteUrl, { width: 640, locale }),
    telegramUrl ? brandQrPngDataUrl(telegramUrl, { width: 640, locale }) : null,
  ]);
  return NextResponse.json(
    {
      site: { url: siteUrl, png: site },
      telegram: telegramUrl && telegram ? { url: telegramUrl, png: telegram } : null,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
