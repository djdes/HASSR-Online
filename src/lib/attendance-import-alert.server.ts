/**
 * Сбой автозагрузки явок iiko — руководству (2026-12-19).
 *
 * ПОЧЕМУ: явки грузятся каждые 30 минут сами, и без уведомления сбой никто
 * не замечал: табель пустел, а «Журналы по явкам iiko» переставали отмечать
 * вышедших. Сообщаем раз в сутки на организацию (по её поясу) — колокольчик с
 * push и Telegram; повторные сбои в тот же день молчат.
 */
import { db } from "@/lib/db";
import { attendanceImportAlertText } from "@/lib/attendance-journal";
import { attendanceFillOn } from "@/lib/journal-controls";
import { getJournalControls } from "@/lib/journal-controls.server";
import { notifyManagement } from "@/lib/notifications";
import { notifyOrganization } from "@/lib/telegram";
import { orgTodayKey } from "@/lib/timezone";
import { getDbRoleValuesWithLegacy, MANAGEMENT_ROLES } from "@/lib/user-roles";

export const ATTENDANCE_IMPORT_FAILED_KIND = "attendance-import-failed";
const SETTINGS_HREF = "/settings/integrations/iiko";

/** Раз в сутки на организацию: true — этот вызов занял сегодняшний день. */
async function claimToday(organizationId: string, todayKey: string): Promise<boolean> {
  const key = `${ATTENDANCE_IMPORT_FAILED_KIND}:${organizationId}`;
  const row = await db.platformSetting.findUnique({ where: { key }, select: { value: true } });
  if (row?.value === todayKey) return false;
  if (!row) {
    return (await db.platformSetting.createMany({ data: [{ key, value: todayKey }], skipDuplicates: true })).count === 1;
  }
  return (await db.platformSetting.updateMany({ where: { key, value: row.value }, data: { value: todayKey } })).count === 1;
}

export async function notifyAttendanceImportFailed(organizationId: string, now: Date = new Date()): Promise<boolean> {
  const org = await db.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } });
  if (!org) return false;
  const timezone = org.timezone || "Europe/Moscow";
  const todayKey = orgTodayKey(timezone, now);
  if (!(await claimToday(organizationId, todayKey))) return false;

  const at = new Intl.DateTimeFormat("ru-RU", { timeZone: timezone, hour: "2-digit", minute: "2-digit" }).format(now);
  const journals = attendanceFillOn(await getJournalControls(organizationId));
  const text = attendanceImportAlertText({ journals, at });

  await notifyManagement({
    organizationId,
    kind: ATTENDANCE_IMPORT_FAILED_KIND,
    dedupeKey: `${ATTENDANCE_IMPORT_FAILED_KIND}:${organizationId}:${todayKey}`,
    title: text.title,
    linkHref: SETTINGS_HREF,
    linkLabel: "Подключение iiko",
    items: [{ id: ATTENDANCE_IMPORT_FAILED_KIND, label: text.label, hint: text.hint }],
  }).catch((error) => console.error("[attendance-import-alert] bell", error));

  // Push уже ушёл из колокольчика — в Telegram без второго push.
  await notifyOrganization(
    organizationId,
    `⚠️ <b>${text.title}</b>\n\n${text.label}\n\nСбой в ${at}. Подключение — «Настройки → Интеграции → iiko».`,
    getDbRoleValuesWithLegacy(MANAGEMENT_ROLES),
    undefined,
    undefined,
    { appPush: false },
  ).catch((error) => console.error("[attendance-import-alert] telegram", error));
  return true;
}
