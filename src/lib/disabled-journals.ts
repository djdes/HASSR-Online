import { db } from "@/lib/db";
import {
  disabledAfter,
  planJournalCodeToggle,
  planJournalSetWrite,
  planPointJournalToggle,
  scopedDisabledCodes,
  type PointJournalPlan,
  type PointJournalSets,
} from "@/lib/point-journals";
import { PAPER_JOURNALS } from "@/lib/sphere-journal-rules";

/**
 * Свой набор выключенных журналов точки (слитая организация,
 * `Building.disabledJournalCodes`); у точки без своего набора — null.
 */
async function ownBuildingDisabledCodes(organizationId: string, buildingId: string | null | undefined): Promise<unknown> {
  if (!buildingId) return null;
  const building = await db.building.findFirst({
    where: { id: buildingId, organizationId },
    select: { disabledJournalCodes: true },
  });
  return building?.disabledJournalCodes ?? null;
}

/**
 * Returns the set of journal template codes the organization has toggled
 * off in /settings/journals. Empty set = every journal is enabled
 * (default for newly-registered orgs). С точкой, у которой свой набор, —
 * набор точки.
 */
export async function getDisabledJournalCodes(
  organizationId: string,
  buildingId?: string | null
): Promise<Set<string>> {
  const own = await ownBuildingDisabledCodes(organizationId, buildingId);
  if (own !== null) return parseDisabledCodes(own);
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { disabledJournalCodes: true },
  });
  return parseDisabledCodes(org?.disabledJournalCodes);
}

/**
 * Pure parser — use when the caller already loaded the organization
 * row (e.g. the dashboard, which selects many fields at once).
 */
export function parseDisabledCodes(raw: unknown): Set<string> {
  if (!Array.isArray(raw)) return new Set();
  const out = new Set<string>();
  for (const value of raw) {
    if (typeof value === "string" && value.length > 0) out.add(value);
  }
  return out;
}

type JournalSetField = "disabledJournalCodes" | "disabledPaperJournalIds";

function journalSetData(field: JournalSetField, value: string[]) {
  return field === "disabledJournalCodes" ? { disabledJournalCodes: value } : { disabledPaperJournalIds: value };
}

/**
 * Записать набор (`planJournalSetWrite`, 2026-11-01). `pointId` — точка из
 * шапки (`viewedPointId`): правится только её набор, остальные точки
 * сохраняют свой. null — вся организация: изменения расходятся на
 * организацию и на все точки со своим набором. Возвращает набор, который
 * теперь видит выбранное место.
 *
 * Наборы читаются под блокировкой строки организации (2026-11-26): план
 * считается по свежему состоянию, и два одновременных сохранения (экран
 * настроек, переключатель на странице журнала) не стирают друг друга.
 * `plan` возвращает null, если менять нечего.
 */
