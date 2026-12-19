import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { notifyOrganization, escapeTelegramHtml as esc } from "@/lib/telegram";
import { CCP_MONITORING_TEMPLATE_CODE } from "@/lib/ccp-monitoring-journal";
import { entryDataFromFill } from "@/lib/journal-fill-entry";

/**
 * Запись журнала записей (`JournalEntry`) из QR или мессенджера — та же
 * строка, что создаёт кнопка «Добавить запись» в кабинете
 * (`POST /api/journals`), от имени сотрудника, подтвердившего себя PIN-ом.
 */
export async function createJournalEntryFromFill(input: {
  organizationId: string;
  templateId: string;
  templateCode: string;
  templateName: string;
  templateFields: unknown;
  employee: { id: string; name: string };
  values: Record<string, unknown>;
  buildingId: string | null;
  source: string;
}): Promise<string> {
  const fields = Array.isArray(input.templateFields) ? (input.templateFields as Array<{ key?: unknown }>) : [];
  const data = entryDataFromFill(fields, input.values, input.source);
  const entry = await db.journalEntry.create({
    data: {
      templateId: input.templateId,
      organizationId: input.organizationId,
      filledById: input.employee.id,
      data: data as Prisma.InputJsonValue,
      status: "submitted",
    },
    select: { id: true },
  });
  await logAudit({
    organizationId: input.organizationId,
    userId: input.employee.id,
    userName: input.employee.name,
    action: "journal_entry.create",
    entity: "JournalEntry",
    entityId: entry.id,
    details: { templateCode: input.templateCode, source: input.source },
  });
  // ККТ вне пределов — руководству сразу, как при записи из кабинета.
  if (input.templateCode === CCP_MONITORING_TEMPLATE_CODE && data.withinLimit === false) {
    const text =
      `<b>ККТ: ВЫХОД ЗА ПРЕДЕЛЫ</b>\n\n` +
      `Критическая контрольная точка вышла за пределы!\n` +
      `ККТ: ${esc(String(data.ccpName ?? "—"))}\n` +
      `Факт: ${esc(String(data.actualValue ?? "—"))}\n` +
      `Допуск: ${esc(String(data.criticalLimit ?? "—"))}\n` +
      `Корректирующее действие: ${esc(String(data.correctiveAction ?? "не указано"))}\n\n` +
      `Журнал: ${esc(input.templateName)}\n` +
      `Сотрудник: ${esc(input.employee.name)}`;
    await notifyOrganization(input.organizationId, text, ["owner", "technologist"], "deviations", undefined, {
      buildingId: input.buildingId,
    }).catch(() => null);
  }
  return entry.id;
}
