import { NextResponse } from "next/server";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { hasCapability } from "@/lib/permission-presets";
import { db } from "@/lib/db";
import { freezeLegacyPositionJournalModes, resetOrganizationJournalAcl } from "@/lib/position-journals.server";
import { computePresetAssignments } from "@/lib/journal-responsible-presets";
import { cascadeResponsibleToActiveDocuments } from "@/lib/journal-responsibles-cascade";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/settings/journal-responsibles/apply-presets
 *
 * Один клик: применяет умные пресеты — для каждого журнала кладёт
 * подходящие должности (например, «Уборка → уборщикам», «Температура
 * → поварам»). Существующие назначения в журналах из пресета
 * ПЕРЕЗАПИСЫВАЮТСЯ. Журналы, не покрытые ни одним пресетом, остаются
 * как есть.
 *
 * Дополнительно для каждого затронутого журнала каскадно ставит
 * responsibleUserId на ВСЕХ активных документах — выбираем первого
 * подходящего сотрудника (alphabetical) из назначенных должностей.
 * Это даёт «всё сразу же заполнено в документе» эффект.
 *
 * Возвращает summary: сколько журналов и сколько документов обновлено.
 */
export async function POST() {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const session = auth.session;
  if (!hasCapability(session.user, "admin.full")) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }

  const organizationId = getActiveOrgId(session);

  const positions = await db.jobPosition.findMany({
    where: { organizationId },
    select: { id: true, name: true },
  });

  if (positions.length === 0) {
    return NextResponse.json(
      {
        error:
          "В организации нет должностей. Создайте сотрудников и должности, " +
          "а потом примените умный подбор.",
      },
      { status: 400 }
    );
  }

  const assignments = computePresetAssignments(positions);
  if (assignments.size === 0) {
    return NextResponse.json({
      ok: true,
      journalsUpdated: 0,
      documentsUpdated: 0,
      message:
        "Умный подбор не нашёл подходящих должностей (например, нет " +
        "«уборщицы», «повара» и т. д.). Переименуйте должности или " +
        "назначьте ответственных вручную.",
    });
  }

  const codes = [...assignments.keys()];
  const templates = await db.journalTemplate.findMany({
    where: { code: { in: codes } },
    select: { id: true, code: true },
  });
  const idByCode = new Map(templates.map((t) => [t.code, t.id]));

  // Старые должности — с явным флагом: новые строки не превратят «все
  // журналы» их людей в «только эти журналы» (2026-12-16).
  await freezeLegacyPositionJournalModes(organizationId);
  let journalsUpdated = 0;
  let documentsUpdated = 0;
  let rowsWritten = false;
  try {
    for (const [code, positionIds] of assignments.entries()) {
      const templateId = idByCode.get(code);
      if (!templateId) continue;
      await db.$transaction([
        db.jobPositionJournalAccess.deleteMany({
          where: { templateId, organizationId },
        }),
        db.jobPositionJournalAccess.createMany({
          data: [...positionIds].map((jobPositionId) => ({
            templateId,
            organizationId,
            jobPositionId,
          })),
        }),
      ]);
      rowsWritten = true;
      const cascade = await cascadeResponsibleToActiveDocuments({
        organizationId,
        templateId,
        journalCode: code,
        positionIds: [...positionIds],
        slotUsers: undefined,
      });
      documentsUpdated += cascade.documentsUpdated;
      journalsUpdated += 1;
    }
  } finally {
    // Журналы людей по должностям поменялись — сразу, без минуты кэша, даже
    // если раскладка по документам упала на середине.
    if (rowsWritten) await resetOrganizationJournalAcl(organizationId);
  }

  return NextResponse.json({
    ok: true,
    journalsUpdated,
    documentsUpdated,
  });
}
