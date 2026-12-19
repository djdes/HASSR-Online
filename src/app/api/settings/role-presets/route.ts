/**
 * GET — возвращает текущий override (или null если дефолты).
 * PUT — сохраняет override. Принимает `{ overrides: Partial<Record<preset, capability[]>> }`.
 *
 * Защита:
 *   - Читает и меняет «Администратор» (`canAdministerOrganization`, этап 3).
 *   - `admin` пресет в overrides игнорируется (нельзя случайно отрубить
 *     себя — hasCapability всё равно вернёт PRESET_CAPABILITIES[admin]).
 *   - Капабилити не из ALL_CAPABILITIES — отклоняются.
 *   - Пресеты не из ALL_PRESETS — отклоняются.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { ALL_CAPABILITIES, ALL_PRESETS } from "@/lib/permission-presets";
import { canAdministerOrganization } from "@/lib/role-access";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// Списки пресетов и возможностей — из одного места (permission-presets.ts),
// их же показывает /settings/role-presets.
const presetEnum = z.enum(ALL_PRESETS);
const capabilityEnum = z.enum(ALL_CAPABILITIES);

const overridesSchema = z.object({
  // partialRecord: клиент шлёт только изменённые пресеты; z.record с
  // enum-ключами в zod 4 требует все ключи и отклонял любое сохранение.
  overrides: z.partialRecord(presetEnum, z.array(capabilityEnum)),
});

export async function GET() {
  const session = await requireAuth();
  if (!canAdministerOrganization(session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const orgId = getActiveOrgId(session);
  const org = await db.organization.findUnique({
    where: { id: orgId },
    select: { presetCapabilitiesJson: true },
  });
  return NextResponse.json({
    overrides: org?.presetCapabilitiesJson ?? null,
  });
}

export async function PUT(request: Request) {
  const session = await requireAuth();
  if (!canAdministerOrganization(session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const orgId = getActiveOrgId(session);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Невалидный JSON" }, { status: 400 });
  }

  const parsed = overridesSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Невалидная схема", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  // Игнорируем override для admin'а — он всегда полный. «Администратора»
  // (admin.full) другим ролям не раздают (2026-12-18): это отдельная роль.
  const cleaned: Record<string, string[]> = {};
  for (const [preset, caps] of Object.entries(parsed.data.overrides)) {
    if (preset === "admin") continue;
    // Дедуп + сортировка для стабильного storage.
    cleaned[preset] = [...new Set(caps as string[])].filter((cap) => cap !== "admin.full").sort();
  }

  // Если override-словарь пустой — пишем DbNull чтобы hasCapability
  // упал в дефолты без лишних чтений.
  await db.organization.update({
    where: { id: orgId },
    data: {
      presetCapabilitiesJson:
        Object.keys(cleaned).length > 0
          ? (cleaned as Prisma.InputJsonValue)
          : Prisma.DbNull,
    },
  });

  return NextResponse.json({ ok: true, overrides: cleaned });
}

export async function DELETE() {
  // Сброс к дефолтам — удаляем JSON.
  const session = await requireAuth();
  if (!canAdministerOrganization(session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const orgId = getActiveOrgId(session);
  await db.organization.update({
    where: { id: orgId },
    data: { presetCapabilitiesJson: Prisma.DbNull },
  });
  return NextResponse.json({ ok: true });
}
