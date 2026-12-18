import type { Prisma } from "@prisma/client";

import { worksAtBuilding } from "@/lib/building-scope";
import { buildingTargets } from "@/lib/building-targets";
import { db } from "@/lib/db";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { refusedInResponsibleSlot } from "@/lib/permission-presets";
import { VERIFIER_SLOT_ID } from "@/lib/journal-responsible-schemas";

/**
 * Ответственные за журналы по точкам (владелец, 2026-10-31: «ответственные по
 * точкам»).
 *
 * У организации — общая карта `Organization.journalResponsibleUsersJson`
 * ({ [journalCode]: { [slotId]: userId } }), у точки — своя
 * `Building.journalResponsibleUsersJson` того же вида. Для документа точки
 * действуют:
 *  - ответственные точки, если для журнала они заданы («своё для точки»);
 *  - иначе ответственные организации — но только те, кто работает на этой
 *    точке; слот с человеком другой точки пустой, его потом заполняет
 *    авто-подбор из сотрудников точки.
 * Документ без точки и организация без точек — карта организации как есть.
 */

export type SlotUserMap = Record<string, string | null>;
export type SlotMaps = Record<string, SlotUserMap>;

/** Карта ответственных из JSON: только объекты слотов со строками или null. */
export function parseSlotMaps(json: unknown): SlotMaps {
  if (!json || typeof json !== "object" || Array.isArray(json)) return {};
  const out: SlotMaps = {};
  for (const [code, value] of Object.entries(json as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const slots: SlotUserMap = {};
    for (const [slotId, userId] of Object.entries(value as Record<string, unknown>)) {
      slots[slotId] = typeof userId === "string" && userId.length > 0 ? userId : null;
    }
    out[code] = slots;
  }
  return out;
}

/**
 * Действующие ответственные точки (чистое ядро): своё точки по журналу или
 * организации; люди, которые на точке не работают, — пустые слоты.
 */
export function resolvePointSlots(args: {
  orgSlots: SlotMaps;
  pointSlots: SlotMaps | null;
  worksAtPoint: (userId: string) => boolean;
}): { slots: SlotMaps; ownCodes: Set<string> } {
  const codes = new Set([...Object.keys(args.orgSlots), ...Object.keys(args.pointSlots ?? {})]);
  const slots: SlotMaps = {};
  const ownCodes = new Set<string>();
  for (const code of codes) {
    const own = Boolean(args.pointSlots && Object.hasOwn(args.pointSlots, code));
    if (own) ownCodes.add(code);
    const source = (own ? args.pointSlots?.[code] : args.orgSlots[code]) ?? {};
    const filtered: SlotUserMap = {};
    for (const [slotId, userId] of Object.entries(source)) {
      filtered[slotId] = userId && args.worksAtPoint(userId) ? userId : null;
    }
    slots[code] = filtered;
  }
  return { slots, ownCodes };
}

/** Слоты, которые были заданы, но для точки опустели (человек другой точки). */
export function droppedSlotIds(source: SlotUserMap | undefined, effective: SlotUserMap | undefined): string[] {
  return Object.entries(source ?? {})
    .filter(([slotId, userId]) => Boolean(userId) && !effective?.[slotId])
    .map(([slotId]) => slotId);
}

/** «Роль» человека в слоте — для `dropSlotUsers` и проверки при записи. */
export type SlotPerson = { permissionPreset?: string | null; isRoot?: boolean | null };

/** Слот недоступен этому человеку: наблюдатель — нигде, контроль-группа — кроме «Проверяющего». */
export function slotRefuses(slotId: string, person: SlotPerson | undefined): boolean {
  return Boolean(person) && refusedInResponsibleSlot(person as SlotPerson, slotId === VERIFIER_SLOT_ID);
}

/**
 * Слоты без тех, кому слот недоступен (чистое ядро, 2026-12-18): человека
 * могли перевести в наблюдатели или контроль-группу уже после настройки
 * ответственных — такой слот считается пустым, и его заполняет обычный
 * авто-подбор. Контроль-группа «Проверяющим» остаётся: это её работа.
 */
export function dropSlotUsers(maps: SlotMaps, people: ReadonlyMap<string, SlotPerson>): SlotMaps {
  if (people.size === 0) return maps;
  const out: SlotMaps = {};
  for (const [code, slots] of Object.entries(maps)) {
    const copy: SlotUserMap = {};
    for (const [slotId, userId] of Object.entries(slots)) {
      copy[slotId] = userId && slotRefuses(slotId, people.get(userId)) ? null : userId;
    }
    out[code] = copy;
  }
  return out;
}

export type EffectiveResponsibles = {
  /** Точка, для которой посчитано; null — организация (без точек или документ без точки). */
  pointId: string | null;
  /** Ответственные организации как есть. */
  orgSlots: SlotMaps;
  /** Действующие ответственные (у точки — см. `resolvePointSlots`). */
  slots: SlotMaps;
  /** Журналы, у которых на точке свои ответственные. */
  ownCodes: Set<string>;
};

function collectUserIds(...maps: SlotMaps[]): string[] {
  const ids = new Set<string>();
  for (const map of maps) {
    for (const slots of Object.values(map)) {
      for (const userId of Object.values(slots)) if (userId) ids.add(userId);
    }
  }
  return [...ids];
}

/**
 * Ответственные за журналы для документа или экрана точки. `buildingId` не
 * точка этой организации (точки выключены, офис без журналов по точкам,
 * чужой id) — организация.
 */
export async function loadEffectiveResponsibleSlots(
  organizationId: string,
  buildingId: string | null | undefined,
): Promise<EffectiveResponsibles> {
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { journalResponsibleUsersJson: true },
  });
  const orgSlots = parseSlotMaps(org?.journalResponsibleUsersJson);
  const peopleIn = async (ids: string[]) =>
    new Map<string, SlotPerson>(
      ids.length
        ? (
            await db.user.findMany({
              where: { id: { in: ids }, organizationId },
              select: { id: true, permissionPreset: true, isRoot: true },
            })
          ).map((user) => [user.id, user] as const)
        : []
    );
  const asOrg = async (): Promise<EffectiveResponsibles> => ({
    pointId: null,
    orgSlots,
    slots: dropSlotUsers(orgSlots, await peopleIn(collectUserIds(orgSlots))),
    ownCodes: new Set(),
  });
  if (!buildingId) return asOrg();
  const targets = await buildingTargets(organizationId);
  if (!targets.includes(buildingId)) return asOrg();
  const orgBuildingIds = targets.filter((id): id is string => id !== null);
  const building = await db.building.findFirst({
    where: { id: buildingId, organizationId },
    select: { journalResponsibleUsersJson: true },
  });
  const pointSlots = building?.journalResponsibleUsersJson == null ? null : parseSlotMaps(building.journalResponsibleUsersJson);
  const userIds = collectUserIds(orgSlots, pointSlots ?? {});
  const users = userIds.length
    ? await db.user.findMany({
        where: { id: { in: userIds }, organizationId },
        select: { id: true, buildingIds: true, permissionPreset: true, isRoot: true },
      })
    : [];
  const pointsByUser = new Map(users.map((user) => [user.id, user.buildingIds ?? []]));
  const { slots, ownCodes } = resolvePointSlots({
    orgSlots,
    pointSlots,
    // Неизвестный (уволен, удалён) — не наша забота здесь: его отбрасывает
    // проверка «жив и из этой организации» у того, кто читает слоты.
    worksAtPoint: (userId) => {
      const ids = pointsByUser.get(userId);
      return !ids || worksAtBuilding(orgBuildingIds, ids, buildingId);
    },
  });
  return { pointId: buildingId, orgSlots, slots: dropSlotUsers(slots, new Map(users.map((user) => [user.id, user] as const))), ownCodes };
}

