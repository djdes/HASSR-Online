import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import {
  ALL_JOURNAL_CODES,
  computeAutoJournalCodes,
  computeDisabledJournalCodes,
  getOnboardingPreset,
} from "@/lib/onboarding-presets";
import { normalizeSphere, sphereToPreset } from "@/lib/org-profile";
import { paperJournalsFor } from "@/lib/sphere-journal-rules";
import { createOrganization } from "@/lib/create-organization";
import { openOrganizationOffice } from "@/lib/organization-office.server";
import {
  DEMO_HISTORY_DAYS,
  SHARED_DEMO_ORG_ID,
  SHARED_DEMO_SPHERE,
  demoNextResetAt,
  demoOrgName,
  isDemoOverdue,
} from "@/lib/demo-organization.shared";
import {
  getDemoRoster,
  type DemoArea,
  type DemoPerson,
  type DemoRoom,
  type DemoRoster,
} from "@/lib/demo-organization-roster";
import {
  buildDemoJournalSeed,
  buildPaperJournalRows,
  paperJournalInstructor,
  type DemoJournalContext,
} from "@/lib/demo-organization-journals";
import { closeExpiredDocuments, ensureActiveDocument } from "@/lib/journal-auto-create";
import { buildJournalDocumentTitle } from "@/lib/journal-document-title";
import { hasResponsibleColumn, hasVerifierColumn } from "@/lib/paper-journal-columns";
import {
  buildDateKeys,
  toDateKey,
  type HealthEntryData,
  type HygieneEntryData,
} from "@/lib/hygiene-document";
import {
  buildColdEquipmentAutoFillEntryData,
  normalizeColdEquipmentDocumentConfig,
} from "@/lib/cold-equipment-document";
import {
  buildClimateAutoFillEntryData,
  climateCorrectionKey,
  newRoomClimateNorms,
  normalizeClimateDocumentConfig,
} from "@/lib/climate-document";
import {
  buildUvRuntimeAutoFillEntryData,
  normalizeUvRuntimeDocumentConfig,
} from "@/lib/uv-lamp-runtime-document";
import {
  DEFAULT_EQUIPMENT_TYPES,
  DEFAULT_FAT_TYPES,
  DEFAULT_QUALITY_PHRASES,
  type FryerOilEntryData,
} from "@/lib/fryer-oil-document";
import {
  normalizeCleaningVentilationConfig,
  type CleaningVentilationChecklistEntryData,
} from "@/lib/cleaning-ventilation-checklist-document";
import {
  CLEANING_SIGNATURE_ROW_ID,
  CONTROL_SIGNATURE_ROW_ID,
  applyRoomScheduleToMatrix,
  fillPastDaysNotPerformed,
  markAutoSignature,
  normalizeCleaningDocumentConfig,
  setCleaningMatrixValue,
  toRoomScheduleMap,
} from "@/lib/cleaning-document";
import {
  createIntensiveCoolingRow,
  normalizeIntensiveCoolingConfig,
} from "@/lib/intensive-cooling-document";
import {
  SANITATION_MONTHS,
  createEmptySanitationRow,
  normalizeSanitationDayConfig,
} from "@/lib/sanitation-day-document";
import {
  createEmptyConsumption,
  createEmptyReceipt,
  normalizeDisinfectantConfig,
} from "@/lib/disinfectant-document";

export {
  DEMO_HISTORY_DAYS,
  SHARED_DEMO_ORG_ID,
  demoNextResetAt,
  demoOrgName,
  isDemoOverdue,
} from "@/lib/demo-organization.shared";

/**
 * Демо-организация — песочница «как это выглядит, когда уже работает».
 *
 * Одна общая на всю платформу (2026-11-09): организация с постоянным id
 * `SHARED_DEMO_ORG_ID`, без аккаунта. Раз в сутки удаляется и ставится
 * заново со свежими данными — cron `purge-demo-orgs`, а если он не
 * отработал, то при первом входе после срока. Владелец аккаунта входит в
 * неё по членству (`POST /api/organizations/demo`); своя демо на каждый
 * аккаунт больше не создаётся, оставшиеся удаляет тот же cron.
 *
 * Что внутри (см. `demo-organization-roster.ts`):
 *   • команда с настоящими ФИО и разными должностями — управляющий,
 *     технолог, повара, зал, уборщик, кладовщик; у каждого свои выходные;
 *   • здание с помещениями и цеха с холодильниками — журналы собираются
 *     из них тем же `ensureActiveDocument`, что и ночной cron, поэтому
 *     документы ничем не отличаются от «настоящих»;
 *   • записи за последние N дней включая сегодня, и не «всё зелёное»:
 *     больничный, отпуск, холодильник +8,5 °C, жара в цехе, прогоркшее
 *     масло — с корректирующими действиями и комментариями, как их
 *     пишет живой технолог.
 *
 * Демо-сотрудники в тарифе не считаются (см. plan-limits.server.ts).
 * Чистые helper'ы (имя, срок, дни) — в demo-organization.shared.ts, их
 * импортируют и клиентские компоненты.
 */

