import { db } from "@/lib/db";
import { pickMirrorArea } from "@/lib/area-building";
import { OFFICE_BUILDING_KIND, equipmentBuildingWhere } from "@/lib/building-scope";
import { newRoomClimateNorms } from "@/lib/climate-document";
import type { OrgTemplate } from "@/lib/onboarding-templates";
import { openOrganizationOffice } from "@/lib/organization-office.server";
import { positionMatchKey } from "@/lib/sphere-positions";

/**
 * Применяет шаблон заведения (`onboarding-templates.ts`) к организации:
 *   1. Должности (повтор по ключу без регистра и рода не создаётся).
 *   2. Первый объект (не офис) + помещения (с климатом) + цеха-зеркала +
 *      оборудование по помещениям; с первым объектом открывается и офис.
 *   3. Набор журналов — если передан `disabledJournalCodes`.
 *
 * Общая для «Настройки за 3 минуты» (`/api/settings/onboarding-template`,
 * всё сразу) и создания аккаунта ROOT'ом (`root-account.server.ts`: части
 * по галкам, журналы — по сферам). Идемпотентна: повтор того же шаблона
 * ничего не дублирует, другой шаблон только добавляет.
 */
export type ApplyOrgTemplateOptions = {
  /** Создавать должности шаблона (по умолчанию да). */
  positions?: boolean;
  /** Создавать объект, помещения, цеха и оборудование (по умолчанию да). */
  premises?: boolean;
  /** Новый `Organization.disabledJournalCodes`; null/undefined — набор не трогаем. */
  disabledJournalCodes?: string[] | null;
  /** Откуда вызвали — в журнал открытия офиса. */
  source: string;
};

export type ApplyOrgTemplateResult = {
  positionsCreated: number;
  positionsUpdated: number;
  buildingId: string | null;
  areasCreated: number;
  equipmentCreated: number;
};

