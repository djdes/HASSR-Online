import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth-helpers";
import { journalVersionsGuard } from "@/lib/journal-versions-guard.server";
import { restoreJournalVersion } from "@/lib/journal-versions.server";
import { orgLockedResponse } from "@/lib/org-trial.server";
import { journalRestoreRateLimiter } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Восстановить документ из версии. Тело: `{ keepNewer?: boolean }` (по
 * умолчанию true — ячейки, появившиеся после версии, остаются). Текущее
 * состояние сохраняется версией «Перед восстановлением».
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const guard = await journalVersionsGuard(auth.session);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  // Организация закрыта после пробного периода — журналы в ней не ведутся.
  const locked = await orgLockedResponse(guard.organizationId);
  if (locked) return locked;
  const key = `journal-restore:${guard.organizationId}:${guard.actor.id}`;
  if (!journalRestoreRateLimiter.consume(key)) {
    return NextResponse.json({ error: "Слишком много восстановлений подряд — подождите немного" }, { status: 429 });
  }
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { keepNewer?: unknown } | null;
  const result = await restoreJournalVersion({
    organizationId: guard.organizationId,
    versionId: id,
    actor: guard.actor,
    keepNewer: body?.keepNewer !== false,
    canSee: guard.canSee,
  });
  if (!result.ok) {
    const status = result.code === "notFound" ? 404 : result.code === "templateMissing" ? 409 : 500;
    return NextResponse.json({ error: result.error, code: result.code }, { status });
  }
  return NextResponse.json(result);
}