/** Действующие ответственные одного журнала для точки (или организации). */
export async function effectiveJournalSlots(
  organizationId: string,
  buildingId: string | null | undefined,
  journalCode: string,
): Promise<SlotUserMap> {
  const effective = await loadEffectiveResponsibleSlots(organizationId, buildingId);
  return { ...(effective.slots[journalCode] ?? {}) };
}

/*
 * Запись карт ответственных (2026-11-26). Карту организации и карту точки
 * пишут сохранение ответственных (`cascadeResponsibleToActiveDocuments`) и
 * архив сотрудника. Раньше каждый читал карту целиком, делал другие запросы
 * и писал её обратно — чужая запись за это время терялась, а архивный
 * сотрудник, которого параллельное сохранение успело проверить «живым»,
 * снова становился ответственным. Теперь каждая запись — в транзакции под
 * `SELECT … FOR NO KEY UPDATE` строки организации (точки), по свежему чтению, и
 * люди проверяются внутри блокировки.
 */

/** Люди не из живого состава организации (архив, чужая организация) и те, кто только смотрит, — пустые слоты. */
async function liveSlotUsers(
  tx: Prisma.TransactionClient,
  organizationId: string,
  slots: SlotUserMap,
): Promise<SlotUserMap> {
  const ids = [...new Set(Object.values(slots).filter((v): v is string => typeof v === "string" && v.length > 0))];
  if (ids.length === 0) return { ...slots };
  // Наблюдатель не сохраняется ни в один слот, контроль-группа — только
  // «Проверяющим» (2026-12-18).
  const owned = await tx.user.findMany({
    where: { id: { in: ids }, organizationId, ...ORG_ROSTER_WHERE },
    select: { id: true, permissionPreset: true, isRoot: true },
  });
  const valid = new Map(owned.map((user) => [user.id, user] as const));
  const out: SlotUserMap = {};
  for (const [slotId, userId] of Object.entries(slots)) {
    out[slotId] = userId && (!valid.has(userId) || slotRefuses(slotId, valid.get(userId))) ? null : userId;
  }
  return out;
}

