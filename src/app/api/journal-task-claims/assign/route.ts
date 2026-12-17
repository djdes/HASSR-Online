import { NextResponse } from "next/server";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { getServerSession } from "@/lib/server-session";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { getManagerScope } from "@/lib/manager-scope";
import { canAssignTasks, decideTaskAssignment } from "@/lib/task-assign-rules";
import { claimJournalTask } from "@/lib/journal-task-claims";
import { mirrorClaimToTasksFlow } from "@/lib/tasksflow-claim-mirror";
import { notifyEmployee } from "@/lib/telegram";
import { recordAuditLog } from "@/lib/audit-log";
import { getPoolBuildings } from "@/lib/active-building";
import { worksAtBuilding } from "@/lib/building-scope";
import { buildingTargets } from "@/lib/building-targets";
import { findScopePoint } from "@/lib/task-claim-point";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/journal-task-claims/assign
 *
 *   body: { journalCode, scopeKey, scopeLabel, dateKey, userId, parentHint?, message? }
 *
 * Admin (или TasksFlow-интеграция от имени admin'а) принудительно
 * назначает задачу конкретному сотруднику. Это создаёт
 * JournalTaskClaim status=active от его имени и шлёт ему TG-уведомление
 * «вам поручена задача X». Также видно у заведующей в /verifications
 * как in_progress сразу.
 *
 * One-active-task rule обходится — admin может назначить даже если у
 * сотрудника уже есть active claim (bypassActiveCheck=true).
 *
 * Доступ: admin.full — кому угодно; tasks.assign (контроль-группа) — только
 * людям и журналам из своей «Иерархии» (ManagerScope). Участнику
 * контроль-группы задачу не назначить: он не заполняет
 * (src/lib/task-assign-rules.ts).
 */
const bodySchema = z.object({
  journalCode: z.string().min(1),
  scopeKey: z.string().min(1),
  scopeLabel: z.string().min(1),
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  userId: z.string().min(1),
  parentHint: z.string().nullish(),
  message: z.string().max(500).optional(),
});

export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  }
  if (!canAssignTasks(session.user)) {
    return NextResponse.json({ error: "Назначать задачи может руководитель или контроль-группа" }, { status: 403 });
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "Невалидный запрос" }, { status: 400 });
  }

  const organizationId = getActiveOrgId(session);

  // Проверка что user существует в org.
  const target = await db.user.findUnique({
    where: { id: body.userId },
    select: {
      id: true,
      organizationId: true,
      name: true,
      telegramChatId: true,
      jobPositionId: true,
      permissionPreset: true,
      isRoot: true,
      isActive: true,
      archivedAt: true,
      buildingIds: true,
    },
  });
  if (!target || target.organizationId !== organizationId) {
    return NextResponse.json({ error: "Сотрудник не найден" }, { status: 404 });
  }

  // Контроль-группа назначает только в пределах своей «Иерархии»;
  // участнику контроль-группы задачу не назначить никому.
  const decision = decideTaskAssignment({
    actor: session.user,
    target,
    journalCode: body.journalCode,
    scope: await getManagerScope(session.user.id, organizationId),
  });
  if (!decision.ok) {
    return NextResponse.json({ error: decision.error, code: decision.code }, { status: decision.status });
  }

  const dateKey = new Date(`${body.dateKey}T00:00:00.000Z`);
  if (!Number.isFinite(dateKey.getTime())) {
    return NextResponse.json({ error: "Некорректная дата" }, { status: 400 });
  }
  // Точка (аудит 2026-11-01): поручить можно задачу своих точек и только
  // сотруднику, который работает на точке этой задачи.
  const scopePoint = await findScopePoint({
    organizationId,
    journalCode: body.journalCode,
    date: dateKey,
    points: await getPoolBuildings(session),
    scopeKey: body.scopeKey,
  });
  if (scopePoint.pool && !scopePoint.found) {
    return NextResponse.json({ error: "Этой задачи нет в списке вашей точки" }, { status: 403 });
  }
  if (scopePoint.pool && scopePoint.found && scopePoint.pointId) {
    const orgBuildingIds = (await buildingTargets(organizationId)).filter((id): id is string => Boolean(id));
    if (!worksAtBuilding(orgBuildingIds, target.buildingIds, scopePoint.pointId)) {
      return NextResponse.json(
        { error: `${target.name} работает на другой точке — поручите задачу сотруднику этой точки` },
        { status: 403 }
      );
    }
  }
  const result = await claimJournalTask({
    organizationId,
    journalCode: body.journalCode,
    scopeKey: body.scopeKey,
    scopeLabel: body.scopeLabel,
    dateKey,
    userId: body.userId,
    parentHint: body.parentHint ?? null,
    bypassActiveCheck: true,
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, reason: result.reason },
      { status: 409 }
    );
  }

  await recordAuditLog({
    request,
    session,
    organizationId,
    action: "task.assign",
    entity: "journal_task",
    entityId: result.claim.id,
    details: {
      journalCode: body.journalCode,
      task: body.scopeLabel,
      assignee: target.name,
    },
  });

  // TG mirror в TasksFlow (если applicable).
  void mirrorClaimToTasksFlow({
    organizationId,
    journalCode: body.journalCode,
    scopeKey: body.scopeKey,
    userId: body.userId,
    event: "claim",
  })
    .then(async (m) => {
      if (m.tasksFlowTaskId) {
        await db.journalTaskClaim
          .update({
            where: { id: result.claim.id },
            data: { tasksFlowTaskId: String(m.tasksFlowTaskId) },
          })
          .catch(() => null);
      }
    })
    .catch(() => null);

  // TG-уведомление сотруднику.
  if (target.telegramChatId) {
    const text =
      body.message?.trim() ||
      `📌 Вам назначена новая задача: <b>${escape(body.scopeLabel)}</b>\n\nОткрой /start в боте чтобы выполнить.`;
    await notifyEmployee(body.userId, text).catch(() => null);
  }

  return NextResponse.json({ ok: true, claim: result.claim });
}

function escape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
