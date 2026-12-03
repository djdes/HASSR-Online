import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { recordAuditLog } from "@/lib/audit-log";
import { isControlGroupMember } from "@/lib/permission-presets";
import { COMPANY_ONLY_API_ERROR, isPointScoped } from "@/lib/point-scope";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { saveOrgJournalSetting } from "@/lib/org-journal-settings";
import { orgLockedResponse } from "@/lib/org-trial.server";
import {
  COLD_SENSOR_JOURNAL_CODE,
  canEnableColdSensorAutoFill,
} from "@/lib/cold-sensor-autofill";
import { getColdSensorAutoFillStatus } from "@/lib/cold-sensor-autofill.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  enabled: z.boolean(),
});

export async function GET() {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const organizationId = getActiveOrgId(auth.session);
  const status = await getColdSensorAutoFillStatus(organizationId, {
    pointScope: auth.session.user.pointScope,
  });
  return NextResponse.json(
    {
      enabled: status.enabled,
      fillMode: status.fillMode,
      connectedDevices: status.connectedDevices,
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}

export async function PUT(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const session = auth.session;

  if (!hasFullWorkspaceAccess(session.user) || isControlGroupMember(session.user)) {
    return NextResponse.json(
      { error: "Это действие доступно руководителю" },
      { status: 403 }
    );
  }
  if (isPointScoped(session.user)) {
    return NextResponse.json({ error: COMPANY_ONLY_API_ERROR }, { status: 403 });
  }

  const organizationId = getActiveOrgId(session);
  const locked = await orgLockedResponse(organizationId);
  if (locked) return locked;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Некорректные данные" }, { status: 400 });
  }

  const status = await getColdSensorAutoFillStatus(organizationId);
  if (!status.templateId) {
    return NextResponse.json({ error: "Журнал не найден" }, { status: 404 });
  }

  const check = canEnableColdSensorAutoFill({
    enabled: parsed.data.enabled,
    connectedDeviceCount: status.connectedDevices.length,
  });
  if (!check.ok) {
    return NextResponse.json(
      { error: check.error, code: check.code },
      { status: 400 }
    );
  }

  const nextFillMode = parsed.data.enabled ? "sensor" : "per-employee";
  await saveOrgJournalSetting(organizationId, status.templateId, {
    fillMode: nextFillMode,
  });

  await recordAuditLog({
    request,
    session,
    organizationId,
    action: "journal.sensor_autofill_update",
    entity: "journal_template",
    entityId: status.templateId,
    details: {
      journalCode: COLD_SENSOR_JOURNAL_CODE,
      beforeFillMode: status.fillMode,
      afterFillMode: nextFillMode,
      enabled: parsed.data.enabled,
      connectedDeviceCount: status.connectedDevices.length,
    },
  });

  return NextResponse.json({
    ok: true,
    enabled: parsed.data.enabled,
    fillMode: nextFillMode,
    connectedDevices: status.connectedDevices,
  });
}
