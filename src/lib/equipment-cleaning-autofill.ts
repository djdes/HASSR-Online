/**
 * Автозаполнение журнала мойки и дезинфекции оборудования «по образцу
 * одного дня» (просьба клиента 11.12.2026, повтор 14.12.2026: «можно
 * наладить автозаполнение по примеру одного дня?»).
 *
 * Журнал событийный: строк в дне столько, сколько единиц оборудования
 * мыли. Поэтому общий движок (`journal-autofill.ts`, строка на день) сюда
 * не подходит, и журнал сознательно не входит в его capability-карту.
 * Здесь своя механика:
 *
 *   • образец — последний день (не позже сегодня), в котором есть записи
 *     этого документа; если в документе пусто — последний день прошлого
 *     документа журнала;
 *   • каждая строка образца переносится на каждый пустой день: то же
 *     оборудование, средства и концентрации, мойщик и контролёр; время —
 *     со сдвигом в пределах ±15 минут (одним на весь день, порядок строк
 *     сохраняется), температура ополаскивания — та же или на 1–2 °C выше
 *     (ниже образца не опускаем: образец уже в норме);
 *   • день с записями не трогаем — ручные записи не перетираются;
 *   • выходные (сб, вс) и дни «объект закрыт» пропускаем; если на объекте
 *     ведётся табель и в выходной есть смены — день заполняется.
 *
 * Идемпотентно: повторный прогон не создаёт дублей.
 */
import type { PrismaClient } from "@prisma/client";

import {
  EQUIPMENT_CLEANING_TEMPLATE_CODE,
  normalizeEquipmentCleaningRowData,
  type EquipmentCleaningRowData,
} from "@/lib/equipment-cleaning-document";
import { hashToUnit } from "@/lib/journal-autofill";
import { isReadOnlyMember, refusedInResponsibleSlot } from "@/lib/permission-presets";
import { dateKeysBetween, isShiftDayClosed, loadShiftDays, type ShiftDay } from "@/lib/staff-shifts";

export type EquipmentCleaningSampleRow = {
  employeeId: string;
  data: EquipmentCleaningRowData;
};

export type EquipmentCleaningSample = {
  dateKey: string;
  rows: EquipmentCleaningSampleRow[];
};

export type EquipmentCleaningAutoFillResult = {
  /** День-образец (YYYY-MM-DD) или null, если записей ещё нет. */
  sampleDateKey: string | null;
  created: number;
  /** Дни, в которые добавлены записи. */
  filledDays: number;
  /** Дни пропущены: уже есть записи. */
  skippedFilled: number;
  /** Дни пропущены: выходной или объект закрыт. */
  skippedOff: number;
};

/** Мойку в выходной заполняем только по табелю со сменами. */
export function isEquipmentCleaningDayOff(dateKey: string, day: ShiftDay | undefined): boolean {
  if (isShiftDayClosed(day)) return true;
  if (day?.source === "timesheet" && day.userIds.length > 0) return false;
  const weekday = new Date(`${dateKey}T00:00:00.000Z`).getUTCDay();
  return weekday === 0 || weekday === 6;
}

