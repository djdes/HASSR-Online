import { db } from "@/lib/db";
import { getDisabledJournalCodes } from "@/lib/disabled-journals";
import { defaultPositionJournalCodes } from "@/lib/position-journals";
import { writePositionJournals, type PositionJournalsDb } from "@/lib/position-journals.server";

/**
 * Новая должность организации — общее ядро `POST /api/positions` и загрузки
 * табеля (2026-12-13): должность встаёт последней в порядке сортировки.
 * С 2026-12-15 у неё сразу журналы: выбранные в окне или, если их не
 * прислали, гигиенический и медкнижки (`position-journals.ts`).
 * Права проверяет вызывающая сторона.
 */

export type PositionCategoryKey = "management" | "staff" | "commission";

type PositionDb = Pick<typeof db, "jobPosition"> & PositionJournalsDb;

export type CreatePositionResult =
  | { ok: true; position: Awaited<ReturnType<typeof db.jobPosition.create>>; journalCodes: string[] }
  | { ok: false; code: "exists" }
  | { ok: false; code: "journals-missing"; missing: string[] };

export async function createJobPosition(
  orgId: string,
  input: {
    name: string;
    categoryKey: PositionCategoryKey;
    plannedHeadcount?: number | null;
    /** Журналы должности; не передали — набор по умолчанию. Коды проверяет вызывающая сторона. */
    journalCodes?: string[];
  },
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

  // Выбранные журналы без шаблона в базе — должность не создаём: молча
  // оставить её без журналов значит открыть её людям все журналы.
  if (input.journalCodes && input.journalCodes.length > 0) {
    const found = await client.journalTemplate.findMany({
      where: { code: { in: input.journalCodes } },
      select: { code: true },
    });
    const known = new Set(found.map((template) => template.code));
    const missing = input.journalCodes.filter((code) => !known.has(code));
    if (missing.length > 0) return { ok: false, code: "journals-missing", missing };
  }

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

  const codes =
    input.journalCodes ?? defaultPositionJournalCodes(input.categoryKey, await getDisabledJournalCodes(orgId));
  if (codes.length === 0) return { ok: true, position, journalCodes: [] };
  // Людей у новой должности нет — пишутся только её строки. Набор по
  // умолчанию без шаблона в базе — должность остаётся без журналов (её люди
  // видят все журналы); выбранные журналы проверены выше.
  const written = await writePositionJournals({ organizationId: orgId, positionId: position.id, codes }, client);
  return { ok: true, position, journalCodes: written.ok ? codes : [] };
}
