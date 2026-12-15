import { NextResponse } from "next/server";
import { checkCronSecret } from "@/lib/cron-auth";
import { runNightlyJournalVersions } from "@/lib/journal-versions.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Проход по всем организациям: снимки только изменившихся документов.
export const maxDuration = 600;

/**
 * GET/POST /api/cron/journal-versions (Authorization: Bearer $CRON_SECRET)
 *
 * Резервные копии журналов (2026-12-15): раз в ночь сохраняет версию
 * каждого документа, изменившегося с прошлой версии, и удаляет версии
 * старше 30 дней. Строку crontab ставит деплой —
 * `scripts/install-journal-versions-cron.sh` (02:17 по времени сервера).
 */
async function handle(request: Request) {
  const cronAuth = checkCronSecret(request);
  if (cronAuth) return cronAuth;
  const result = await runNightlyJournalVersions();
  return NextResponse.json({ ok: true, ...result });
}

export const GET = handle;
export const POST = handle;
