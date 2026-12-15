import { NextResponse } from "next/server";
import { getLocale } from "next-intl/server";
import { requireApiAuth } from "@/lib/auth-helpers";
import { isLocale } from "@/i18n/locales";
import { journalVersionsGuard } from "@/lib/journal-versions-guard.server";
import { getJournalVersionDetail } from "@/lib/journal-versions.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Версия документа и что изменилось с неё — для окна «Посмотреть». */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const guard = await journalVersionsGuard(auth.session);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const { id } = await params;
  const locale = await getLocale();
  const detail = await getJournalVersionDetail({
    organizationId: guard.organizationId,
    versionId: id,
    locale: isLocale(locale) ? locale : "ru",
    canSee: guard.canSee,
  });
  if (!detail) return NextResponse.json({ error: "Версия не найдена" }, { status: 404 });
  return NextResponse.json(detail, { headers: { "Cache-Control": "no-store" } });
}
