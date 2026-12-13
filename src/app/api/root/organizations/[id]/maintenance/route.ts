import { NextResponse } from "next/server";
import { z } from "zod";

import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { setMaintenanceMode, updateMaintenanceSettings } from "@/lib/maintenance-admin.server";
import { MAINTENANCE_MESSAGE_MAX } from "@/lib/maintenance-mode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  enabled: z.boolean().optional(),
  /** При выключении: написать владельцу «Аккаунт готов». */
  notifyOwner: z.boolean().optional(),
  message: z.string().max(MAINTENANCE_MESSAGE_MAX).nullable().optional(),
  autoOffAt: z.string().datetime({ offset: true }).nullable().optional(),
});

/**
 * PUT — «Режим работ» организации (`lib/maintenance-admin.server.ts`):
 * `{ enabled, notifyOwner? }` включает/выключает (выключение возвращает дни
 * настройки в пробный период), `{ message?, autoOffAt? }` — свой текст экрана
 * и дата автоотключения. Правило доступа — раздел «Клиенты» (`platform-access.ts`).
 */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireRoot();
  const { id } = await params;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Неверный запрос" }, { status: 400 });

  const org = await db.organization.findUnique({ where: { id }, select: { id: true } });
  if (!org) return NextResponse.json({ error: "Организация не найдена" }, { status: 404 });

  const actor = { id: session.user.id, name: session.user.name ?? session.user.email ?? null };
  const { enabled, notifyOwner, message, autoOffAt } = parsed.data;

  const autoOffDate = autoOffAt === undefined ? undefined : autoOffAt === null ? null : new Date(autoOffAt);
  if (autoOffDate && autoOffDate.getTime() <= Date.now()) {
    return NextResponse.json({ error: "Дата автоотключения уже прошла" }, { status: 400 });
  }
  if (message !== undefined || autoOffDate !== undefined) {
    await updateMaintenanceSettings({ organizationId: id, actor, message, autoOffAt: autoOffDate });
  }

  const result =
    enabled === undefined ? null : await setMaintenanceMode({ organizationId: id, enabled, actor, notifyOwner, source: "root" });

  return NextResponse.json({
    ok: true,
    enabled: result?.enabled ?? null,
    pausedDays: result?.pausedDays ?? 0,
    trialExtendedUntil: result?.trialExtendedUntil?.toISOString() ?? null,
    notice: result?.notice ?? null,
  });
}