/** Копия JSON-карты как есть (непонятные записи не выбрасываем). */
function rawSlotMaps(json: unknown): Record<string, unknown> {
  return json && typeof json === "object" && !Array.isArray(json) ? { ...(json as Record<string, unknown>) } : {};
}

/**
 * Записать ответственных точки по журналу; `slots = null` — убрать своё,
 * журнал снова «как у организации». Возвращает записанную (проверенную) карту.
 */
export async function savePointJournalSlots(
  organizationId: string,
  buildingId: string,
  journalCode: string,
  slots: SlotUserMap | null,
): Promise<SlotUserMap | null> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Building" WHERE id = ${buildingId} AND "organizationId" = ${organizationId} FOR NO KEY UPDATE`;
    const building = await tx.building.findFirst({
      where: { id: buildingId, organizationId },
      select: { journalResponsibleUsersJson: true },
    });
    if (!building) throw new Error("Точка не найдена");
    const clean = slots ? await liveSlotUsers(tx, organizationId, slots) : null;
    const all = parseSlotMaps(building.journalResponsibleUsersJson);
    if (clean) all[journalCode] = { ...clean };
    else delete all[journalCode];
    await tx.building.update({
      where: { id: buildingId },
      data: { journalResponsibleUsersJson: (Object.keys(all).length > 0 ? all : null) as never },
    });
    return clean;
  });
}

