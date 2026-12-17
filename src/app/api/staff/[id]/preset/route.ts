import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { getServerSession } from "@/lib/server-session";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { invalidateJournalAcl } from "@/lib/journal-acl";
import { hasCapability, OBSERVER_PRESET } from "@/lib/permission-presets";
import { decidePresetChange } from "@/lib/staff-preset-change";
import { recordAuditLog } from "@/lib/audit-log";
import { staffOutOfScopeResponse } from "@/lib/point-scope.server";
import { staffTargetRefusal } from "@/lib/staff-target-guard.server";
import {
  observerPresetEffects,
  observerSectionsInput,
  parseObserverSections,
  type ObserverSectionsChoice,
} from "@/lib/observer-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/staff/[id]/preset
 *   body: { preset: <один из ALL_PRESETS> | null, sections?: string[] | null }
 *
 * Роль сотрудника. У «Наблюдателя» ещё и разделы сайта: `sections` — свои
 * (хотя бы один), `null` — как у роли, не прислали — не трогаем. Стал
 * наблюдателем — «Доступ к QR» выключается, перестал — включается.
 *
 * `preset: null` — «по должности (автоматически)».
 * Менять может только администратор (`admin.full`); себе нельзя
 * поставить роль без «Администратора» (защита от самоблокировки,
 * src/lib/staff-preset-change.ts). После смены сбрасывается кэш ACL
 * журналов человека: контроль-группа и обратно меняют право записи.
 */
const bodySchema = z.object({
  preset: z.string().max(40).nullable(),
  sections: z.array(z.string().max(40)).max(40).nullable().optional(),
});

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  }
  if (!hasCapability(session.user, "admin.full")) {
    return NextResponse.json({ error: "Роль меняет администратор" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const outOfScope = await staffOutOfScopeResponse(session, id);
  if (outOfScope) return outOfScope;
  // Руководителя — только руководитель, владельца аккаунта — только он сам (ревью ролей 2026-12-17).
  const rankRefusal = await staffTargetRefusal(session, id, "deactivate");
  if (rankRefusal) return rankRefusal;
  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "Невалидный запрос" }, { status: 400 });
  }

  const organizationId = getActiveOrgId(session);
  const user = await db.user.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      organizationId: true,
      role: true,
      isRoot: true,
      permissionPreset: true,
      observerSections: true,
      qrAccess: true,
    },
  });
  if (!user || user.organizationId !== organizationId) {
    return NextResponse.json({ error: "Сотрудник не найден" }, { status: 404 });
  }

  const decision = decidePresetChange({ actor: session.user, target: user, preset: body.preset });
  if (!decision.ok) {
    return NextResponse.json({ error: decision.error, code: decision.code }, { status: decision.status });
  }

  // Разделы наблюдателя — только вместе с ролью «Наблюдатель».
  let sections: ObserverSectionsChoice | undefined;
  if (body.sections !== undefined && decision.preset === OBSERVER_PRESET) {
    sections = body.sections === null ? null : observerSectionsInput(body.sections);
    if (body.sections !== null && !sections) {
      return NextResponse.json(
        { error: "Выберите хотя бы один раздел", code: "observer_sections_required" },
        { status: 400 },
      );
    }
  }
  const effects = observerPresetEffects({ from: user.permissionPreset ?? null, to: decision.preset, sections });
  const savedSections = parseObserverSections(user.observerSections);
  const sectionsChanged =
    effects.observerSections !== undefined &&
    JSON.stringify(effects.observerSections) !== JSON.stringify(savedSections);
  const qrChanged = effects.qrAccess !== undefined && effects.qrAccess !== user.qrAccess;

  if (decision.changed || sectionsChanged || qrChanged) {
    await db.user.update({
      where: { id },
      data: {
        permissionPreset: decision.preset,
        ...(sectionsChanged
          ? {
              observerSections: effects.observerSections
                ? (effects.observerSections as Prisma.InputJsonValue)
                : Prisma.DbNull,
            }
          : {}),
        ...(qrChanged ? { qrAccess: effects.qrAccess } : {}),
      },
    });
    await recordAuditLog({
      request,
      session,
      organizationId,
      action: "staff.preset_change",
      entity: "User",
      entityId: id,
      details: {
        employee: user.name,
        from: user.permissionPreset ?? null,
        to: decision.preset,
        ...(sectionsChanged ? { observerSections: effects.observerSections } : {}),
      },
    });
  }
  // Право записи в журналы зависит от пресета (контроль-группа) — без
  // сброса кэш ACL отдавал бы прежнее решение до минуты.
  invalidateJournalAcl(id);

  return NextResponse.json({
    ok: true,
    permissionPreset: decision.preset,
    effectivePreset: decision.effective,
    changed: decision.changed || sectionsChanged || qrChanged,
    observerSections: sectionsChanged ? (effects.observerSections ?? null) : savedSections,
  });
}