function shiftTime(time: string, minutes: number): string {
  const [h, m] = time.split(":").map((part) => Number.parseInt(part, 10));
  const base = (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  // В пределах суток: строка не должна уехать на соседний день.
  const total = Math.min(23 * 60 + 59, Math.max(0, base + minutes));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function bumpTemperature(value: string | null, seed: string): string | null {
  if (!value) return value;
  const n = Number(value.replace(",", "."));
  if (!Number.isFinite(n) || !Number.isInteger(n)) return value;
  return String(n + Math.floor(hashToUnit(seed) * 3));
}

/**
 * Строки дня `dateKey` по образцу. Чистая функция: детерминированный
 * разброс (seed — документ + дата), чтобы повторный прогон дал то же.
 */
export function buildEquipmentCleaningDayRows(
  sample: EquipmentCleaningSample,
  dateKey: string,
  seed: string
): EquipmentCleaningSampleRow[] {
  const dayShift = Math.round((hashToUnit(`${seed}:${dateKey}:time`) - 0.5) * 30);
  const used = new Set<string>();
  return sample.rows.map((row, index) => {
    let washTime = shiftTime(row.data.washTime || "00:00", dayShift);
    // Две строки одного человека в одну минуту нарушили бы уникальность
    // записи (документ, сотрудник, дата-время) — разводим на минуту.
    while (used.has(`${row.employeeId}@${washTime}`)) washTime = shiftTime(washTime, 1);
    used.add(`${row.employeeId}@${washTime}`);
    return {
      employeeId: row.employeeId,
      data: {
        ...row.data,
        washDate: dateKey,
        washTime,
        rinseTemperature: bumpTemperature(row.data.rinseTemperature, `${seed}:${dateKey}:${index}:t`),
      },
    };
  });
}

/** Дата-время записи — как у ручного сохранения (`equipment-cleaning` POST). */
export function equipmentCleaningEntryDate(data: Pick<EquipmentCleaningRowData, "washDate" | "washTime">): Date {
  return new Date(`${data.washDate}T${data.washTime}:00`);
}

type Db = Pick<PrismaClient, "journalDocument" | "journalDocumentEntry" | "user"> &
  Partial<Pick<PrismaClient, "staffShift" | "buildingClosedDay" | "staffWorkOffDay" | "staffVacation" | "staffSickLeave">>;

type EntryRow = { employeeId: string; data: unknown; date: Date };

function hasContent(data: EquipmentCleaningRowData): boolean {
  return Boolean(data.equipmentName.trim() && data.washDate);
}

/** Образец — последний день с записями (не позже `todayKey`). */
export function pickEquipmentCleaningSample(entries: EntryRow[], todayKey: string): EquipmentCleaningSample | null {
  const byDay = new Map<string, EquipmentCleaningSampleRow[]>();
  for (const entry of entries) {
    const data = normalizeEquipmentCleaningRowData(entry.data);
    if (!hasContent(data) || data.washDate > todayKey) continue;
    const list = byDay.get(data.washDate) ?? [];
    list.push({ employeeId: entry.employeeId, data });
    byDay.set(data.washDate, list);
  }
  const days = [...byDay.keys()].sort();
  const dateKey = days[days.length - 1];
  if (!dateKey) return null;
  const rows = byDay.get(dateKey)!.sort((a, b) => a.data.washTime.localeCompare(b.data.washTime));
  return { dateKey, rows };
}

/**
 * Заполнить пустые дни `[fromKey, toKey]` документа по образцу.
 * `toKey` — не позже сегодняшнего дня организации (будущее не мыли).
 */
export async function applyEquipmentCleaningAutoFill(
  db: Db,
  params: {
    document: { id: string; organizationId: string; buildingId: string | null; dateFrom: Date };
    fromKey: string;
    toKey: string;
    todayKey: string;
  }
): Promise<EquipmentCleaningAutoFillResult> {
  const { document } = params;
  const result: EquipmentCleaningAutoFillResult = {
    sampleDateKey: null,
    created: 0,
    filledDays: 0,
    skippedFilled: 0,
    skippedOff: 0,
  };
  const toKey = params.toKey > params.todayKey ? params.todayKey : params.toKey;
  if (params.fromKey > toKey) return result;

  const own = await db.journalDocumentEntry.findMany({
    where: { documentId: document.id },
    select: { employeeId: true, data: true, date: true },
  });
  let sample = pickEquipmentCleaningSample(own, params.todayKey);
  if (!sample) {
    // Новый документ: образец — последний день прошлого документа журнала.
    const previous = await db.journalDocument.findFirst({
      where: {
        organizationId: document.organizationId,
        template: { code: EQUIPMENT_CLEANING_TEMPLATE_CODE },
        id: { not: document.id },
        ...(document.buildingId ? { buildingId: document.buildingId } : {}),
      },
      orderBy: [{ dateFrom: "desc" }, { createdAt: "desc" }],
      select: { id: true },
    });
    if (previous) {
      const rows = await db.journalDocumentEntry.findMany({
        where: { documentId: previous.id },
        select: { employeeId: true, data: true, date: true },
      });
      sample = pickEquipmentCleaningSample(rows, params.todayKey);
    }
  }
  if (!sample) return result;
  result.sampleDateKey = sample.dateKey;

  // Сотрудник строки мог уйти из организации — его строки не переносим.
  // Наблюдатель и контроль-группа тоже: автоматически за них не пишем.
  // Контролёр — проверяющий: контроль-группа им остаётся, наблюдатель и
  // ушедший из организации в новые дни не переходят (2026-12-18).
  const employeeIds = [...new Set(sample.rows.map((row) => row.employeeId))];
  const controllerIds = sample.rows.map((row) => row.data.controllerUserId).filter((id): id is string => Boolean(id));
  const people = await db.user.findMany({
    where: {
      id: { in: [...new Set([...employeeIds, ...controllerIds])] },
      organizationId: document.organizationId,
      isActive: true,
      archivedAt: null,
    },
    select: { id: true, permissionPreset: true, isRoot: true },
  });
  const readOnly = new Set(people.filter((user) => isReadOnlyMember(user)).map((user) => user.id));
  const verifiers = new Set(people.filter((user) => !refusedInResponsibleSlot(user, true)).map((user) => user.id));
  const alive = new Set(people.map((user) => user.id).filter((id) => !readOnly.has(id)));
  sample = {
    ...sample,
    rows: sample.rows
      .filter((row) => alive.has(row.employeeId))
      .map((row) =>
        row.data.controllerUserId && !verifiers.has(row.data.controllerUserId)
          ? { ...row, data: { ...row.data, controllerUserId: null, controllerName: "" } }
          : row
      ),
  };
  if (sample.rows.length === 0) return result;

  const filledDays = new Set(
    own.map((entry) => normalizeEquipmentCleaningRowData(entry.data)).filter(hasContent).map((data) => data.washDate)
  );
  const dateKeys = dateKeysBetween(params.fromKey, toKey);

  let shifts = new Map<string, ShiftDay>();
  if (db.staffShift && db.buildingClosedDay) {
    try {
      shifts = await loadShiftDays(db as Parameters<typeof loadShiftDays>[0], {
        organizationId: document.organizationId,
        buildingId: document.buildingId,
        dateKeys,
      });
    } catch (error) {
      console.warn("[equipment-cleaning-autofill] shifts unavailable", error);
    }
  }

  const rows: { documentId: string; employeeId: string; date: Date; data: EquipmentCleaningRowData }[] = [];
  for (const dateKey of dateKeys) {
    if (filledDays.has(dateKey)) {
      result.skippedFilled += 1;
      continue;
    }
    if (isEquipmentCleaningDayOff(dateKey, shifts.get(dateKey))) {
      result.skippedOff += 1;
      continue;
    }
    const dayRows = buildEquipmentCleaningDayRows(sample, dateKey, document.id);
    for (const row of dayRows) {
      rows.push({
        documentId: document.id,
        employeeId: row.employeeId,
        date: equipmentCleaningEntryDate(row.data),
        data: row.data,
      });
    }
    result.filledDays += 1;
  }
  if (rows.length === 0) return result;

  const created = await db.journalDocumentEntry.createMany({
    data: rows.map((row) => ({ ...row, data: row.data as never })),
    skipDuplicates: true,
  });
  result.created = created.count;
  return result;
}

/**
 * С какого дня заполнять: начало периода документа, но не раньше первого
 * числа месяца образца — годовой документ, начатый в январе, не
 * заполняется задним числом на весь год.
 */
export function equipmentCleaningFillFromKey(documentDateFromKey: string, sampleOrTodayKey: string): string {
  const monthStart = `${sampleOrTodayKey.slice(0, 7)}-01`;
  return documentDateFromKey > monthStart ? documentDateFromKey : monthStart;
}
