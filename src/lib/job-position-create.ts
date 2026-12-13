import { db } from "@/lib/db";

/**
 * Новая должность организации — общее ядро `POST /api/positions` и загрузки
 * табеля (2026-12-13): должность встаёт последней в порядке сортировки.
 * Права проверяет вызывающая сторона.
 */

export type PositionCategoryKey = "management" | "staff" | "commission";

type PositionDb = Pick<typeof db, "jobPosition">;

export type CreatePositionResult =
  | { ok: true; position: Awaited<ReturnType<typeof db.jobPosition.create>> }
  | { ok: false; code: "exists" };

export async function createJobPosition(
  orgId: string,
  input: { name: string; categoryKey: PositionCategoryKey; plannedHeadcount?: number | null },
  client: PositionDb = db,
): Promise<CreatePositionResult> {
  const existing = await client.jobPosition.findUnique({
    where: {
      organizationId_categoryKey_name: {
        organizationId: orgId,
        categoryKey: input.categoryKey,
        name: input.name,
      },
    },
  });
  if (existing) return { ok: false, code: "exists" };

  const last = await client.jobPosition.findFirst({
    where: { organizationId: orgId },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });

  const position = await client.jobPosition.create({
    data: {
      organizationId: orgId,
      categoryKey: input.categoryKey,
      name: input.name,
      sortOrder: (last?.sortOrder ?? 0) + 1,
      ...(input.plannedHeadcount !== undefined ? { plannedHeadcount: input.plannedHeadcount } : {}),
    },
  });
  return { ok: true, position };
}
