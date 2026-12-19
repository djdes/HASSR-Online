/**
 * «Журналы по явкам iiko» (2026-12-19): после каждой загрузки явок
 * (автоматической по расписанию или ручной) гигиенический журнал и журнал
 * здоровья дозаполняются за вчера и сегодня — открывший явку отмечен сразу,
 * а не утром следующего дня.
 *
 * Правило дня и отметки — `attendance-journal.ts`, запись — общий движок
 * автозаполнения (`applyJournalAutoFill`): только пустые ячейки, с журналом
 * отката, как у ночного крона.
 */
import { db } from "@/lib/db";
import { attendanceFillOn } from "@/lib/journal-controls";
import { getJournalControls } from "@/lib/journal-controls.server";
import { applyJournalAutoFill } from "@/lib/journal-autofill";
import { getJournalAutomation } from "@/lib/journal-automation";
import { resolveAutomationStaff } from "@/lib/journal-automation-staff";
import { readBuildingJournalSettings, withBuildingJournalSettings, worksAtBuilding } from "@/lib/building-settings";
import { parseDisabledCodes } from "@/lib/disabled-journals";
import { isOrganizationLocked } from "@/lib/org-trial.server";
import { orgTodayKey } from "@/lib/timezone";
import { HEALTH_CHECK_TEMPLATE_CODE, HYGIENE_TEMPLATE_CODE } from "@/lib/staff-journal-autofill";

const MS_DAY = 86_400_000;

export type AttendanceFillResult = { documents: number; created: number; updated: number };

export async function fillStaffJournalsFromAttendance(
  organizationId: string,
  now: Date = new Date(),
): Promise<AttendanceFillResult> {
  const result: AttendanceFillResult = { documents: 0, created: 0, updated: 0 };
  if (!attendanceFillOn(await getJournalControls(organizationId))) return result;
  if (await isOrganizationLocked(organizationId, now)) return result;

  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { timezone: true, disabledJournalCodes: true, journalAutomationJson: true, autoJournalCodes: true },
  });
  if (!org) return result;
  const todayKey = orgTodayKey(org.timezone || "Europe/Moscow", now);
  const yesterdayKey = new Date(Date.parse(`${todayKey}T00:00:00.000Z`) - MS_DAY).toISOString().slice(0, 10);
  const today = new Date(`${todayKey}T00:00:00.000Z`);
  const yesterday = new Date(`${yesterdayKey}T00:00:00.000Z`);

  // Документы с включённым «Автоматически заполнять» — то же уважение к
  // выключателю документа, что и у кронов.
  const documents = await db.journalDocument.findMany({
    where: {
      organizationId,
      status: "active",
      autoFill: true,
      dateFrom: { lte: today },
      dateTo: { gte: yesterday },
      template: { code: { in: [HYGIENE_TEMPLATE_CODE, HEALTH_CHECK_TEMPLATE_CODE] } },
    },
    select: {
      id: true,
      buildingId: true,
      config: true,
      responsibleUserId: true,
      responsibleTitle: true,
      dateFrom: true,
      dateTo: true,
      template: { select: { code: true } },
    },
  });
  if (documents.length === 0) return result;

  const users = await db.user.findMany({
    where: { organizationId, isActive: true, archivedAt: null },
    select: { id: true, name: true, role: true, permissionPreset: true, buildingIds: true },
    orderBy: [{ role: "asc" }, { id: "asc" }],
  });

  for (const document of documents) {
    const code = document.template.code;
    try {
      const settings = withBuildingJournalSettings(org, await readBuildingJournalSettings(db, document.buildingId));
      if (parseDisabledCodes(settings?.disabledJournalCodes).has(code)) continue;
      const from = document.dateFrom.toISOString().slice(0, 10);
      const to = document.dateTo.toISOString().slice(0, 10);
      const dateKeys = [yesterdayKey, todayKey].filter((key) => key >= from && key <= to);
      if (dateKeys.length === 0) continue;

      // Состав строк — как у ночного крона: политика списка журнала или
      // все сотрудники точки; открывшие явку добавляются движком.
      const pointUsers = users.filter((user) => worksAtBuilding(user, document.buildingId));
      let employeeIds = pointUsers.map((user) => user.id);
      const staffPolicy = getJournalAutomation(settings, code).staff;
      if (staffPolicy) {
        const resolved = await resolveAutomationStaff(db, {
          organizationId,
          templateCode: code,
          staffPolicy,
          buildingId: document.buildingId,
        });
        if (resolved.employeeIds.length > 0) employeeIds = resolved.employeeIds;
      }

      const filled = await applyJournalAutoFill(db, {
        recordUndo: true,
        document: {
          id: document.id,
          organizationId,
          buildingId: document.buildingId,
          templateCode: code,
          config: document.config,
          responsibleUserId: document.responsibleUserId,
          responsibleTitle: document.responsibleTitle,
          dateFrom: document.dateFrom,
          dateTo: document.dateTo,
        },
        dateKeys,
        employeeIds,
        users: pointUsers,
        attendance: { todayKey, buildingId: document.buildingId },
      });
      result.documents += 1;
      result.created += filled.created;
      result.updated += filled.updated;
    } catch (error) {
      console.error("[attendance-journal] fill failed", { organizationId, documentId: document.id, error });
    }
  }
  return result;
}
