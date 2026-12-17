import { db } from "@/lib/db";
import { getDisabledJournalCodes } from "@/lib/disabled-journals";
import { defaultPositionJournalCodes, isPositionJournalsAuto } from "@/lib/position-journals";
import { writePositionJournals, type PositionJournalsDb } from "@/lib/position-journals.server";

/**
 * Новая должность организации — общее ядро `POST /api/positions` и загрузки
 * табеля (2026-12-13): должность встаёт последней в порядке сортировки.
 * С 2026-12-15 у неё сразу журналы: выбранные в окне или, если их не
 * прислали, гигиенический и медкнижки (`position-journals.ts`). С
 * 2026-12-16 — или «Автоматически»: все журналы, включая новые, без строк.
 * Права проверяет вызывающая сторона.
 */

export type PositionCategoryKey = "management" | "staff" | "commission";

type PositionDb = Pick<typeof db, "jobPosition"> & PositionJournalsDb;

export type CreatePositionResult =
  | { ok: true; position: Awaited<ReturnType<typeof db.jobPosition.create>>; journalCodes: string[]; journalsAuto: boolean }
  | { ok: false; code: "exists" }
  | { ok: false; code: "journals-required" }
  | { ok: false; code: "journals-missing"; missing: string[] };

export async function createJobPosition(
  orgId: string,
  input: {
    name: string;
    categoryKey: PositionCategoryKey;
    plannedHeadcount?: number | null;
    /** Журналы должности; не передали — набор по умолчанию. Коды проверяет вызывающая сторона. */
    journalCodes?: string[];
    /** «Автоматически выдавать доступ ко всем журналам»: тогда список не нужен. */
    journalsAuto?: boolean;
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

  // «Автоматически» — все журналы, строк нет. Иначе выбранные журналы или
  // набор по умолчанию. Выбранные без шаблона в базе — должность не
  // создаём; из набора по умолчанию берём те, у которых шаблон есть.
  const commission = input.categoryKey === "commission";
  const auto = !commission && input.journalsAuto === true;
  let codes: string[] = [];
  if (!auto) {
    const explicit = input.journalCodes !== undefined;
    const wanted =
      input.journalCodes ?? defaultPositionJournalCodes(input.categoryKey, await getDisabledJournalCodes(orgId));
    if (wanted.length > 0) {
      const found = await client.journalTemplate.findMany({
        where: { code: { in: wanted } },
        select: { code: true },
      });
      const known = new Set(found.map((template) => template.code));
      const missing = wanted.filter((code) => !known.has(code));
      if (explicit && missing.length > 0) return { ok: false, code: "journals-missing", missing };
      codes = wanted.filter((code) => known.has(code));
    }
    // Пустой список людей оставил бы без журналов — нужен «Автоматически».
    if (!commission && codes.length === 0 && (explicit || input.journalsAuto === false)) {
      return { ok: false, code: "journals-required" };
    }
  }
  // Комиссия — как раньше, флаг не задаётся. Остальным — явный: список или
  // «авто» (в том числе когда набора по умолчанию нет в организации).
  const journalsAuto = commission ? undefined : codes.length === 0;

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
      ...(journalsAuto !== undefined ? { journalsAuto } : {}),
    },
  });

  const effectiveAuto = isPositionJournalsAuto(journalsAuto ?? null, codes.length);
  if (codes.length === 0) return { ok: true, position, journalCodes: [], journalsAuto: effectiveAuto };
  // Людей у новой должности нет — пишутся только её строки; шаблоны проверены выше.
  let written: Awaited<ReturnType<typeof writePositionJournals>>;
  try {
    written = await writePositionJournals({ organizationId: orgId, positionId: position.id, codes }, client);
  } catch (error) {
    // Ошибка базы при записи — тоже без полусозданной должности. В транзакции
    // её откатит сама транзакция, поэтому сбой удаления не маскирует ошибку.
    await client.jobPosition.delete({ where: { id: position.id } }).catch(() => null);
    throw error;
  }
  if (!written.ok) {
    // Шаблон пропал между проверкой и записью — не оставляем должность без
    // журналов, которых не выбирали (2026-12-17).
    await client.jobPosition.delete({ where: { id: position.id } });
    return { ok: false, code: "journals-missing", missing: written.missing };
  }
  return { ok: true, position, journalCodes: codes, journalsAuto: effectiveAuto };
}