export async function applyOrgTemplate(
  organizationId: string,
  template: OrgTemplate,
  options: ApplyOrgTemplateOptions,
): Promise<ApplyOrgTemplateResult> {
  let positionsCreated = 0;
  let positionsUpdated = 0;
  let buildingId: string | null = null;
  let areasCreated = 0;
  let equipmentCreated = 0;

  // 1. Должности
  // Сравниваем по ключу, нечувствительному к регистру и роду: если в
  // организации уже есть «Заведующая производством», шаблонная
  // «Заведующий производством» — та же должность, не дубль.
  if (options.positions !== false) {
    const orgPositions = await db.jobPosition.findMany({
      where: { organizationId },
      select: { id: true, name: true, categoryKey: true, seesAllTasks: true },
    });
    for (const [i, p] of template.positions.entries()) {
      const key = positionMatchKey(p.name);
      const existing = orgPositions.find(
        (pos) =>
          pos.categoryKey === p.categoryKey &&
          (pos.name === p.name || positionMatchKey(pos.name) === key),
      );
      if (existing) {
        // Обновляем seesAllTasks если шаблон требует.
        if (p.seesAllTasks && !existing.seesAllTasks) {
          await db.jobPosition.update({
            where: { id: existing.id },
            data: { seesAllTasks: true },
          });
          positionsUpdated += 1;
        }
        continue;
      }
      const created = await db.jobPosition.create({
        data: {
          organizationId,
          name: p.name,
          categoryKey: p.categoryKey,
          sortOrder: i,
          seesAllTasks: p.seesAllTasks === true,
        },
        select: { id: true, name: true, categoryKey: true, seesAllTasks: true },
      });
      orgPositions.push(created);
      positionsCreated += 1;
    }
  }

  if (options.premises !== false) {
    // 2. Building + Rooms (для журнала уборки) + Areas (производственные зоны)
    // Помещения и цеха — на объекте, не в офисе (2026-11-24: офис у всех по
    // умолчанию; офис — место руководства).
    let building = await db.building.findFirst({
      where: { organizationId, kind: { not: OFFICE_BUILDING_KIND } },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true },
    });
    if (!building) {
      building = await db.building.create({
        data: {
          organizationId,
          name: "Основная точка",
          sortOrder: 0,
        },
        select: { id: true },
      });
      // С первым объектом открывается и офис.
      await openOrganizationOffice(organizationId, { source: options.source }).catch((error) =>
        console.error(`[${options.source}] open office failed`, error),
      );
    }
    buildingId = building.id;

    // Rooms (для уборки) и Areas (для журнальных записей) создаём
    // ОДНОВРЕМЕННО — каждая area имеет «зеркало» room, чтобы матрица
    // уборки и production-зоны имели одинаковую базу.
    for (const a of template.areas) {
      // Room
      const existingRoom = await db.room.findFirst({
        where: { buildingId, name: a.name },
      });
      if (!existingRoom) {
        await db.room.create({
          data: {
            buildingId,
            name: a.name,
            kind: a.kind,
            // Новое помещение сразу с климатом (2026-12-10).
            climateNorms: newRoomClimateNorms(),
          },
        });
      }
      // Area — цех-зеркало помещения этой точки (2026-10-17), то же правило,
      // что у POST /api/settings/rooms: цех этой точки, иначе цех без точки
      // (он получает точку); одноимённый цех другой точки — не наш.
      const existingArea = pickMirrorArea(
        await db.area.findMany({
          where: { organizationId },
          select: { id: true, name: true, buildingId: true },
        }),
        a.name,
        buildingId,
      );
      if (!existingArea) {
        await db.area.create({
          data: {
            organizationId,
            name: a.name,
            buildingId,
          },
        });
        areasCreated += 1;
      } else if (!existingArea.buildingId) {
        await db.area.update({ where: { id: existingArea.id }, data: { buildingId } });
      }
    }

    // Equipment — в помещение, которое выбрал `customizeTemplate` (холод —
    // склад/камера, УФ — цеха по кругу, фритюр — горячий цех); нет такого
    // помещения — в первое.
    const allAreas = await db.area.findMany({
      where: { organizationId },
      select: { id: true, name: true, buildingId: true },
    });
    if (allAreas.length > 0) {
      // Цех этого объекта, иначе общий (без объекта): цех другого объекта — не
      // наш, оборудование уехало бы туда (2026-12-09).
      const ownAreas = allAreas.filter((area) => area.buildingId === buildingId);
      const sharedAreas = allAreas.filter((area) => area.buildingId === null);
      const defaultAreaId = (ownAreas[0] ?? sharedAreas[0] ?? allAreas[0]).id;
      const areaIdFor = (name: string | undefined) =>
        (name && (ownAreas.find((area) => area.name === name) ?? sharedAreas.find((area) => area.name === name))?.id) || defaultAreaId;
      // Повтор ищем там, где единицы встречаются: при журналах по объектам —
      // на этом объекте и среди общего оборудования; одноимённый холодильник
      // другого объекта не мешает (src/lib/equipment-name-scope.ts).
      const perObject = (await db.organization.findUnique({ where: { id: organizationId }, select: { perLocationJournals: true } }))
        ?.perLocationJournals === true;
      for (const e of template.equipment) {
        const existing = await db.equipment.findFirst({
          where: { area: { organizationId }, name: e.name, ...(perObject ? equipmentBuildingWhere(buildingId) : {}) },
        });
        if (existing) continue;
        await db.equipment.create({
          data: {
            areaId: areaIdFor(e.areaName),
            name: e.name,
            type: e.type,
            tempMin: e.tempMin ?? null,
            tempMax: e.tempMax ?? null,
          },
        });
        equipmentCreated += 1;
      }
    }
  }

  // 3. Disabled journals — то, чего НЕТ в template.enabledJournals.
  //
  // `null` означает «шаблон про журналы ничего не говорит», и раньше мы
  // трактовали это как «включить все журналы», затирая набор по сфере и
  // ручные тумблеры. Карточка обещает добавление, а не замену — поэтому
  // при `null` набор не трогаем вовсе.
  if (options.disabledJournalCodes) {
    await db.organization.update({
      where: { id: organizationId },
      data: { disabledJournalCodes: options.disabledJournalCodes as never },
    });
  }

  return { positionsCreated, positionsUpdated, buildingId, areasCreated, equipmentCreated };
}