async function writeJournalSet(
  organizationId: string,
  field: JournalSetField,
  pointId: string | null,
  plan: (sets: PointJournalSets, target: string | null) => PointJournalPlan | null,
): Promise<{ disabled: string[]; changed: boolean }> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR NO KEY UPDATE`;
    const organization = await tx.organization.findUnique({
      where: { id: organizationId },
      select: { disabledJournalCodes: true, disabledPaperJournalIds: true },
    });
    const buildings = await tx.building.findMany({
      where: { organizationId },
      select: { id: true, disabledJournalCodes: true, disabledPaperJournalIds: true },
    });
    const sets: PointJournalSets = {
      orgDisabled: [...parseDisabledCodes(organization?.[field])],
      buildings: buildings.map((building) => ({
        id: building.id,
        disabled: building[field] === null ? null : [...parseDisabledCodes(building[field])],
      })),
    };
    const target = pointId && sets.buildings.some((building) => building.id === pointId) ? pointId : null;
    const next = plan(sets, target);
    if (!next) return { disabled: scopedDisabledCodes(sets, target), changed: false };
    await tx.organization.update({ where: { id: organizationId }, data: journalSetData(field, next.orgDisabled) });
    for (const building of next.buildings) {
      await tx.building.update({ where: { id: building.id }, data: journalSetData(field, building.disabled) });
    }
    return { disabled: disabledAfter(next, sets, target), changed: true };
  });
}

/**
 * Write back the set. Wipes whatever was there — caller is responsible
 * for sending the full desired list. Returns the normalized array that
 * was stored (dedup + strings only), useful for echoing back to the UI.
 *
 * `pointId` — точка из шапки (`viewedPointId`), null — вся организация
 * (см. `writeJournalSet`). Журнал, включённый на точке, включается и у
 * организации — у организации выключено только то, что выключено на всех
 * точках.
 */
export async function setDisabledJournalCodes(
  organizationId: string,
  codes: string[],
  pointId?: string | null
): Promise<string[]> {
  const normalized = [...new Set(codes.filter((c) => typeof c === "string" && c.length > 0))];
  const written = await writeJournalSet(organizationId, "disabledJournalCodes", pointId ?? null, (sets, target) =>
    planJournalSetWrite(sets, target, normalized),
  );
  return written.disabled;
}

/**
 * Включить или выключить ОДИН журнал месту из шапки — дельта к свежему
 * набору (`planJournalCodeToggle`), а не полный список из браузера.
 * Переключатель «Включён» на странице журнала и «Включить журнал» на
 * заглушке пишут так: раньше страница слала набор организации ± код, и
 * у точки молча включались её собственные выключенные журналы.
 * `changed: false` — журнал уже был в нужном состоянии.
 */
export async function setJournalCodeEnabled(
  organizationId: string,
  code: string,
  enabled: boolean,
  pointId?: string | null
): Promise<{ disabled: string[]; changed: boolean }> {
  return writeJournalSet(organizationId, "disabledJournalCodes", pointId ?? null, (sets, target) =>
    planJournalCodeToggle(sets, target, code, enabled),
  );
}

/**
 * «Журналы точек» (`/api/journals/points`): добавить или убрать журнал одной
 * точке (`planPointJournalToggle`; null — набор всей организации без деления
 * по точкам). Под той же блокировкой и по свежему чтению, что и остальные
 * записи набора: раньше экран писал план по прочитанному заранее набору и
 * мог откатить одновременную правку со страницы журнала.
 */
export async function setPointJournalEnabled(
  organizationId: string,
  buildingId: string | null,
  code: string,
  enabled: boolean
): Promise<string[]> {
  const written = await writeJournalSet(organizationId, "disabledJournalCodes", buildingId, (sets, target) =>
    planPointJournalToggle(sets, target, code, enabled),
  );
  return written.disabled;
}

/**
 * Бумажные бланки, которые организация скрыла в /settings/journals.
 *
 * Отдельное поле, а не общий disabledJournalCodes: бумажный журнал —
 * не JournalTemplate, а константа из PAPER_JOURNALS, и его id живёт в
 * своём пространстве имён (коды могут совпасть с электронными).
 */
export async function getDisabledPaperJournalIds(
  organizationId: string,
  buildingId?: string | null
): Promise<Set<string>> {
  // Точка со своим списком (слитая организация) — её список.
  if (buildingId) {
    const building = await db.building.findFirst({
      where: { id: buildingId, organizationId },
      select: { disabledPaperJournalIds: true },
    });
    if (building && building.disabledPaperJournalIds !== null) {
      return parseDisabledCodes(building.disabledPaperJournalIds);
    }
  }
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { disabledPaperJournalIds: true },
  });
  return parseDisabledCodes(org?.disabledPaperJournalIds);
}

/**
 * Пишет полный список скрытых бланков. Чужие строки отбрасываем —
 * в поле должны лежать только id из каталога, иначе оно со временем
 * зарастает мусором от старых версий UI.
 */
export async function setDisabledPaperJournalIds(
  organizationId: string,
  ids: string[],
  pointId?: string | null
): Promise<string[]> {
  const known = new Set(PAPER_JOURNALS.map((journal) => journal.id));
  const normalized = [...new Set(ids.filter((id) => known.has(id)))];
  const written = await writeJournalSet(organizationId, "disabledPaperJournalIds", pointId ?? null, (sets, target) =>
    planJournalSetWrite(sets, target, normalized),
  );
  return written.disabled;
}
