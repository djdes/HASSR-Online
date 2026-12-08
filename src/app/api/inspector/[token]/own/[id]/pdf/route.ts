import { buildDocumentOrgBlock } from "@/lib/document-org-block";
import {
  inspectorClientIp,
  inspectorLimitKey,
  inspectorPdfLimiter,
  inspectorViewerCookie,
  loadInspectorAccess,
  logInspectorEvent,
  readInspectorViewer,
} from "@/lib/inspector-access";
import { loadInspectorOwnJournal, loadInspectorOwnJournalRecords } from "@/lib/inspector-own-journals.server";
import { resolveInspectorPeriod } from "@/lib/inspector-qr";
import { ownJournalMonthFileResponse, ownJournalReaderWords } from "@/lib/own-journal-files.server";
import { scheduleWords } from "@/lib/own-journal-schedule-words.server";
import { monthKeyOf, parseMonthKey } from "@/lib/own-journal-sheet";
import { ownJournalFrequencyText } from "@/lib/own-journals.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PDF листа своего журнала для проверяющего: `?month=ГГГГ-ММ` и период
 * страницы (`?p=&from=&to=`, зажимается окном токена). В файле — записи месяца,
 * сделанные в этот период; у ссылки на точку — записи этой точки. Скрытый,
 * архивный, чужой журнал и журнал другой точки — 404.
 */
export async function GET(request: Request, ctx: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await ctx.params;
  const access = await loadInspectorAccess(token);
  if (access.status === "not_found") return new Response("Не найдено", { status: 404 });
  if (access.status !== "ok") return new Response("Доступ отозван или истёк", { status: 410 });
  const key = inspectorLimitKey(access.token.id, inspectorClientIp(request.headers));
  if (!inspectorPdfLimiter.consume(key)) return new Response("Слишком много запросов. Повторите через минуту.", { status: 429 });

  const url = new URL(request.url);
  const monthKey = url.searchParams.get("month") ?? "";
  if (!parseMonthKey(monthKey)) return new Response("Месяц — в виде ГГГГ-ММ", { status: 400 });
  const journal = await loadInspectorOwnJournal(access, id);
  if (!journal) return new Response("Не найдено", { status: 404 });

  const period = resolveInspectorPeriod({
    window: access.window,
    today: access.today,
    preset: url.searchParams.get("p") ?? (access.isQr ? null : "custom"),
    from: url.searchParams.get("from") ?? (access.isQr ? null : access.window.from),
    to: url.searchParams.get("to") ?? (access.isQr ? null : access.window.to),
  });
  const timeZone = access.org.timezone || "Europe/Moscow";
  const [records, words, frequency] = await Promise.all([
    loadInspectorOwnJournalRecords(access, journal.id, period.from, period.to),
    ownJournalReaderWords(),
    scheduleWords().then((daysWords) => ownJournalFrequencyText(access.token.organizationId, journal, daysWords)),
  ]);

  const viewer = readInspectorViewer(
    request.headers
      .get("cookie")
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${inspectorViewerCookie(access.token.id)}=`))
      ?.split("=")
      .slice(1)
      .join("="),
  );
  await logInspectorEvent({
    access,
    headers: request.headers,
    action: "inspector.download",
    viewer,
    details: { kind: "own_journal_pdf", journalId: journal.id, journal: journal.title, month: monthKey, from: period.from, to: period.to },
  });

  return ownJournalMonthFileResponse({
    format: "pdf",
    organizationName: buildDocumentOrgBlock({ org: access.org }).org.journalName,
    journal,
    records,
    monthKey,
    monthOpen: monthKey >= monthKeyOf(new Date(), timeZone),
    timeZone,
    frequency,
    words,
  });
}