function utcDayStart(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function addUtcDays(d: Date, days: number): Date {
  const next = new Date(d);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

/** 0=Пн … 6=Вс для ключа YYYY-MM-DD — та же шкала, что `User.weeklyDaysOff`. */
function mondayIndex(dateKey: string): number {
  return (new Date(`${dateKey}T00:00:00Z`).getUTCDay() + 6) % 7;
}

const MONTH_GENITIVE = [
  "января", "февраля", "марта", "апреля", "мая", "июня",
  "июля", "августа", "сентября", "октября", "ноября", "декабря",
];

function dayMonthGenitive(dateKey: string): string {
  const [, month, day] = dateKey.split("-");
  return `${Number(day)} ${MONTH_GENITIVE[Number(month) - 1]}`;
}

function json(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

type SeededPerson = DemoPerson & { id: string };

type EntryRow = Prisma.JournalDocumentEntryCreateManyInput;

export type SeedDemoResult = {
  positionsCreated: number;
  staffCreated: number;
  documentsCreated: number;
  entriesCreated: number;
};

/**
 * Сценарий демо-бренда (`demo-brands.ts`): свой ростер, должности с
 * доступом к журналам, несколько объектов со своими помещениями и цехами,
 * свой набор журналов и длинная история — документы по настоящим периодам
 * (месяц, полмесяца, год), прошлые закрыты, текущий в работе.
 */
export type DemoScenario = {
  roster: DemoRoster;
  positions: Array<{ name: string; category: "management" | "staff"; journalCodes: string[] }>;
  buildings: Array<{ name: string; address: string; rooms: DemoRoom[]; areas: DemoArea[] }>;
  /** Журналы, которые заполняем (порядок не важен — идём по ALL_JOURNAL_CODES). */
  codes: string[];
  /** Первый день истории; последний — сегодня. */
  historyFrom: Date;
};

/**
 * Заселяет УЖЕ созданную организацию: должности с доступом к журналам,
 * команда из ростера, здание/помещения/цеха/холодильники, документы
 * ежедневных журналов через `ensureActiveDocument` и записи за последние
 * `daysOfHistory` дней (включая сегодня) с отклонениями.
 *
 * Организация должна быть свежей: должности и люди создаются без
 * проверки на дубли, записи вставляются пачками.
 */
export async function seedDemoOrganizationData(input: {
  organizationId: string;
  /** Сфера или legacy-тип — прогоняется через sphereToPreset(). */
  sphere: string;
  /** Кто «создал» документы; по умолчанию — управляющий из ростера. */
  createdById?: string;
  /** Дополнительные люди в гигиеническом ростере. */
  extraEmployees?: Array<{ id: string; name: string }>;
  daysOfHistory?: number;
  scenario?: DemoScenario;
}): Promise<SeedDemoResult> {
  const orgId = input.organizationId;
  const orgType = sphereToPreset(input.sphere);
  const preset = getOnboardingPreset(orgType);
  const scenario = input.scenario;
  const roster = scenario?.roster ?? getDemoRoster(orgType);
  const emailSlug = `demo-${orgId.slice(-8).toLowerCase()}`;

  const now = new Date();
  const today = utcDayStart(now);
  const todayKey = toDateKey(today);
  const days = scenario
    ? Math.max(2, Math.round((today.getTime() - utcDayStart(scenario.historyFrom).getTime()) / 86_400_000) + 1)
    : Math.max(2, input.daysOfHistory ?? DEMO_HISTORY_DAYS);
  const windowStart = addUtcDays(today, -(days - 1));
  const windowKeys = buildDateKeys(windowStart, today);
  /** Ключ дня «k дней назад» (0 = сегодня); undefined если окно короче. */
  const ago = (k: number): string | undefined => windowKeys[windowKeys.length - 1 - k];
  /**
   * Наступил ли момент `dateKey HH:MM` (см. `DemoJournalContext.happened`).
   * Демо не пишет факт вперёд: сегодняшняя строка появляется, только
   * если её время уже прошло.
   */
  const happened = (dateKey: string, timeHm?: string): boolean => {
    if (!dateKey) return false;
    if (dateKey < todayKey) return true;
    if (dateKey > todayKey) return false;
    if (!timeHm) return true;
    const [h, m] = timeHm.split(":").map(Number);
    if (!Number.isFinite(h)) return true;
    const minutes = h * 60 + (Number.isFinite(m) ? m : 0);
    return minutes <= now.getHours() * 60 + now.getMinutes();
  };

  // 1. Должности — только те, что заняты в ростере. Пустые должности в
  // демо лишь шумят в /settings/users и в выборе ответственных.
  const positionNames = Array.from(new Set(roster.people.map((p) => p.position)));
  const templates = await db.journalTemplate.findMany({
    where: { isActive: true },
    select: { id: true, code: true },
  });
  const tplByCode = new Map(templates.map((t) => [t.code, t.id]));
  const positionByName = new Map<string, string>();
  let sortOrder = 0;
  for (const name of positionNames) {
    const presetPosition =
      scenario?.positions.find((p) => p.name === name) ?? preset.positions.find((p) => p.name === name);
    const created = await db.jobPosition.create({
      data: {
        organizationId: orgId,
        categoryKey: presetPosition?.category ?? "staff",
        name,
        sortOrder: sortOrder++,
      },
      select: { id: true },
    });
    positionByName.set(name, created.id);
    const journalCodes = presetPosition?.journalCodes ?? ["hygiene", "health_check"];
    const templateIds = journalCodes
      .map((code) => tplByCode.get(code))
      .filter((id): id is string => Boolean(id));
    if (templateIds.length === 0) continue;
    await db.jobPositionJournalAccess.createMany({
      data: templateIds.map((templateId) => ({
        organizationId: orgId,
        jobPositionId: positionByName.get(name)!,
        templateId,
      })),
      skipDuplicates: true,
    });
  }

  // 2. Команда. Активные — иначе не попадут ни в ростер журналов, ни в
  // список команды; в тарифе они не считаются по флагу isDemo.
  const people: SeededPerson[] = [];
  for (const person of roster.people) {
    const created = await db.user.create({
      data: {
        organizationId: orgId,
        name: person.name,
        email: `${emailSlug}-${person.phone.replace(/\D/g, "")}@wesetup.local`,
        passwordHash: "",
        role: person.role,
        phone: person.phone,
        positionTitle: person.position,
        jobPositionId: positionByName.get(person.position) ?? null,
        weeklyDaysOff: person.weeklyDaysOff,
        isActive: true,
      },
      select: { id: true },
    });
    people.push({ ...person, id: created.id });
  }
  const manager = people.find((p) => p.role === "manager") ?? people[0];
  const byDuty = (duty: DemoPerson["duty"]) => people.find((p) => p.duty === duty);
  const technologist =
    byDuty("technologist") ??
    people.find((p) => p.position === "Технолог") ??
    people.find((p) => p.role === "head_chef") ??
    manager;
  const cleaner = byDuty("cleaner") ?? people.find((p) => p.position === "Уборщик") ?? people[people.length - 1];
  const chef = byDuty("chef") ?? people.find((p) => p.role === "head_chef") ?? technologist;
  // Роли для «редких» журналов. В сферах без поваров/кладовщиков
  // (пекарня, производство) — любой линейный сотрудник, лишь бы не тот же
  // человек: unique (документ, сотрудник, день) не пустит две записи.
  const lineStaff = people.filter((p) => p.role === "cook" && p.id !== cleaner.id);
  const cook =
    byDuty("cook") ?? people.find((p) => /^Повар/.test(p.position) && p.role === "cook") ?? lineStaff[0] ?? chef;
  const storekeeper =
    byDuty("storekeeper") ??
    people.find((p) => p.position === "Кладовщик") ??
    lineStaff.find((p) => p.id !== cook.id) ??
    technologist;
  const dishwasher =
    byDuty("dishwasher") ??
    people.find((p) => p.position === "Посудомойщик") ??
    lineStaff.find((p) => p.id !== cook.id && p.id !== storekeeper.id) ??
    cleaner;

  // 3. Здание, помещения, цеха и холодильники — ДО документов: журнал
  // уборки строится из Room, холодильный — из Equipment, климат — из Area.
  const sites = scenario?.buildings ?? [
    { name: "Основное здание", address: "", rooms: roster.rooms, areas: roster.areas },
  ];
  const buildingIds: string[] = [];
  for (const [siteIndex, site] of sites.entries()) {
    const building = await db.building.create({
      data: { organizationId: orgId, name: site.name, address: site.address || null, sortOrder: siteIndex },
      select: { id: true },
    });
    buildingIds.push(building.id);
    await createSitePremises(building.id, site.rooms, site.areas);
  }
  // Офис у всех по умолчанию (2026-11-24): с первым объектом — и офис.
  await openOrganizationOffice(orgId, { source: "demo" });

  async function createSitePremises(buildingId: string, rooms: DemoRoom[], areas: DemoArea[]) {
  for (const [index, room] of rooms.entries()) {
    await db.room.create({
      data: {
        buildingId,
        name: room.name,
        kind: room.kind,
        sortOrder: index,
        detergent: room.detergent,
        currentScope: json(room.currentScope),
        generalScope: json(room.generalScope),
        currentDays: room.currentDays,
        generalDays: room.generalDays,
        // Новое помещение сразу с климатом (2026-12-10).
        climateNorms: newRoomClimateNorms(),
      },
    });
  }
  for (const area of areas) {
    await db.area.create({
      data: {
        organizationId: orgId,
        name: area.name,
        // Цех сразу в своём объекте (2026-10-17).
        buildingId,
        equipment: {
          create: area.equipment.map((item) => ({
            name: item.name,
            type: item.type,
            tempMin: item.tempMin,
            tempMax: item.tempMax,
          })),
        },
      },
    });
  }
  }

  // 4. Документы — тем же путём, что ночной cron. Период документа обычно
  // начинается 1-го или 16-го; если окно истории длиннее — сдвигаем
  // начало, чтобы прошлые дни были внутри документа, а не «до него».
  const absences = planAbsences(people, windowKeys, Boolean(scenario));
  const organization = await db.organization.findUnique({
    where: { id: orgId },
    select: { name: true },
  });
  const organizationName = organization?.name ?? demoOrgName(input.sphere);
  // Все журналы пресета, не только ежедневные: демо показывает, как
  // выглядят приёмка, бракераж, аудиты и акты «в работе». Порядок — как
  // в ALL_JOURNAL_CODES, чтобы /journals читался сверху вниз.
  const disabled = new Set(computeDisabledJournalCodes(preset));
  const presetCodes = new Set(preset.positions.flatMap((p) => p.journalCodes));
  const scenarioCodes = scenario ? new Set(scenario.codes) : null;
  const enabledCodes = ALL_JOURNAL_CODES.filter((code) =>
    scenarioCodes ? scenarioCodes.has(code) : presetCodes.has(code) && !disabled.has(code),
  );
  let documentsCreated = 0;
  let entriesCreated = 0;
  type SeedDoc = {
    id: string;
    config: Prisma.JsonValue;
    dateFrom: Date;
    dateTo: Date;
    responsibleUserId: string | null;
    template: { name: string };
  };
  const loadDoc = (id: string) =>
    db.journalDocument.findUnique({
      where: { id },
      select: { id: true, config: true, dateFrom: true, dateTo: true, responsibleUserId: true, template: { select: { name: true } } },
    });
  /**
   * Сценарий: документы по настоящим периодам — от первого дня истории до
   * сегодня, старые раньше (новый документ берёт состав из прошлого).
   * Годовой документ на всё окно один — дубли по id отбрасываем.
   */
  const periodDocuments = async (code: string): Promise<SeedDoc[]> => {
    const docs: SeedDoc[] = [];
    const seen = new Set<string>();
    let cursor = windowStart;
    for (let guard = 0; guard < 400 && cursor <= today; guard += 1) {
      const report = await ensureActiveDocument(db, {
        organizationId: orgId,
        templateCode: code,
        now: cursor.getTime() === today.getTime() ? now : new Date(cursor.getTime() + 12 * 3_600_000),
        autoFill: true,
      });
      if (!report.documentId) break;
      const doc = await loadDoc(report.documentId);
      if (!doc) break;
      if (!seen.has(doc.id)) {
        seen.add(doc.id);
        docs.push(doc);
        documentsCreated += 1;
      }
      // Дальше — день после конца этого документа (бессрочный/годовой — сразу конец).
      const next = addUtcDays(utcDayStart(doc.dateTo), 1);
      if (next <= cursor) break;
      cursor = next > today && cursor < today ? today : next;
    }
    return docs;
  };

  for (const code of enabledCodes) {
    let docs: SeedDoc[];
    if (scenario) {
      docs = await periodDocuments(code);
    } else {
      const report = await ensureActiveDocument(db, {
        organizationId: orgId,
        templateCode: code,
        now,
        autoFill: true,
      });
      if (!report.documentId) continue;
      documentsCreated += 1;
      const doc = await loadDoc(report.documentId);
      if (!doc) continue;
      docs = [doc];
    }

    for (const doc of docs) {
      const fromKey = toDateKey(doc.dateFrom);
      const toKey = toDateKey(doc.dateTo);
      // Дни истории внутри документа. Без сценария документ один — его
      // начало сдвигается к первому дню истории (как было всегда).
      const docKeys = scenario ? windowKeys.filter((key) => key >= fromKey && key <= toKey) : windowKeys;
      if (docKeys.length === 0) continue;
      const docUpdate: Prisma.JournalDocumentUpdateInput = {};
      if (!scenario && doc.dateFrom > windowStart) {
        docUpdate.dateFrom = windowStart;
        docUpdate.title = `${doc.template.name} · с ${dayMonthGenitive(
          toDateKey(windowStart),
        )} по ${dayMonthGenitive(toDateKey(doc.dateTo))}`;
      }
      const seeded = await seedDocument(code, doc, docKeys);
      if (seeded.config !== undefined) docUpdate.config = json(seeded.config);
      if (Object.keys(docUpdate).length > 0) {
        await db.journalDocument.update({ where: { id: doc.id }, data: docUpdate });
      }
    }
  }
  /** Кто ведёт журнал в демо-бренде: реестры — по ростеру, кухня — шеф, уборки — уборщик, остальное — технолог. */
  function scenarioResponsible(code: string): SeededPerson {
    const byPosition = roster.registers?.responsibles?.[code];
    const named = byPosition ? people.find((p) => p.position === byPosition) : undefined;
    if (named) return named;
    if (["finished_product", "perishable_rejection", "intensive_cooling", "fryer_oil", "daily_samples"].includes(code)) return chef;
    if (["incoming_control", "incoming_raw_materials_control", "product_writeoff"].includes(code)) return storekeeper;
    return technologist;
  }

  // Прошлые периоды — в закрытые, как их закрывает ночной cron.
  if (scenario) await closeExpiredDocuments(db, { organizationId: orgId, now });

  /**
   * Заполняет один документ за дни `docKeys`. «k дней назад» и «сегодня»
   * — от последнего дня документа: у прошлого месяца свои отклонения в
   * конце периода, а не только у текущего.
   */
  async function seedDocument(code: string, doc: SeedDoc, docKeys: string[]): Promise<{ config?: unknown }> {
    const docToday = docKeys[docKeys.length - 1];
    const docAgo = (k: number): string | undefined => docKeys[docKeys.length - 1 - k];
    const docPast = docKeys.filter((key) => key < todayKey);
    let responsible =
      people.find((p) => p.id === doc.responsibleUserId) ?? technologist;
    if (scenario) {
      // В демо-бренде журнал ведёт человек из команды (на титуле — его ФИО),
      // а не владелец аккаунта, которого автосоздание ставит по умолчанию.
      responsible = scenarioResponsible(code);
      if (doc.responsibleUserId !== responsible.id) {
        await db.journalDocument.update({
          where: { id: doc.id },
          data: { responsibleUserId: responsible.id, responsibleTitle: responsible.position },
        });
      }
    }

    let rows: EntryRow[] | null = null;
    let config: unknown = undefined;
    switch (code) {
      case "hygiene":
        rows = buildHygieneRows(
          doc.id,
          docKeys,
          absences,
          input.extraEmployees ?? [],
          scenario ? { main: technologist, backup: manager } : undefined,
        );
        break;
      case "health_check":
        rows = buildHealthRows(doc.id, docKeys, absences, input.extraEmployees ?? []);
        break;
      case "cold_equipment_control":
        rows = buildColdEquipmentRows(doc.id, doc.config, docKeys, responsible, docAgo);
        break;
      case "climate_control":
        rows = buildClimateRows(doc.id, doc.config, docKeys, responsible, docAgo);
        break;
      case "fryer_oil":
        rows = buildFryerRows(doc.id, docKeys, chef, cook, docAgo, todayKey, roster.fryerProducts);
        break;
      // Два журнала намеренно без сегодняшней записи — чтобы на /journals
      // было видно, как выглядит «ещё не заполнено», а не только зелёное.
      case "cleaning_ventilation_checklist":
        rows = buildVentilationRows(doc.id, doc.config, docPast, people, cleaner);
        break;
      case "uv_lamp_runtime":
        rows = buildUvRows(doc.id, doc.config, docPast, responsible);
        break;
      case "cleaning":
        config = await buildCleaningConfig(
          orgId,
          doc.config,
          docKeys,
          todayKey,
          docAgo,
          scenario ? { cleaner, controller: manager } : undefined,
        );
        break;
      case "intensive_cooling":
        config = buildIntensiveCoolingConfig(doc.config, docKeys, people, chef, roster.dishes, docAgo);
        break;
      case "general_cleaning":
        config = buildSanitationConfig(doc.config, today, sites.flatMap((site) => site.rooms.map((r) => r.name)), manager, cleaner);
        break;
      case "disinfectant_usage":
        config = buildDisinfectantConfig(doc.config, docKeys, technologist);
        break;
      default: {
        const seed = buildDemoJournalSeed(code, {
          documentId: doc.id,
          rawConfig: doc.config,
          docDateFrom: doc.dateFrom,
          windowKeys: docKeys,
          todayKey: docToday,
          ago: docAgo,
          happened,
          people,
          manager,
          technologist,
          chef,
          cleaner,
          cook,
          storekeeper,
          dishwasher,
          roster,
          organizationName,
        } satisfies DemoJournalContext);
        if (seed?.rows) rows = seed.rows;
        if (seed?.config !== undefined) config = seed.config;
        break;
      }
    }

    if (rows) {
      // Автосев `ensureActiveDocument` уже положил «пустые» строки на
      // период — заменяем их целиком, иначе unique (doc, employee, date)
      // отбросит наши.
      await db.journalDocumentEntry.deleteMany({ where: { documentId: doc.id } });
      if (rows.length > 0) {
        const result = await db.journalDocumentEntry.createMany({
          data: rows,
          skipDuplicates: true,
        });
        entriesCreated += result.count;
      }
    }
    return { config };
  }

  // 5. Бумажные журналы сферы (инструктажи, огнетушители) — по одному
  // активному документу с заполненными строками, подписи пустые: их
  // ставят ручкой, электронная копия — для сроков и печати.
  const paperCtx = { people, manager, technologist, chef, todayKey, ago, roster };
  // Документ — на текущий месяц, как его заводит модалка на странице журнала.
  const [demoYear, demoMonth] = todayKey.split("-").map(Number);
  const monthFrom = `${todayKey.slice(0, 7)}-01`;
  const monthTo = `${todayKey.slice(0, 7)}-${String(
    new Date(Date.UTC(demoYear, demoMonth, 0)).getUTCDate(),
  ).padStart(2, "0")}`;
  for (const journal of paperJournalsFor(normalizeSphere(input.sphere))) {
    await db.paperJournalDocument.create({
      data: {
        organizationId: orgId,
        journalId: journal.id,
        title: buildJournalDocumentTitle({
          journalName: journal.name,
          dateFrom: monthFrom,
          dateTo: monthTo,
        }),
        rows: json(buildPaperJournalRows(journal, paperCtx)),
        dateFrom: new Date(`${monthFrom}T00:00:00.000Z`),
        dateTo: new Date(`${monthTo}T00:00:00.000Z`),
        responsible: hasResponsibleColumn(journal)
          ? paperJournalInstructor(journal, paperCtx).name
          : null,
        verifier: hasVerifierColumn(journal)
          ? paperJournalInstructor(journal, paperCtx).name
          : null,
        createdById: input.createdById ?? manager.id,
      },
    });
    documentsCreated += 1;
  }

  return {
    positionsCreated: positionByName.size,
    staffCreated: people.length,
    documentsCreated,
    entriesCreated,
  };
}

// ────────────────────────────────────────────────────────────────────
// Гигиена и осмотр: выходные по правилу, один больничный, один отпуск.
// ────────────────────────────────────────────────────────────────────

type Absence = "day_off" | "vacation" | "suspended" | "sick_leave";

type AbsencePlan = {
  people: SeededPerson[];
  /** personId → dateKey → причина отсутствия. */
  byPerson: Map<string, Map<string, Absence>>;
  feverPersonId: string | null;
};

function planAbsences(people: SeededPerson[], windowKeys: string[], longHistory = false): AbsencePlan {
  const byPerson = new Map<string, Map<string, Absence>>();
  for (const person of people) {
    const map = new Map<string, Absence>();
    for (const key of windowKeys) {
      if (person.weeklyDaysOff.includes(mondayIndex(key))) map.set(key, "day_off");
    }
    byPerson.set(person.id, map);
  }

  // Больничный: линейный сотрудник с температурой на осмотре три дня
  // назад — отстранён, два дня болел, сегодня снова на смене.
  const sick = people.find((p) => p.role === "cook");
  const sickKeys = windowKeys.slice(-4, -1);
  if (sick && sickKeys.length === 3) {
    const map = byPerson.get(sick.id)!;
    map.set(sickKeys[0], "suspended");
    map.set(sickKeys[1], "sick_leave");
    map.set(sickKeys[2], "sick_leave");
  }

  // Отпуск: кто-то из зала на всё окно — так выглядит «Отп» в сетке.
  // На длинной истории (демо-бренды) — две недели месяц назад, и ещё один
  // больничный в первом месяце: два месяца без единого отсутствия не бывает.
  const onVacation =
    [...people].reverse().find((p) => p.role === "waiter" && p.id !== sick?.id) ??
    [...people].reverse().find((p) => p.role !== "manager" && p.id !== sick?.id);
  if (onVacation) {
    const map = byPerson.get(onVacation.id)!;
    const vacationKeys = longHistory ? windowKeys.slice(-44, -30) : windowKeys;
    for (const key of vacationKeys) map.set(key, "vacation");
  }
  if (longHistory) {
    const second = people.filter((p) => p.role !== "manager" && p.id !== sick?.id && p.id !== onVacation?.id)[1];
    const keys = windowKeys.slice(12, 17);
    if (second && keys.length === 5) {
      const map = byPerson.get(second.id)!;
      map.set(keys[0], "suspended");
      for (const key of keys.slice(1)) map.set(key, "sick_leave");
    }
  }

  return { people, byPerson, feverPersonId: sick?.id ?? null };
}

function buildHygieneRows(
  documentId: string,
  windowKeys: string[],
  plan: AbsencePlan,
  extra: Array<{ id: string; name: string }>,
  verifiers?: { main: SeededPerson; backup: SeededPerson },
): EntryRow[] {
  const rows: EntryRow[] = [];
  const everyone = [...extra.map((e) => e.id), ...plan.people.map((p) => p.id)];
  for (const [index, employeeId] of everyone.entries()) {
    const absences = plan.byPerson.get(employeeId);
    for (const key of windowKeys) {
      const absence = absences?.get(key);
      const base: HygieneEntryData = absence
        ? { status: absence, temperatureAbove37: absence === "suspended" }
        : { status: "healthy", temperatureAbove37: false };
      // Форма Приложения №1 (hygieneFormVersion 2): три подписи сотрудника по
      // QR перед сменой и допуск ответственного — иначе графы бланка пустые.
      let data: Record<string, unknown> = { ...base };
      if (verifiers && (!absence || absence === "suspended")) {
        const verifier = verifiers.main.id === employeeId ? verifiers.backup : verifiers.main;
        const minute = 40 + ((index * 7) % 18);
        const suspended = absence === "suspended";
        data = {
          ...base,
          confirmations: { temperature: !suspended, infection: true, respiratorySkin: true },
          source: "qr",
          confirmedAt: `07:${String(minute).padStart(2, "0")}`,
          verification: {
            result: suspended ? "suspended" : "admitted",
            byUserId: verifier.id,
            byName: verifier.name,
            byTitle: verifier.position,
            at: `07:${String(Math.min(59, minute + 2)).padStart(2, "0")}`,
            method: "qr",
          },
        };
      }
      rows.push({ documentId, employeeId, date: new Date(key), data: json(data) });
    }
  }
  return rows;
}

function buildHealthRows(
  documentId: string,
  windowKeys: string[],
  plan: AbsencePlan,
  extra: Array<{ id: string; name: string }>,
): EntryRow[] {
  const rows: EntryRow[] = [];
  const everyone = [...extra.map((e) => e.id), ...plan.people.map((p) => p.id)];
  for (const employeeId of everyone) {
    const absences = plan.byPerson.get(employeeId);
    for (const key of windowKeys) {
      const absence = absences?.get(key);
      if (absence === "suspended") {
        const data: HealthEntryData = {
          signed: false,
          measures:
            "Температура 37,4 °C, жалобы на слабость — отстранён от работы, направлен в поликлинику",
        };
        rows.push({ documentId, employeeId, date: new Date(key), data: json(data) });
        continue;
      }
      if (absence) continue;
      const data: HealthEntryData = { signed: true, measures: null };
      rows.push({ documentId, employeeId, date: new Date(key), data: json(data) });
    }
  }
  return rows;
}

// ────────────────────────────────────────────────────────────────────
// Журналы «одна строка в день» с отклонениями.
// ────────────────────────────────────────────────────────────────────

function buildColdEquipmentRows(
  documentId: string,
  rawConfig: unknown,
  windowKeys: string[],
  responsible: SeededPerson,
  ago: (k: number) => string | undefined,
): EntryRow[] {
  const config = normalizeColdEquipmentDocumentConfig(rawConfig);
  if (config.equipment.length === 0) return [];
  const fridge =
    config.equipment.find((item) => item.min != null && item.min >= 0) ?? config.equipment[0];
  const freezer = config.equipment.find((item) => item.max != null && item.max < 0);
  const rows: EntryRow[] = [];
  for (const dateKey of windowKeys) {
    const data = buildColdEquipmentAutoFillEntryData({
      config,
      dateKey,
      responsibleTitle: responsible.name,
    });
    if (dateKey === ago(2)) {
      data.temperatures[fridge.id] = Math.round(((fridge.max ?? 4) + 4.5) * 10) / 10;
      data.corrections = {
        ...data.corrections,
        [fridge.id]:
          "Дверца неплотно закрыта после приёмки товара. Уплотнитель проверен, продукты осмотрены — без признаков порчи. Повторный замер через 2 часа: +3,5 °C.",
      };
    }
    if (freezer && dateKey === ago(1)) {
      data.temperatures[freezer.id] = -14;
      data.corrections = {
        ...data.corrections,
        [freezer.id]:
          "Плановая разморозка. Продукты на время переложены в соседний ларь. После включения −19 °C, вызов мастера не потребовался.",
      };
    }
    rows.push({ documentId, employeeId: responsible.id, date: new Date(dateKey), data: json(data) });
  }
  return rows;
}

function buildClimateRows(
  documentId: string,
  rawConfig: unknown,
  windowKeys: string[],
  responsible: SeededPerson,
  ago: (k: number) => string | undefined,
): EntryRow[] {
  const config = normalizeClimateDocumentConfig(rawConfig);
  if (config.rooms.length === 0 || config.controlTimes.length === 0) return [];
  const hotRoom = config.rooms[0];
  const lastTime = config.controlTimes[config.controlTimes.length - 1];
  const humidRoom = config.rooms[1] ?? config.rooms[0];
  const firstTime = config.controlTimes[0];
  const rows: EntryRow[] = [];
  for (const dateKey of windowKeys) {
    const data = buildClimateAutoFillEntryData({
      config,
      dateKey,
      responsibleTitle: responsible.name,
    });
    if (dateKey === ago(3) && hotRoom.temperature.enabled && hotRoom.temperature.max != null) {
      data.measurements[hotRoom.id][lastTime].temperature = hotRoom.temperature.max + 2.5;
      data.corrections = {
        ...data.corrections,
        [climateCorrectionKey(hotRoom.id, lastTime, "temperature")]:
          "Жара на улице, кондиционер не справлялся. Приточную вентиляцию включили на максимум, к вечеру +24 °C.",
      };
    }
    if (dateKey === ago(5) && humidRoom.humidity.enabled && humidRoom.humidity.max != null) {
      data.measurements[humidRoom.id][firstTime].humidity = humidRoom.humidity.max + 6;
      data.corrections = {
        ...data.corrections,
        [climateCorrectionKey(humidRoom.id, firstTime, "humidity")]:
          "После влажной уборки. Проветрили 20 минут, повторный замер — 62 %.",
      };
    }
    rows.push({ documentId, employeeId: responsible.id, date: new Date(dateKey), data: json(data) });
  }
  return rows;
}

/**
 * Фритюр: две фритюрницы, у каждой своя жизнь масла. №1 (шеф) — на
 * пальмовом, масло служит ~4 дня и меняется по горькому привкусу;
 * №2 (повар) — на подсолнечном под картофель фри, меняется через день.
 * Сегодня обе фритюрницы запущены, но смена ещё идёт — конец дня пуст.
 * Unique (документ, сотрудник, день) — поэтому за каждой фритюрницей
 * закреплён свой человек.
 */
function buildFryerRows(
  documentId: string,
  windowKeys: string[],
  chef: SeededPerson,
  cook: SeededPerson,
  _ago: (k: number) => string | undefined,
  todayKey: string,
  products?: [string[], string[]],
): EntryRow[] {
  const rows: EntryRow[] = [];
  const [good, lightColor, amber, weakTaste, bitter] = DEFAULT_QUALITY_PHRASES;
  const fryers: Array<{
    equipment: string;
    person: SeededPerson;
    fat: string;
    products: string[];
    /** Через сколько дней масло меняют; последний день цикла — «к утилизации». */
    cycleDays: number;
    loadKg: number;
    startHour: number;
    endHour: number;
  }> = [
    {
      equipment: DEFAULT_EQUIPMENT_TYPES[0],
      person: chef,
      fat: DEFAULT_FAT_TYPES[1],
      products: products?.[0] ?? ["Куриные крылышки", "Наггетсы", "Креветки в кляре", "Луковые кольца"],
      cycleDays: 4,
      loadKg: 10,
      startHour: 10,
      endHour: 22,
    },
    {
      equipment: DEFAULT_EQUIPMENT_TYPES[1],
      person: cook === chef ? chef : cook,
      fat: DEFAULT_FAT_TYPES[0],
      products: products?.[1] ?? ["Картофель фри", "Сырные палочки", "Картофель фри"],
      cycleDays: 2,
      loadKg: 8,
      startHour: 11,
      endHour: 23,
    },
  ];
  // Обе фритюрницы на одном человеке (сфера без поваров) — вторую не
  // ведём, иначе unique-ключ отбросит половину строк.
  const active = fryers[0].person.id === fryers[1].person.id ? fryers.slice(0, 1) : fryers;

  for (const fryer of active) {
    windowKeys.forEach((dateKey, index) => {
      const dayInCycle = index % fryer.cycleDays; // 0 — свежее масло
      const lastDay = dayInCycle === fryer.cycleDays - 1;
      const isToday = dateKey === todayKey;
      const fresh = dayInCycle === 0;
      const qualityStart = fresh ? 5 : dayInCycle === 1 ? 4 : 3;
      const qualityEnd = lastDay ? 2 : dayInCycle === 0 ? 4 : 3;
      // Переходящий остаток — что осталось со вчера: продукт уносит
      // ~1,5 кг в день. В день свежей закладки остатка нет, в последний
      // день цикла остаток сливается целиком.
      const carryoverKg = fresh ? 0 : fryer.loadKg - 1.5 * dayInCycle;
      const disposedKg = lastDay ? Math.max(carryoverKg - 1.5, 1) : 0;
      const data: FryerOilEntryData = {
        startDate: dateKey,
        startHour: fryer.startHour,
        startMinute: fresh ? 0 : 30,
        fatType: fryer.fat,
        qualityStart,
        qualityStartNote: fresh
          ? `${good}. Залито свежее, ${fryer.loadKg} кг`
          : dayInCycle === 1
            ? lightColor
            : weakTaste,
        equipmentType: fryer.equipment,
        productType: fryer.products[index % fryer.products.length],
        endHour: isToday ? null : fryer.endHour,
        endMinute: isToday ? null : 0,
        qualityEnd: isToday ? null : qualityEnd,
        qualityEndNote: isToday
          ? ""
          : lastDay
            ? `${bitter}. Масло слито (${disposedKg} кг), ванна промыта, завтра — свежее.`
            : dayInCycle === 0
              ? amber
              : weakTaste,
        carryoverKg,
        disposedKg: isToday ? 0 : disposedKg,
        controllerName: chef.name,
      };
      rows.push({
        documentId,
        employeeId: fryer.person.id,
        date: new Date(dateKey),
        data: json(data),
      });
    });
  }
  return rows;
}

function buildVentilationRows(
  documentId: string,
  rawConfig: unknown,
  windowKeys: string[],
  people: SeededPerson[],
  cleaner: SeededPerson,
): EntryRow[] {
  const config = normalizeCleaningVentilationConfig(
    rawConfig,
    people.map((p) => ({ id: p.id, name: p.name, role: p.role })),
  );
  const employeeId = config.mainResponsibleUserId || cleaner.id;
  const rows: EntryRow[] = [];
  for (const dateKey of windowKeys) {
    const data: CleaningVentilationChecklistEntryData = { procedures: {}, responsibleUserId: employeeId };
    for (const procedure of config.procedures) {
      if (!procedure.enabled) continue;
      data.procedures[procedure.id] = [...procedure.times];
    }
    rows.push({ documentId, employeeId, date: new Date(dateKey), data: json(data) });
  }
  return rows;
}

function buildUvRows(
  documentId: string,
  rawConfig: unknown,
  windowKeys: string[],
  responsible: SeededPerson,
): EntryRow[] {
  const config = normalizeUvRuntimeDocumentConfig(rawConfig);
  return windowKeys.map((dateKey) => ({
    documentId,
    employeeId: responsible.id,
    date: new Date(dateKey),
    data: json(buildUvRuntimeAutoFillEntryData(config.spec)),
  }));
}

// ────────────────────────────────────────────────────────────────────
// Журналы, которые живут в config документа.
// ────────────────────────────────────────────────────────────────────

/** Уборка: план Т/Г по расписанию помещений на всё окно, подписи, один пропуск. */
async function buildCleaningConfig(
  organizationId: string,
  rawConfig: unknown,
  windowKeys: string[],
  todayKey: string,
  ago: (k: number) => string | undefined,
  team?: { cleaner: SeededPerson; controller: SeededPerson },
): Promise<unknown> {
  const dbRooms = await db.room.findMany({
    where: { building: { organizationId } },
    select: {
      id: true,
      kind: true,
      sortOrder: true,
      currentDays: true,
      generalDays: true,
      currentScheduleType: true,
      generalScheduleType: true,
      currentMonthDays: true,
      generalMonthDays: true,
    },
    orderBy: { sortOrder: "asc" },
  });
  let config = normalizeCleaningDocumentConfig(rawConfig);
  if (team) {
    // Демо-бренд: убирает уборщик, контролирует руководитель — а не владелец
    // аккаунта, которого автосоздание ставит в оба слота.
    const assign = (slot: (typeof config.cleaningResponsibles)[number] | undefined, person: SeededPerson) =>
      slot ? { ...slot, userId: person.id, userName: person.name, title: person.position } : slot;
    const cleaning = assign(config.cleaningResponsibles[0], team.cleaner);
    const control = assign(config.controlResponsibles[0], team.controller);
    config = {
      ...config,
      cleaningResponsibles: cleaning ? [cleaning, ...config.cleaningResponsibles.slice(1)] : config.cleaningResponsibles,
      controlResponsibles: control ? [control, ...config.controlResponsibles.slice(1)] : config.controlResponsibles,
      // Режим «по помещениям»: пул уборщиков и их коды С1 — печать берёт имя отсюда.
      ...(config.cleaningMode === "rooms"
        ? {
            selectedCleanerUserIds: [team.cleaner.id],
            cleanerCodeByUserId: { [team.cleaner.id]: 1 },
            cleanerNameByUserId: { [team.cleaner.id]: team.cleaner.name },
            cleanerByRoomId: {},
            controlCodeByUserId: { [team.controller.id]: 1 },
            controlNameByUserId: { [team.controller.id]: team.controller.name },
          }
        : {}),
    };
  }
  config = applyRoomScheduleToMatrix(config, windowKeys, "fill-empty", toRoomScheduleMap(dbRooms));
  config = fillPastDaysNotPerformed(config, windowKeys, { todayKey });

  // Один честный пропуск: склад не убрали — в сетке «/» вместо «Т».
  const skipped = dbRooms.find((room) => room.kind === "storage") ?? dbRooms[dbRooms.length - 1];
  const skippedKey = ago(3);
  if (skipped && skippedKey && config.matrix[skipped.id]?.[skippedKey]) {
    config = setCleaningMatrixValue({ config, rowId: skipped.id, dateKey: skippedKey, value: "/" });
  }

  const cleaningCode = config.cleaningResponsibles[0]?.code;
  const controlCode = config.controlResponsibles[0]?.code;
  for (const dateKey of windowKeys) {
    if (cleaningCode) {
      config = setCleaningMatrixValue({
        config,
        rowId: CLEANING_SIGNATURE_ROW_ID,
        dateKey,
        value: markAutoSignature(cleaningCode),
      });
    }
    if (controlCode) {
      config = setCleaningMatrixValue({
        config,
        rowId: CONTROL_SIGNATURE_ROW_ID,
        dateKey,
        value: markAutoSignature(controlCode),
      });
    }
  }
  return config;
}

/** Интенсивное охлаждение: по блюду-два в рабочий день, одна партия в брак. */
function buildIntensiveCoolingConfig(
  rawConfig: unknown,
  windowKeys: string[],
  people: SeededPerson[],
  chef: SeededPerson,
  dishes: string[],
  ago: (k: number) => string | undefined,
): unknown {
  const config = normalizeIntensiveCoolingConfig(
    rawConfig,
    people.map((p) => ({ id: p.id, name: p.name, role: p.role })),
  );
  const badKey = ago(2);
  const rows = windowKeys.flatMap((dateKey, dayIndex) => {
    const perDay = dayIndex % 2 === 0 ? 2 : 1;
    return Array.from({ length: perDay }, (_, slot) => {
      const dish = dishes[(dayIndex * 2 + slot) % dishes.length];
      const isBad = dateKey === badKey && slot === 0;
      return createIntensiveCoolingRow({
        productionDate: dateKey,
        productionHour: slot === 0 ? "11" : "15",
        productionMinute: slot === 0 ? "30" : "10",
        dishName: dish,
        startTemperature: slot === 0 ? "78" : "82",
        endTemperature: isBad ? "12" : "4",
        correctiveAction: isBad
          ? "Охлаждение шло дольше 4 часов — партия утилизирована, шокфризер проверен мастером, датчик заменён."
          : "",
        comment: isBad ? "Компрессор шокфризера включился с задержкой" : "",
        responsibleTitle: chef.name,
        responsibleUserId: chef.id,
      });
    });
  });
  return { ...config, rows, dishSuggestions: Array.from(new Set([...dishes, ...config.dishSuggestions])) };
}

/**
 * Санитарный день: план на год (последняя суббота месяца), выполнено —
 * за прошедшие месяцы. Уборки — отдельными датами (2026-09-22), строки
 * plan/fact пересчитывает нормализатор.
 */
function buildSanitationConfig(
  rawConfig: unknown,
  today: Date,
  roomNames: string[],
  manager: SeededPerson,
  cleaner: SeededPerson,
): unknown {
  const config = normalizeSanitationDayConfig(rawConfig);
  const year = today.getUTCFullYear();
  const currentMonth = today.getUTCMonth();
  const rows = roomNames.map((name) => {
    const row = createEmptySanitationRow(name);
    const cleanings = SANITATION_MONTHS.map((_month, index) => {
      const date = `${year}-${String(index + 1).padStart(2, "0")}-${String(
        lastWeekdayOfMonth(year, index, 6),
      ).padStart(2, "0")}`;
      const done = index < currentMonth;
      return {
        id: `p:${date}`,
        planned: date,
        done: done ? date : null,
        ...(done ? { doneBy: cleaner.id, doneSource: "manual" as const } : {}),
      };
    });
    // Строки plan/fact не передаём: их пересчитает нормализатор из уборок.
    return { id: row.id, roomName: row.roomName, cleanings };
  });
  return normalizeSanitationDayConfig({
    ...config,
    year,
    approveRole: manager.position,
    approveEmployeeId: manager.id,
    approveEmployee: manager.name,
    responsibleRole: cleaner.position,
    responsibleEmployeeId: cleaner.id,
    responsibleEmployee: cleaner.name,
    rows,
  });
}

/** День месяца последнего вхождения дня недели (JS: 0=Вс … 6=Сб). */
function lastWeekdayOfMonth(year: number, month: number, jsWeekday: number): number {
  const last = new Date(Date.UTC(year, month + 1, 0));
  const shift = (last.getUTCDay() - jsWeekday + 7) % 7;
  return last.getUTCDate() - shift;
}

/** Дезсредства: приход в начале окна, расход за окно с остатком. */
function buildDisinfectantConfig(
  rawConfig: unknown,
  windowKeys: string[],
  responsible: SeededPerson,
): unknown {
  const config = normalizeDisinfectantConfig(rawConfig);
  const role = responsible.position;
  const first = windowKeys[0];
  const last = windowKeys[windowKeys.length - 1];
  const receipts = [
    { name: "Ника-2", quantity: 5, unit: "l" as const, expiry: 2 },
    { name: "Абактерил-хлор", quantity: 3, unit: "kg" as const, expiry: 3 },
  ].map((item) => ({
    ...createEmptyReceipt(role, responsible.name, responsible.id),
    date: first,
    disinfectantName: item.name,
    quantity: item.quantity,
    unit: item.unit,
    expiryDate: `${Number(first.slice(0, 4)) + item.expiry}${first.slice(4)}`,
  }));
  const consumptions = [
    { name: "Ника-2", received: 5, consumed: 1.5, unit: "l" as const },
    { name: "Абактерил-хлор", received: 3, consumed: 0.6, unit: "kg" as const },
  ].map((item) => ({
    ...createEmptyConsumption(role, responsible.name, responsible.id),
    periodFrom: first,
    periodTo: last,
    disinfectantName: item.name,
    totalReceived: item.received,
    totalReceivedUnit: item.unit,
    totalConsumed: item.consumed,
    totalConsumedUnit: item.unit,
    remainder: Math.round((item.received - item.consumed) * 10) / 10,
    remainderUnit: item.unit,
  }));
  return {
    ...config,
    responsibleRole: role,
    responsibleEmployeeId: responsible.id,
    responsibleEmployee: responsible.name,
    receipts,
    consumptions,
  };
}

// ────────────────────────────────────────────────────────────────────
// Жизненный цикл общей демо.
// ────────────────────────────────────────────────────────────────────

export type DeleteDemoResult = { staff: number; documents: number; entries: number };

/** Счётчики удаляемого — для аудита. */
export async function countDemoOrganization(organizationId: string): Promise<DeleteDemoResult> {
  const [staff, documents, entries] = await Promise.all([
    db.user.count({ where: { organizationId } }),
    db.journalDocument.count({ where: { organizationId } }),
    db.journalDocumentEntry.count({ where: { document: { organizationId } } }),
  ]);
  return { staff, documents, entries };
}

/**
 * Удаляет демо целиком. Все org-скоупные таблицы каскадятся с
 * Organization; TF-интеграции у демо не бывает, поэтому обход задач в
 * TasksFlow (как у ROOT-удаления) не нужен.
 */
export async function deleteDemoOrganization(organizationId: string): Promise<DeleteDemoResult> {
  const counts = await countDemoOrganization(organizationId);
  // `isDemo: true` в where — страховка от удаления боевой организации
  // по подставленному id: Prisma бросит P2025, а не снесёт данные.
  await db.organization.delete({ where: { id: organizationId, isDemo: true } });
  return counts;
}

export type InstallDemoResult = {
  organizationId: string;
  name: string;
  /** Что было в демо до переустановки; null — демо не существовала. */
  removed: DeleteDemoResult | null;
  seed: SeedDemoResult;
  durationMs: number;
};

/**
 * Одна переустановка на процесс: вход в просроченную демо и cron не должны
 * ставить её дважды одновременно.
 */
let installing: Promise<InstallDemoResult> | null = null;

/**
 * Переустановить общую демо: удалить прежнюю и поставить заново под тем же
 * id со свежими данными. Членства удаляются вместе с организацией — гости
 * возвращаются в свои организации и входят в демо заново.
 */
export function reinstallSharedDemoOrganization(): Promise<InstallDemoResult> {
  if (!installing) {
    installing = installSharedDemo().finally(() => {
      installing = null;
    });
  }
  return installing;
}

async function installSharedDemo(): Promise<InstallDemoResult> {
  const t0 = Date.now();
  const existing = await db.organization.findUnique({
    where: { id: SHARED_DEMO_ORG_ID },
    select: { isDemo: true },
  });
  // Организация с этим id, но не демо — чужие данные: не трогаем.
  if (existing && !existing.isDemo) {
    throw new Error(`Organization "${SHARED_DEMO_ORG_ID}" exists and is not a demo`);
  }
  const removed = existing ? await deleteDemoOrganization(SHARED_DEMO_ORG_ID) : null;

  const sphere = SHARED_DEMO_SPHERE;
  const name = demoOrgName(sphere);
  const preset = getOnboardingPreset(sphereToPreset(sphere));
  await createOrganization({
    id: SHARED_DEMO_ORG_ID,
    name,
    sphere,
    accountId: null,
    ownerUserId: null,
    demo: {
      // Срок выставляем сразу: параллельный вход видит свежую демо и не
      // запускает вторую установку, пока идёт заселение.
      expiresAt: demoNextResetAt(new Date()),
      // Ежедневные журналы продолжают заводиться cron'ом.
      autoJournalCodes: computeAutoJournalCodes(preset),
      // createOrganization включает только «обязательные по закону» для
      // сферы; демо должно показать весь набор пресета, иначе половина
      // заполненных журналов спрятана за «выключено».
      disabledJournalCodes: computeDisabledJournalCodes(preset),
    },
  });

  const seed = await seedDemoOrganizationData({ organizationId: SHARED_DEMO_ORG_ID, sphere });
  return { organizationId: SHARED_DEMO_ORG_ID, name, removed, seed, durationMs: Date.now() - t0 };
}

/**
 * Общая демо, готовая ко входу: нет её или вышел срок (cron не отработал) —
 * ставим заново, иначе отдаём как есть.
 */
export async function ensureSharedDemoOrganization(
  now: Date = new Date(),
): Promise<{ organizationId: string; installed: InstallDemoResult | null }> {
  const existing = await db.organization.findUnique({
    where: { id: SHARED_DEMO_ORG_ID },
    select: { isDemo: true, demoExpiresAt: true },
  });
  if (existing?.isDemo && !isDemoOverdue(existing.demoExpiresAt, now)) {
    return { organizationId: SHARED_DEMO_ORG_ID, installed: null };
  }
  try {
    return { organizationId: SHARED_DEMO_ORG_ID, installed: await reinstallSharedDemoOrganization() };
  } catch (error) {
    // Другой процесс поставил демо в тот же момент (P2002 на id) — она есть.
    const fresh = await db.organization.findUnique({
      where: { id: SHARED_DEMO_ORG_ID },
      select: { isDemo: true, demoExpiresAt: true },
    });
    if (fresh?.isDemo && !isDemoOverdue(fresh.demoExpiresAt, now)) {
      return { organizationId: SHARED_DEMO_ORG_ID, installed: null };
    }
    throw error;
  }
}

/** Вход в общую демо: членство гостя. Организацию не создаёт. */
export async function joinSharedDemoOrganization(userId: string): Promise<void> {
  await db.organizationMember.upsert({
    where: { userId_organizationId: { userId, organizationId: SHARED_DEMO_ORG_ID } },
    create: { userId, organizationId: SHARED_DEMO_ORG_ID, role: "manager" },
    update: {},
  });
}

/**
 * Прежние демо — свои на каждый аккаунт (до 2026-11-09) и ROOT-песочницы с
 * флагом `isDemo`. Удаляем не больше `take` за раз: удаление одной занимает
 * секунды. `accountId` — только демо этого аккаунта.
 */
export async function purgeLegacyDemoOrganizations(options: {
  take: number;
  accountId?: string;
  now?: Date;
}): Promise<{ deleted: Array<{ id: string; name: string; accountId: string | null } & DeleteDemoResult>; failed: number }> {
  const now = options.now ?? new Date();
  const legacy = await db.organization.findMany({
    where: {
      isDemo: true,
      id: { not: SHARED_DEMO_ORG_ID },
      // Личная демо лида (CRM «Демо-кабинет», 2026-12-11) живёт до своего
      // срока; удаляем только без срока или с прошедшим.
      OR: [{ demoExpiresAt: null }, { demoExpiresAt: { lte: now } }],
      ...(options.accountId ? { accountId: options.accountId } : {}),
    },
    select: { id: true, name: true, accountId: true },
    orderBy: { createdAt: "asc" },
    take: options.take,
  });
  const deleted: Array<{ id: string; name: string; accountId: string | null } & DeleteDemoResult> = [];
  let failed = 0;
  for (const org of legacy) {
    try {
      // Кто работал в этой демо, возвращается в домашнюю организацию.
      await db.user.updateMany({
        where: { lastActiveOrganizationId: org.id },
        data: { lastActiveOrganizationId: null },
      });
      // Лид, чья личная демо истекла, снова лид без кабинета: менеджер может
      // выдать новую демо или подключить его.
      await db.crmContact.updateMany({
        where: { organizationId: org.id },
        data: { organizationId: null, userId: null },
      });
      deleted.push({ ...org, ...(await deleteDemoOrganization(org.id)) });
    } catch (error) {
      // Одна упавшая демо не останавливает остальные — их подберёт
      // следующий прогон.
      failed += 1;
      console.error("[demo] legacy purge failed", org.id, error);
    }
  }
  return { deleted, failed };
}
