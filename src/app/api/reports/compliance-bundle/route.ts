import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { hasCapability } from "@/lib/permission-presets";
import { recordAuditLog } from "@/lib/audit-log";
import { getViewedPointId } from "@/lib/active-building";
import { ppkScopeForSession } from "@/lib/ppk/scope.server";
import { buildComplianceBundle, parseComplianceRange } from "@/lib/compliance-bundle.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * «Сводный отчёт за проверкой Роспотребнадзора» — single-click archive
 * of every journal document overlapping a date range. Inspector asks
 * «покажите всё за март» → manager taps once → gets a ZIP with every
 * journal's PDF + a manifest listing what's inside.
 *
 *   GET /api/reports/compliance-bundle?from=YYYY-MM-DD&to=YYYY-MM-DD
 *     (dates optional — defaults to the current calendar month)
 *
 * Auth: session + management role (owner/manager/head_chef/root).
 *
 * Состав и сборка — `lib/compliance-bundle.server.ts` (общие с «Пришла
 * проверка» на общем планшете). `format=pdf` — тот же состав одним файлом
 * с содержанием (2026-11-01).
 */
export async function GET(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return new Response(JSON.stringify({ error: "Не авторизован" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  // Заведующая тоже скачивает архив: проверяющий часто приходит, когда
  // она одна на месте («Пришла проверка», 2026-10-16).
  if (
    !hasFullWorkspaceAccess({
      role: session.user.role,
      isRoot: session.user.isRoot,
    }) &&
    !hasCapability(session.user, "tasks.verify")
  ) {
    return new Response(JSON.stringify({ error: "Это действие доступно руководителю" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  const organizationId = getActiveOrgId(session);
  const url = new URL(request.url);
  const format = url.searchParams.get("format") === "pdf" ? "pdf" : "zip";
  const range = parseComplianceRange(url.searchParams);
  if (!range.ok) {
    return new Response(JSON.stringify({ error: range.error }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Точка из шапки (2026-10-31): у руководителя точки и при выбранной точке —
  // только её документы и общие; «Вся организация» — все, у файла точка.
  const pointId = await getViewedPointId(session);
  const bundle = await buildComplianceBundle({
    organizationId,
    pointId,
    ppkScope: await ppkScopeForSession(session),
    from: range.from,
    to: range.to,
    format,
    preparedBy: session.user.name ?? "",
  });

  // В архиве персональные данные, а скачать его может и заведующая — пишем в журнал действий.
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  await recordAuditLog({
    request,
    session,
    organizationId,
    action: "reports.compliance-bundle",
    entity: "Organization",
    entityId: organizationId,
    details:
      format === "pdf"
        ? { from: ymd(range.from), to: ymd(range.to), included: bundle.included, failed: bundle.failed, format: "pdf", pages: bundle.pages }
        : { from: ymd(range.from), to: ymd(range.to), included: bundle.included, failed: bundle.failed },
  });

  return new Response(bundle.bytes, {
    status: 200,
    headers: {
      "Content-Type": bundle.contentType === "application/pdf" ? "application/pdf" : "application/zip",
      "Content-Disposition": `attachment; filename="${bundle.fileName}"`,
      "Content-Length": String(bundle.bytes.length),
      "X-Compliance-Included": String(bundle.included),
      "X-Compliance-Failed": String(bundle.failed),
    },
  });
}
