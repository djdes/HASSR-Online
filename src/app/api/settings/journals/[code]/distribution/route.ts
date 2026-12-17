import { NextResponse, type NextRequest } from "next/server";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { COMPANY_ONLY_API_ERROR, isPointScoped } from "@/lib/point-scope";
import { db } from "@/lib/db";
import { freezeLegacyPositionJournalModes, resetOrganizationJournalAcl } from "@/lib/position-journals.server";
import { FILL_MODES, type FillMode } from "@/lib/journal-routing";
import {
  COLD_SENSOR_JOURNAL_CODE,
  canEnableColdSensorAutoFill,
} from "@/lib/cold-sensor-autofill";
import { getColdSensorAutoFillStatus } from "@/lib/cold-sensor-autofill.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PUT /api/settings/journals/<code>/distribution
 *
 * Body:
 *   fillMode: "per-employee" | "single" | "sensor"
 *   defaultAssigneeId: string | null   // только для single, иначе null
 *   allowedPositionIds: string[]       // [] = разрешено всем должностям
 *
 * Management-only. Сохраняет fillMode, defaultAssigneeId и бонус в
 * настройку журнала текущей организации (`OrganizationJournalSetting`)
 * и ПЕРЕЗАПИСЫВАЕТ JobPositionJournalAccess для неё же.
 *
 * До 2026-11-01 эти поля писались в `JournalTemplate`, общий для всех
 * организаций: правка одного клиента меняла распределение и бонусы у всех.
 * Шаблон теперь — только платформенный дефолт.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const session = auth.session;
  if (!hasFullWorkspaceAccess(session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  // «Распределение» — на всю организацию: режим, исполнитель любой точки и
  // доступ должностей (аудит 2026-11-01). Руководителю точки — нет.
  if (isPointScoped(session.user)) {
    return NextResponse.json({ error: COMPANY_ONLY_API_ERROR }, { status: 403 });
  }

  const { code } = await params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const fillMode = body.fillMode as unknown;
  if (
    typeof fillMode !== "string" ||
    !(FILL_MODES as readonly string[]).includes(fillMode)
  ) {
    return NextResponse.json(
      { error: `fillMode должен быть одним из ${FILL_MODES.join(", ")}` },
      { status: 400 }
    );
  }

  const defaultAssigneeId =
    typeof body.defaultAssigneeId === "string" && body.defaultAssigneeId
      ? body.defaultAssigneeId
      : null;

  const allowedPositionIds: string[] = Array.isArray(body.allowedPositionIds)
    ? body.allowedPositionIds.filter(
        (id: unknown): id is string => typeof id === "string" && id.length > 0
      )
    : [];

  const bonusAmountKopecks =
    typeof body.bonusAmountKopecks === "number" &&
    Number.isFinite(body.bonusAmountKopecks) &&
    body.bonusAmountKopecks >= 0
      ? Math.floor(body.bonusAmountKopecks)
      : 0;

  const organizationId = getActiveOrgId(session);

  const template = await db.journalTemplate.findUnique({
    where: { code },
    select: { id: true },
  });
  if (!template) {
    return NextResponse.json({ error: "Журнал не найден" }, { status: 404 });
  }

  if (code === COLD_SENSOR_JOURNAL_CODE && fillMode === "sensor") {
    const sensorStatus = await getColdSensorAutoFillStatus(organizationId);
    const sensorCheck = canEnableColdSensorAutoFill({
      enabled: true,
      connectedDeviceCount: sensorStatus.connectedDevices.length,
    });
    if (!sensorCheck.ok) {
      return NextResponse.json(
        { error: sensorCheck.error, code: sensorCheck.code },
        { status: 400 }
      );
    }
  }

  // Проверяем что defaultAssigneeId — это пользователь текущей орги.
  if (defaultAssigneeId) {
    const user = await db.user.findFirst({
      where: { id: defaultAssigneeId, organizationId },
      select: { id: true },
    });
    if (!user) {
      return NextResponse.json(
        { error: "defaultAssigneeId не принадлежит организации" },
        { status: 400 }
      );
    }
  }

  // Проверяем что все position-id — это позиции текущей орги.
  if (allowedPositionIds.length > 0) {
    const positions = await db.jobPosition.findMany({
      where: { id: { in: allowedPositionIds }, organizationId },
      select: { id: true },
    });
    if (positions.length !== allowedPositionIds.length) {
      return NextResponse.json(
        { error: "Некоторые должности не принадлежат организации" },
        { status: 400 }
      );
    }
  }

  // Старые должности — с явным флагом, иначе новая строка превратила бы
  // «все журналы» их людей в «только этот журнал» (2026-12-16).
  await freezeLegacyPositionJournalModes(organizationId);
  await db.$transaction([
    db.organizationJournalSetting.upsert({
      where: { organizationId_templateId: { organizationId, templateId: template.id } },
      create: {
        organizationId,
        templateId: template.id,
        fillMode: fillMode as FillMode,
        defaultAssigneeId,
        bonusAmountKopecks,
      },
      update: {
        fillMode: fillMode as FillMode,
        defaultAssigneeId,
        bonusAmountKopecks,
      },
    }),
    db.jobPositionJournalAccess.deleteMany({
      where: { templateId: template.id, organizationId },
    }),
    ...(allowedPositionIds.length > 0
      ? [
          db.jobPositionJournalAccess.createMany({
            data: allowedPositionIds.map((jobPositionId) => ({
              templateId: template.id,
              organizationId,
              jobPositionId,
            })),
          }),
        ]
      : []),
  ]);
  // Журналы людей по должностям поменялись — сразу, без минуты кэша.
  await resetOrganizationJournalAcl(organizationId);

  return NextResponse.json({ ok: true });
}
