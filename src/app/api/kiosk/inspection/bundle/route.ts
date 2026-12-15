import { db } from "@/lib/db";
import { recordAuditLog } from "@/lib/audit-log";
import { buildComplianceBundle, parseComplianceRange } from "@/lib/compliance-bundle.server";
import { inspectorClientIp, inspectorLimitKey, inspectorPdfLimiter, loadInspectorAccess } from "@/lib/inspector-access";
import { KIOSK_INSPECTION_LABEL_PREFIX } from "@/lib/kiosk-inspection";
import { resolveKioskContext } from "@/lib/kiosk-context";
import { ppkScopeForPoint } from "@/lib/ppk/scope.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json" } });
}

/**
 * GET /api/kiosk/inspection/bundle?t=<ссылка>&from=&to=&format=zip|pdf —
 * «Пришла проверка» на общем планшете, шаг «Отдайте документы» (2026-12-15):
 * тот же архив журналов, что на сайте (`lib/compliance-bundle.server.ts`).
 *
 * Доступ — два ключа сразу: кука привязанного планшета и ссылка проверяющего,
 * которую этот планшет выдал после ПИН руководителя или заведующей (живёт
 * сутки). Архив — по объекту этой ссылки и его общим журналам.
 */
export async function GET(request: Request) {
  const ctx = await resolveKioskContext();
  if (!ctx) return json(401, "Планшет не привязан");

  const url = new URL(request.url);
  const access = await loadInspectorAccess(url.searchParams.get("t") ?? "");
  if (access.status === "not_found") return json(404, "Доступ не найден — откройте его заново по ПИН");
  if (access.status !== "ok") return json(410, "Доступ истёк — откройте его заново по ПИН");
  const deviceIds = ctx.device.buildingIds;
  const sameDevice =
    access.token.organizationId === ctx.device.organizationId &&
    (access.token.label ?? "").startsWith(KIOSK_INSPECTION_LABEL_PREFIX) &&
    (deviceIds.length === 0 ? access.token.buildingId === null : deviceIds.includes(access.token.buildingId ?? ""));
  if (!sameDevice) return json(403, "Доступ выдан не этим планшетом");

  if (!inspectorPdfLimiter.consume(inspectorLimitKey(access.token.id, inspectorClientIp(request.headers)))) {
    return json(429, "Слишком много запросов. Повторите через минуту.");
  }
  const format = url.searchParams.get("format") === "pdf" ? "pdf" : "zip";
  const range = parseComplianceRange(url.searchParams);
  if (!range.ok) return json(400, range.error);

  const organizationId = ctx.device.organizationId;
  const pointId = access.token.buildingId;
  // Кто открыл доступ по ПИН — на обложке архива и в журнале действий.
  const token = await db.inspectorToken.findUnique({ where: { id: access.token.id }, select: { createdById: true } });
  const issuer = token?.createdById
    ? await db.user.findFirst({ where: { id: token.createdById, organizationId }, select: { id: true, name: true } })
    : null;
  const bundle = await buildComplianceBundle({
    organizationId,
    pointId,
    ppkScope: await ppkScopeForPoint(organizationId, pointId),
    from: range.from,
    to: range.to,
    format,
    preparedBy: issuer?.name ?? ctx.device.label,
  });

  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  await recordAuditLog({
    request,
    session: issuer ? { user: { id: issuer.id, name: issuer.name } } : null,
    organizationId,
    action: "kiosk.inspection.bundle",
    entity: "InspectorToken",
    entityId: access.token.id,
    details: { deviceId: ctx.device.id, buildingId: pointId, from: ymd(range.from), to: ymd(range.to), format, included: bundle.included, failed: bundle.failed },
  });

  return new Response(bundle.bytes, {
    status: 200,
    headers: {
      "Content-Type": bundle.contentType,
      "Content-Disposition": `attachment; filename="${bundle.fileName}"`,
      "Content-Length": String(bundle.bytes.length),
      "Cache-Control": "no-store",
      "X-Compliance-Included": String(bundle.included),
      "X-Compliance-Failed": String(bundle.failed),
    },
  });
}
