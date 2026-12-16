import { NextResponse, type NextRequest } from "next/server";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { db } from "@/lib/db";
import { invalidateJournalAcl } from "@/lib/journal-acl";
import { POSITION_JOURNALS_REQUIRED_ERROR, positionJournalsRequest } from "@/lib/position-journals";
import { applyPositionJournals, loadPositionJournalCodes } from "@/lib/position-journals.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PUT /api/settings/positions/<positionId>/journals
 *
 * Body: { templateCodes?: string[]; journalsAuto?: boolean }
 *
 * Перезаписывает белый список журналов, разрешённых данной должности
 * (`JobPositionJournalAccess` rows для этой `jobPositionId` в текущей
 * орге). Симметрично к
 * `/api/settings/journals/[code]/distribution` — там перезаписывается
 * со стороны template, тут со стороны position. Один и тот же набор
 * строк, разный угол редактирования.
 *
 * С 2026-12-15 непустой набор сразу получают люди должности — ровно эти
 * журналы (`position-journals.server.ts`), как при сохранении окна
 * должности. С 2026-12-16 `journalsAuto: true` — «Автоматически»: все
 * журналы, строки должности остаются (по ним раздаются задачи). Пустой
 * набор без «Автоматически» не сохраняется (`journals-required`).
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ positionId: string }> }
) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const session = auth.session;
  if (!hasFullWorkspaceAccess(session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }

  const { positionId } = await params;
  const organizationId = getActiveOrgId(session);

  const position = await db.jobPosition.findFirst({
    where: { id: positionId, organizationId },
    select: { id: true },
  });
  if (!position) {
    return NextResponse.json(
      { error: "Должность не найдена" },
      { status: 404 }
    );
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const codesRaw = (body as { templateCodes?: unknown }).templateCodes;
  const autoRaw = (body as { journalsAuto?: unknown }).journalsAuto;
  const codes = Array.isArray(codesRaw)
    ? [
        ...new Set(
          codesRaw
            .filter((c: unknown): c is string => typeof c === "string")
            .map((code) => code.trim())
            .filter(Boolean)
        ),
      ]
    : undefined;
  const currentCodes = (await loadPositionJournalCodes(organizationId, db, positionId)).get(positionId) ?? [];
  const journals = positionJournalsRequest({
    journalsAuto: typeof autoRaw === "boolean" ? autoRaw : undefined,
    codes,
    currentCodes,
  });
  if (journals.action === "required" || journals.action === "none") {
    return NextResponse.json({ error: POSITION_JOURNALS_REQUIRED_ERROR, code: "journals-required" }, { status: 400 });
  }
  const result = await db.$transaction((tx) =>
    applyPositionJournals({ organizationId, positionId, request: journals }, tx)
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: `Шаблоны не найдены: ${result.missing.join(", ")}` },
      { status: 400 }
    );
  }
  for (const userId of result.userIds) invalidateJournalAcl(userId);

  return NextResponse.json({
    ok: true,
    count: result.journalCodes.length,
    updatedPeople: result.userIds.length,
    journalsAuto: result.journalsAuto,
    journalCodes: result.journalCodes,
  });
}