/** Записать ответственных организации по журналу. Возвращает проверенную карту. */
export async function saveOrgJournalSlots(
  organizationId: string,
  journalCode: string,
  slots: SlotUserMap,
): Promise<SlotUserMap> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR NO KEY UPDATE`;
    const clean = await liveSlotUsers(tx, organizationId, slots);
    const org = await tx.organization.findUnique({
      where: { id: organizationId },
      select: { journalResponsibleUsersJson: true },
    });
    const all = rawSlotMaps(org?.journalResponsibleUsersJson);
    all[journalCode] = clean;
    await tx.organization.update({
      where: { id: organizationId },
      data: { journalResponsibleUsersJson: all as never },
    });
    return clean;
  });
}

export type FreedSlots = { journalCode: string; slotIds: string[] };

/** Снять человека со всех слотов JSON-карты (чистое ядро архива). */
export function freeUserSlots(json: unknown, userId: string): { maps: Record<string, unknown>; freed: FreedSlots[] } {
  const maps = rawSlotMaps(json);
  const freed: FreedSlots[] = [];
  for (const [journalCode, slots] of Object.entries(maps)) {
    if (!slots || typeof slots !== "object" || Array.isArray(slots)) continue;
    const copy = { ...(slots as Record<string, unknown>) };
    const slotIds = Object.keys(copy).filter((slotId) => copy[slotId] === userId);
    if (slotIds.length === 0) continue;
    for (const slotId of slotIds) copy[slotId] = null;
    maps[journalCode] = copy;
    freed.push({ journalCode, slotIds });
  }
  return { maps, freed };
}

/**
 * Архив сотрудника: `archive(tx)` (archivedAt) и снятие его со слотов карты
 * организации — в одной транзакции под блокировкой строки организации.
 * Сохранение ответственных ждёт её и уже видит человека архивным.
 */
export async function archiveAndFreeOrgSlots(
  organizationId: string,
  userId: string,
  archive: (tx: Prisma.TransactionClient) => Promise<unknown>,
): Promise<FreedSlots[]> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR NO KEY UPDATE`;
    await archive(tx);
    const org = await tx.organization.findUnique({
      where: { id: organizationId },
      select: { journalResponsibleUsersJson: true },
    });
    const { maps, freed } = freeUserSlots(org?.journalResponsibleUsersJson, userId);
    if (freed.length > 0) {
      await tx.organization.update({
        where: { id: organizationId },
        data: { journalResponsibleUsersJson: maps as never },
      });
    }
    return freed;
  });
}

/** Убрать человека из ответственных всех точек организации (архив, удаление). */
export function withoutUser(maps: SlotMaps, userId: string): { maps: SlotMaps; changed: boolean } {
  let changed = false;
  const next: SlotMaps = {};
  for (const [code, slots] of Object.entries(maps)) {
    const copy: SlotUserMap = { ...slots };
    for (const [slotId, value] of Object.entries(copy)) {
      if (value === userId) {
        copy[slotId] = null;
        changed = true;
      }
    }
    next[code] = copy;
  }
  return { maps: next, changed };
}

export async function removeUserFromPointResponsibles(organizationId: string, userId: string): Promise<number> {
  const buildings = await db.building.findMany({
    where: { organizationId },
    select: { id: true },
  });
  let updated = 0;
  for (const building of buildings) {
    // Каждую точку — под блокировкой её строки и по свежему чтению, без
    // предварительной проверки вне блокировки: сохранение ответственных
    // точки, начатое до архива, могло ещё не закоммитить этого человека.
    const changed = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Building" WHERE id = ${building.id} AND "organizationId" = ${organizationId} FOR NO KEY UPDATE`;
      const fresh = await tx.building.findFirst({
        where: { id: building.id, organizationId },
        select: { journalResponsibleUsersJson: true },
      });
      if (fresh?.journalResponsibleUsersJson == null) return false;
      const next = withoutUser(parseSlotMaps(fresh.journalResponsibleUsersJson), userId);
      if (!next.changed) return false;
      await tx.building.update({ where: { id: building.id }, data: { journalResponsibleUsersJson: next.maps as never } });
      return true;
    });
    if (changed) updated += 1;
  }
  return updated;
}
