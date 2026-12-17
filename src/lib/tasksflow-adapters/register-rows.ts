/**
 * Журналы-реестры (допуск партии к отгрузке, суточные пробы, витаминизация…,
 * `register-journals.ts`) и «Мониторинг ККТ»: куда пишет QR и TasksFlow.
 *
 * У реестра строки живут в `JournalDocument.config.rows` — их показывает экран
 * документа и печать. «Мониторинг ККТ» — журнал записей (`JournalEntry`), его
 * сверяет блок ППК «ККТ». Общий адаптер писал отправку в `JournalDocumentEntry`
 * «сотрудник × день»: запись по QR нигде не была видна, а вторая за день
 * переписывала первую (ООО «Ранкон», 2026-12-09: «с QR не заполняется, в
 * сегодня нет записей»). Обёртки ниже меняют только запись отправки; форма,
 * строки задач и остальное — от общего адаптера.
 */
import type { Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { CCP_MONITORING_TEMPLATE_CODE, withCcpWithinLimit } from "@/lib/ccp-monitoring-journal";
import { withDocumentConfigLock } from "@/lib/document-config-lock";
import { findTaskEmployee } from "@/lib/journal-roster-db";
import {
  createRegisterDocumentRow,
  normalizeRegisterDocumentConfig,
  parseRegisterFields,
  type RegisterField,
} from "@/lib/register-document";
import { extractEmployeeId } from "./row-key";
import type { JournalAdapter } from "./types";

type SubmittedValues = Record<string, unknown> | undefined;

function cellText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "Да" : "Нет";
  return "";
}

/**
 * Значения новой строки реестра из отправленной формы. Пустая дата — день
 * отправки, пустой «Ответственный» — кто отправил.
 */
export function registerRowValues(
  fields: RegisterField[],
  values: SubmittedValues,
  context: { todayKey: string; employeeName: string },
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of fields) {
    let text = cellText(values?.[field.key]);
    if (!text && field.type === "date") text = context.todayKey;
    if (!text && field.key === "responsible") text = context.employeeName;
    out[field.key] = text;
  }
  return out;
}

async function documentEmployee(documentId: string, rowKey: string) {
  const employeeId = extractEmployeeId(rowKey);
  if (!employeeId) return null;
  // id пришёл из rowKey внешнего сервиса: пишем только за сотрудника организации документа.
  const owner = await db.journalDocument.findUnique({ where: { id: documentId }, select: { organizationId: true } });
  if (!owner) return null;
  const employee = await findTaskEmployee({ employeeId, organizationId: owner.organizationId });
  return employee ? { employee, organizationId: owner.organizationId } : null;
}

/** Реестр: каждая отправка — новая строка `config.rows` под блокировкой документа. */
export function withRegisterRows(adapter: JournalAdapter): JournalAdapter {
  const templateCode = adapter.meta.templateCode;
  return {
    ...adapter,
    async applyRemoteCompletion({ documentId, rowKey, completed, todayKey, values }) {
      if (!completed) return false;
      const found = await documentEmployee(documentId, rowKey);
      if (!found) return false;
      const template = await db.journalTemplate.findFirst({ where: { code: templateCode }, select: { fields: true } });
      const fields = parseRegisterFields(template?.fields);
      if (fields.length === 0) return false;
      const row = createRegisterDocumentRow(fields, {
        values: registerRowValues(fields, values as SubmittedValues, { todayKey, employeeName: found.employee.name }),
      });
      // Под блокировкой: две одновременные отправки (QR, TasksFlow, сайт) не теряют друг друга.
      const written = await withDocumentConfigLock(documentId, async (doc) => {
        if (doc.templateCode !== templateCode) return null;
        const raw = doc.config && typeof doc.config === "object" && !Array.isArray(doc.config)
          ? (doc.config as Record<string, unknown>)
          : {};
        const current = normalizeRegisterDocumentConfig(doc.config, fields);
        return { config: { ...raw, rows: [...current.rows, row] } as Prisma.InputJsonValue, result: true };
      });
      return written === true;
    },
  };
}

/** Журнал записей: каждая отправка — новая `JournalEntry` с полями шаблона. */
export function withJournalEntryRows(adapter: JournalAdapter): JournalAdapter {
  const templateCode = adapter.meta.templateCode;
  return {
    ...adapter,
    async applyRemoteCompletion({ documentId, rowKey, completed, values }) {
      if (!completed) return false;
      const found = await documentEmployee(documentId, rowKey);
      if (!found) return false;
      const template = await db.journalTemplate.findFirst({ where: { code: templateCode }, select: { id: true, fields: true } });
      if (!template) return false;
      const data: Record<string, unknown> = {};
      const fields = Array.isArray(template.fields) ? (template.fields as Array<{ key?: unknown; auto?: unknown }>) : [];
      for (const field of fields) {
        if (typeof field?.key !== "string" || field.auto === true) continue;
        const value = (values as SubmittedValues)?.[field.key];
        if (value !== undefined && value !== null && value !== "") data[field.key] = value;
      }
      if (Object.keys(data).length === 0) return false;
      // ККТ: «В пределах нормы» — по пределу и факту, как в форме сайта.
      const saved = templateCode === CCP_MONITORING_TEMPLATE_CODE ? withCcpWithinLimit(data) : data;
      await db.journalEntry.create({
        data: {
          templateId: template.id,
          organizationId: found.organizationId,
          filledById: found.employee.id,
          data: saved as Prisma.InputJsonValue,
          status: "submitted",
        },
      });
      return true;
    },
  };
}
