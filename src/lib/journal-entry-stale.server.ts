import type { Prisma } from "@prisma/client";

import { mergeStaleCopy, parseStaleDigest, type StaleDigest } from "@/lib/stale-copy-merge";

/**
 * Запись журнала со страницы, загруженной раньше.
 *
 * Клиенты шлют `data` записи целиком, собранной из того, что страница
 * загрузила (`...existingRow.data`, заготовка с пустыми значениями всех
 * холодильников). Если между загрузкой и сохранением в ту же запись
 * написали по QR (показание и фото холодильника B), прежний upsert
 * стирал это. Страница документа присылает отпечаток записи, какой её
 * загрузила (`baseData`, journal-stale-copy.client.ts) — тогда сохраняем
 * слияние (stale-copy-merge.ts). Без отпечатка — как раньше.
 */

/** Отпечаток базы записи из тела запроса (`baseData`); нет или мусор — `null`. */
export function readEntryStaleBase(item: unknown): StaleDigest | null {
  if (!item || typeof item !== "object") return null;
  return parseStaleDigest((item as { baseData?: unknown }).baseData);
}

/**
 * Данные к записи: присланные поверх текущих. Текущая строка читается
 * под `FOR UPDATE` — чужая запись, пришедшая в эти миллисекунды, ждёт и
 * не теряется. Записи ещё нет — сливаем с пустой.
 */
export async function mergeEntryDataLocked(
  tx: Prisma.TransactionClient,
  target: { id: string } | { documentId: string; employeeId: string; date: Date },
  incoming: unknown,
  base: StaleDigest
): Promise<Prisma.InputJsonValue> {
  const found =
    "id" in target
      ? { id: target.id }
      : await tx.journalDocumentEntry.findUnique({
          where: { documentId_employeeId_date: target },
          select: { id: true },
        });
  let current: unknown = null;
  if (found) {
    await tx.$queryRaw`SELECT id FROM "JournalDocumentEntry" WHERE id = ${found.id} FOR UPDATE`;
    const row = await tx.journalDocumentEntry.findUnique({ where: { id: found.id }, select: { data: true } });
    current = row?.data ?? null;
  }
  const merged = mergeStaleCopy(base, incoming, current);
  // Запись удалили в другом месте, а клиент прислал её такой, какой загрузил:
  // слияние говорит «пусто», но пустую запись не сохранить — пишем присланное,
  // как раньше.
  return (merged === null || merged === undefined ? incoming : merged) as Prisma.InputJsonValue;
}
