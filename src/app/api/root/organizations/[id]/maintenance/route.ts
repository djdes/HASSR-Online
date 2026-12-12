import { NextResponse } from "next/server";
import { z } from "zod";

import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ enabled: z.boolean() });

/**
 * PUT { enabled } — «Режим работ» организации (`lib/maintenance-mode.ts`):
 * пока стоит, сотрудники клиента в кабинете, мини-приложении и на QR видят
 * только «Идёт настройка аккаунта» с телефоном. Правило доступа — раздел
 * «Клиенты» (`platform-access.ts`).
 */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireRoot();
  const { id } = await params;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Неверный запрос" }, { status: 400 });

  const org = await db.organization.findUnique({ where: { id }, select: { id: true } });
  if (!org) return NextResponse.json({ error: "Организация не найдена" }, { status: 404 });

  await db.$transaction(async (tx) => {
    await tx.organization.update({ where: { id }, data: { maintenanceMode: parsed.data.enabled } });
    await tx.auditLog.create({
      data: {
        organizationId: id,
        userId: session.user.id,
        userName: session.user.name,
        action: parsed.data.enabled ? "root.maintenance.on" : "root.maintenance.off",
        entity: "organization",
        entityId: id,
        details: { enabled: parsed.data.enabled },
      },
    });
  });
  return NextResponse.json({ ok: true, enabled: parsed.data.enabled });
}
