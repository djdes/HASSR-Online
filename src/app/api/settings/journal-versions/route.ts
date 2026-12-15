import { NextResponse } from "next/server";
import { getLocale } from "next-intl/server";
import { requireApiAuth } from "@/lib/auth-helpers";
import { isLocale } from "@/i18n/locales";
import { journalVersionsGuard } from "@/lib/journal-versions-guard.server";
import { listJournalVersions, snapshotChangedDocuments } from "@/lib/journal-versions.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Резервные копии журналов (2026-12-15).
 * GET ?document=&deleted=1&q=&before=ISO — версии, свежие сверху.
 * POST { action: "snapshot" } — сохранить копию изменившихся документов сейчас.
 */
export async function GET(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const guard = await journalVersionsGuard(auth.session);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const params = new URL(request.url).searchParams;
  const beforeParam = params.get("before");
  const before = beforeParam ? new Date(beforeParam) : null;
  const locale = await getLocale();
  const result = await listJournalVersions({
    organizationId: guard.organizationId,
    locale: isLocale(locale) ? locale : "ru",
    visibleWhere: guard.visibleWhere,
    documentId: params.get("document")?.slice(0, 64) || null,
    deletedOnly: params.get("deleted") === "1",
    query: params.get("q")?.slice(0, 100) ?? null,
    before: before && !Number.isNaN(before.getTime()) ? before : null,
  });
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const guard = await journalVersionsGuard(auth.session);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  if (body?.action !== "snapshot") return NextResponse.json({ error: "Неизвестное действие" }, { status: 400 });
  const result = await snapshotChangedDocuments({
    organizationId: guard.organizationId,
    reason: "manual",
    actor: guard.actor,
    canSee: guard.canSee,
  });
  return NextResponse.json(result);
}
