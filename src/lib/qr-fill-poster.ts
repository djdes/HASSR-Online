import {
  DEFAULT_CLIMATE_HUMIDITY,
  DEFAULT_CLIMATE_TEMPERATURE,
  climateQrRoomIds,
  normalizeClimateRoomNorms,
  type ClimateMetricConfig,
} from "@/lib/climate-document";
import { db } from "@/lib/db";
import { isFryerEquipmentType } from "@/lib/fryer-oil-equipment-link";
import { isUvLampEquipment } from "@/lib/uv-lamp";
import { parseDisabledCodes } from "@/lib/disabled-journals";
import { brandQrSvg, type BrandQrOptions } from "@/lib/brand-qr";
import { equipmentBuildingWhere } from "@/lib/building-scope";
import { buildingTargets } from "@/lib/building-targets";
import { JOURNAL_FILL_HUB_CODE, JOURNAL_FILL_PERPETUAL_UNTIL, journalFillSubject, journalFillValidUntil, listHubJournals, todayKeyFor } from "@/lib/journal-fill";
import { parseJournalPeriodsJson, resolveJournalPeriodKind } from "@/lib/journal-period";
import { HYGIENE_VERIFY_SUFFIX, splitJournalPosterId } from "@/lib/journal-qr-target";
import { resolveOrgJournalName } from "@/lib/org-journal-name";
import { mintQrFillToken } from "@/lib/qr-fill-token";
import { buildEquipmentPlate, indexEquipmentInAreas } from "@/lib/qr-plate";
import type { QrFillKind, QrPoster, QrPosterMissing } from "@/lib/qr-fill-types";
import { qrPosterPoint, type QrPointBuilding, type QrPosterPointLine } from "@/lib/qr-poster-point";
import { loadDirectoryBuildings } from "@/lib/room-directory";
import { encodeRouteParam } from "@/lib/route-param";

/**
 * Единый билдер QR-плакатов: страница `/settings/qr-posters` и
 * `GET /api/qr-fill/[kind]/[id]` собирают объект одинаково — иначе превью
 * в диалоге строки и печатный плакат разошлись бы в норме/ссылке.
 *
 * Виды: `equipment` (холодильник), `room` (помещение), `journal`
 * (запись в журнал: `id` = `<code>` или `<code>:<documentId>`; хаб — `all`).
 *
 * Server-only (db + фирменный QR + HMAC-секрет): в клиент не импортировать,
 * типы брать из `@/lib/qr-fill-types`.
 */

function metricLabel(metric: ClimateMetricConfig, unit: string): string | null {
  if (!metric.enabled) return null;
  return rangeLabel(metric.min, metric.max, unit);
}

export function rangeLabel(min: number | null, max: number | null, unit: string): string | null {
  if (min !== null && max !== null) return `${min}…${max} ${unit}`;
  if (min !== null) return `от ${min} ${unit}`;
  if (max !== null) return `до ${max} ${unit}`;
  return null;
}

/**
 * Стиль фирменного QR плаката: один на все плакаты или по объекту кода
 * (страница «QR-коды», 2026-12-14: каждая карточка — в стиле своего объекта).
 * Объект кода — `QrPoster.buildingId`, null — общий код организации.
 */
export type QrStyle = BrandQrOptions | ((buildingId: string | null) => Promise<BrandQrOptions | undefined>);

/**
 * Фирменный QR (`brand-qr.ts`): коррекция H, полоса «Отсканировать». `qr` —
 * цвет рамки и центр (`brand-qr-center.server.ts`) — общий или объекта кода;
 * без него — чёрно-белый со знаком WeSetup.
 */
async function qrSvg(url: string, qr: QrStyle | undefined, buildingId: string | null): Promise<string> {
  return brandQrSvg(url, typeof qr === "function" ? await qr(buildingId) : qr);
}

export function qrFillUrl(origin: string, kind: QrFillKind, id: string): string {
  const token = mintQrFillToken(kind, id);
  const base = origin.replace(/\/+$/, "");
  if (kind === "journal") {
    const [orgId, code] = id.split(":");
    return `${base}/journal-fill/${orgId}/${code}?token=${encodeURIComponent(token)}`;
  }
  const path = kind === "room" ? "room-fill" : "equipment-fill";
  return `${base}/${path}/${encodeRouteParam(id)}?token=${encodeURIComponent(token)}`;
}

/**
 * Краткое название организации для плакатов — то же, что в шапке журналов.
 * Берём один раз на сборку: плакатов на листе бывает десятки.
 */
export async function loadPosterOrgName(organizationId: string): Promise<string> {
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { name: true, journalShortName: true, legalProfileJson: true },
  });
  return resolveOrgJournalName(org);
}

/**
 * Здания организации для строки точки на QR (`qr-poster-point.ts`): один
 * запрос на весь лист — наклеек на нём бывают десятки.
 */
export async function loadQrPointBuildings(organizationId: string): Promise<QrPointBuilding[]> {
  return db.building.findMany({
    where: { organizationId },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, address: true, journalName: true, kind: true },
  });
}

type EquipmentSource = {
  id: string;
  name: string;
  type?: string | null;
  tempMin: number | null;
  tempMax: number | null;
  /** `buildingId` — объект цеха: объект кода (стиль карточки). */
  area: { name: string; buildingId?: string | null };
};

export async function buildEquipmentPoster(
  item: EquipmentSource,
  origin: string,
  orgName: string,
  qr?: QrStyle,
  /** Порядок в цехе (с 0) — для таблички; нет — таблички нет. */
  plateIndex?: number,
  /** Объект оборудования (`qrPosterPoint`): строка под шапкой листа. */
  point: QrPosterPointLine | null = null
): Promise<QrPoster> {
  const url = qrFillUrl(origin, "equipment", item.id);
  // УФ-лампа температуру не меряет — норму «…°C» на её наклейке не печатаем.
  const equipmentKind = isUvLampEquipment(item) ? "uv" : isFryerEquipmentType(item.type) ? "fryer" : null;
  const norm = equipmentKind === "uv" ? null : rangeLabel(item.tempMin, item.tempMax, "°C");
  const buildingId = item.area?.buildingId ?? null;
  return {
    id: item.id,
    kind: "equipment",
    equipmentKind,
    title: item.name,
    orgName,
    // Цех не печатаем: плакат висит на самом холодильнике, а строка с
    // организацией и без него получалась длинной. Точка — своей строкой.
    subtitle: "",
    point,
    buildingId,
    norms: norm ? [norm] : [],
    url,
    svg: await qrSvg(url, qr, buildingId),
    plate: plateIndex === undefined ? null : buildEquipmentPlate({ ...item, equipmentKind }, plateIndex),
  };
}

/** `buildingId` — здание помещения: объект кода (стиль карточки). */
type RoomSource = { id: string; name: string; climateNorms: unknown; buildingId?: string | null };

export async function buildRoomPoster(
  room: RoomSource,
  /** Здание помещения (`qrPosterPoint`): строка точки под шапкой листа. */
  point: QrPosterPointLine | null,
  origin: string,
  orgName: string,
  qr?: QrStyle
): Promise<QrPoster> {
  const norms = normalizeClimateRoomNorms(room.climateNorms);
  const url = qrFillUrl(origin, "room", room.id);
  const buildingId = room.buildingId ?? null;
  return {
    id: room.id,
    kind: "room",
    title: room.name,
    orgName,
    subtitle: "",
    point,
    buildingId,
    norms: [
      metricLabel(norms?.temperature ?? DEFAULT_CLIMATE_TEMPERATURE, "°C"),
      metricLabel(norms?.humidity ?? DEFAULT_CLIMATE_HUMIDITY, "%"),
    ].filter((label): label is string => Boolean(label)),
    url,
    svg: await qrSvg(url, qr, buildingId),
  };
}

/**
 * Гигиена по форме Приложения №1 — два плаката: сотрудники подписывают
 * три графы, ответственный по второму ставит «допущен / отстранён».
 * Суффикс второго плаката — в `journal-qr-target.ts` (его строит и кнопка).
 */
export { HYGIENE_VERIFY_SUFFIX };
const HYGIENE_VERIFY_POSTER = { name: "Гигиенический журнал (сотрудники) — допуск", subtitle: "Для ответственного: «Допущен» или «Отстранён» каждому на смене" };

// ---------------------------------------------------------------------------
// Выпуск QR журнала (2026-09-23): основной — навсегда, в организации с
// точками привязан к точке; дополнительный — на документ, до конца его
// периода. Формат субъекта — `journal-fill.ts` (`journalFillSubject`).

/**
 * Точка основного QR журнала: активная точка, если у организации точки
 * включены (≥ 2 точек) и эта точка — её. Иначе null (общий QR журнала).
 */
export async function resolveMainJournalQrBuilding(organizationId: string, activeBuildingId: string | null | undefined): Promise<string | null> {
  if (!activeBuildingId) return null;
  const targets = await buildingTargets(organizationId);
  return targets.includes(activeBuildingId) ? activeBuildingId : null;
}

/**
 * Адрес основного QR журнала. `activeBuildingId` — из `getActiveBuildingId`
 * (шапка кабинета); хаб `all` тоже QR точки (2026-10-28). `verify` — второй
 * основной QR гигиены («допуск»).
 */
export async function mainJournalQrUrl(params: {
  organizationId: string;
  code: string;
  origin: string;
  activeBuildingId?: string | null;
  verify?: boolean;
}): Promise<{ url: string; buildingId: string | null }> {
  const buildingId = await resolveMainJournalQrBuilding(params.organizationId, params.activeBuildingId);
  const subject = journalFillSubject(params.organizationId, params.code, null, { buildingId });
  return { url: qrFillUrl(params.origin, "journal", subject) + (params.verify ? "&view=all" : ""), buildingId };
}

/**
 * Адрес дополнительного QR документа: действует по `dateTo` документа
 * включительно (бессрочный — `2099-12-31`, в интерфейсе «бессрочно»).
 */
export function documentJournalQrUrl(params: {
  organizationId: string;
  code: string;
  origin: string;
  document: { id: string; dateTo: Date | string };
  verify?: boolean;
}): { url: string; validUntil: string } {
  const validUntil = journalFillValidUntil(params.document.dateTo);
  const subject = journalFillSubject(params.organizationId, params.code, params.document.id, { validUntil });
  return { url: qrFillUrl(params.origin, "journal", subject) + (params.verify ? "&view=all" : ""), validUntil };
}

/** Плакат журнала: `documentId` сужает до конкретного документа (из его меню). */
export async function buildJournalPoster(params: {
  organizationId: string;
  code: string;
  name: string;
  subtitle: string;
  orgName: string;
  documentId?: string | null;
  origin: string;
  /** Второй плакат гигиены — «Допуск сотрудников» для ответственного. */
  verify?: boolean;
  /** Срок дополнительного QR документа (`journalFillValidUntil(dateTo)`); без него — старый бессрочный QR документа. */
  validUntil?: string | null;
  /** Точка основного QR (`resolveMainJournalQrBuilding`); только без `documentId`. */
  buildingId?: string | null;
  /** Объект документа (`documentId`): объект кода дополнительного QR (стиль карточки). */
  documentBuildingId?: string | null;
  /** Цвет рамки и центр QR — общие или по объекту кода. */
  qr?: QrStyle;
  /** Объект плаката (`qrPosterPoint`): строка под шапкой листа. */
  point?: QrPosterPointLine | null;
}): Promise<QrPoster> {
  const subject = journalFillSubject(params.organizationId, params.code, params.documentId, {
    validUntil: params.documentId ? params.validUntil : null,
    buildingId: params.documentId ? null : params.buildingId,
  });
  const url = qrFillUrl(params.origin, "journal", subject) + (params.verify ? "&view=all" : "");
  const code = params.verify ? `${params.code}${HYGIENE_VERIFY_SUFFIX}` : params.code;
  // Объект кода: у дополнительного QR — объект документа, у основного — его точка.
  const buildingId = params.documentId ? (params.documentBuildingId ?? null) : (params.buildingId ?? null);
  return {
    id: params.documentId ? `${code}:${params.documentId}` : code,
    kind: "journal",
    title: params.name,
    orgName: params.orgName,
    subtitle: params.subtitle,
    point: params.point ?? null,
    buildingId,
    norms: [],
    url,
    svg: await qrSvg(url, params.qr, buildingId),
    journalCode: params.code,
    documentId: params.documentId ?? null,
    validUntil: params.documentId ? (params.validUntil ?? null) : null,
  };
}

// ---------------------------------------------------------------------------
// Подсказки на плакатах журналов (только на экране, не печатаются): что
// будет при сканировании, если документа на сегодня нет.

export const QR_POSTER_NOTICE_LAPSED =
  "Прошлый период закончился — при первом сканировании откроется новый документ по образцу прошлого";
export const QR_POSTER_NOTICE_EMPTY = "У журнала ещё нет документа — создайте первый";
/** Основной QR журнала без документов: первый скан сам создаёт документ (C4). */
export const QR_POSTER_NOTICE_FIRST_SCAN = "Документа ещё нет — он создастся при первом сканировании";
export const QR_POSTER_NOTICE_MISSING = "На сегодня документа нет, а сам он не создаётся — создайте документ в журнале";
export const QR_POSTER_NOTICE_CLOSED =
  "Документ за этот период закрыт — пока его не вернут в активные, запись по QR не пройдёт";
export const QR_POSTER_NOTICE_DISABLED = "Журнал выключен в наборе журналов — QR ответит «журнал отключён»";

type JournalQrState = "active" | "lapsed" | "closed" | "empty" | "missing" | "disabled";

const NOTICE_BY_STATE: Record<JournalQrState, string | null> = {
  active: null,
  lapsed: QR_POSTER_NOTICE_LAPSED,
  closed: QR_POSTER_NOTICE_CLOSED,
  empty: QR_POSTER_NOTICE_EMPTY,
  missing: QR_POSTER_NOTICE_MISSING,
  disabled: QR_POSTER_NOTICE_DISABLED,
};

/**
 * Подсказки основных QR журналов (экран, не печать). Пустой журнал по
 * основному QR сам создаёт первый документ — там подсказка другая.
 */
export async function loadMainJournalQrNotices(params: {
  organizationId: string;
  codes: string[];
  todayKey: string;
  disabledCodes: Set<string>;
  journalPeriods: unknown;
}): Promise<Map<string, string | null>> {
  const states = await loadJournalQrStates(params);
  const notices = new Map<string, string | null>();
  for (const [code, state] of states) notices.set(code, state === "empty" ? QR_POSTER_NOTICE_FIRST_SCAN : NOTICE_BY_STATE[state]);
  return notices;
}

/** Состояние журналов на сегодня — четыре запроса на весь лист плакатов. */
async function loadJournalQrStates(params: {
  organizationId: string;
  codes: string[];
  todayKey: string;
  disabledCodes: Set<string>;
  journalPeriods: unknown;
}): Promise<Map<string, JournalQrState>> {
  const codes = Array.from(new Set(params.codes)).filter((code) => code && code !== JOURNAL_FILL_HUB_CODE);
  const states = new Map<string, JournalQrState>();
  if (codes.length === 0) return states;
  const day = new Date(`${params.todayKey}T00:00:00.000Z`);
  const templates = await db.journalTemplate.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } });
  const templateIds = templates.map((template) => template.id);
  const [active, closed, groups] = await Promise.all([
    db.journalDocument.findMany({
      where: { organizationId: params.organizationId, templateId: { in: templateIds }, status: "active", dateFrom: { lte: day }, dateTo: { gte: day } },
      select: { templateId: true },
    }),
    db.journalDocument.findMany({
      where: { organizationId: params.organizationId, templateId: { in: templateIds }, status: "closed", dateFrom: { lte: day }, dateTo: { gte: day } },
      select: { templateId: true },
    }),
    db.journalDocument.groupBy({
      by: ["templateId"],
      where: { organizationId: params.organizationId, templateId: { in: templateIds } },
      _max: { dateTo: true },
    }),
  ]);
  const activeIds = new Set(active.map((doc) => doc.templateId));
  const closedIds = new Set(closed.map((doc) => doc.templateId));
  const maxDateTo = new Map(groups.map((group) => [group.templateId, group._max.dateTo]));
  const overrides = parseJournalPeriodsJson(params.journalPeriods ?? null);
  for (const template of templates) {
    const last = maxDateTo.get(template.id) ?? null;
    let state: JournalQrState;
    if (params.disabledCodes.has(template.code)) state = "disabled";
    else if (activeIds.has(template.id)) state = "active";
    else if (closedIds.has(template.id)) state = "closed";
    else if (!last) state = "empty";
    else if (last.getTime() >= day.getTime()) state = "missing";
    else state = (overrides[template.code]?.kind ?? resolveJournalPeriodKind(template.code)) === "perpetual" ? "missing" : "lapsed";
    states.set(template.code, state);
  }
  return states;
}

type ExplicitJournalPoster =
  | { poster: QrPoster; code: string; document: { status: string; dateFrom: Date; dateTo: Date } | null }
  | { missing: QrPosterMissing };

/**
 * Плакат журнала по id из адреса (`<код>`, `<код>:<документ>`,
 * `hygiene@verify[:документ]`, `all`) — любого журнала организации, даже
 * без документа на сегодня. Не собрался — причина для экрана.
 */
async function buildJournalPosterById(params: {
  organizationId: string;
  id: string;
  orgName: string;
  origin: string;
  /** Активная точка кабинета: основной QR в сети точек привязан к ней. */
  activeBuildingId?: string | null;
  qr?: QrStyle;
  /** Здания организации (`loadQrPointBuildings`) — для строки точки; нет — строки нет. */
  buildings?: QrPointBuilding[];
}): Promise<ExplicitJournalPoster> {
  const buildings = params.buildings ?? [];
  const { code, documentId, verify } = splitJournalPosterId(params.id);
  if (!code) return { missing: { id: params.id, label: params.id, reason: "Пустой код журнала" } };
  if (verify && code !== "hygiene") {
    return { missing: { id: params.id, label: params.id, reason: "Плакат допуска есть только у гигиенического журнала" } };
  }
  if (code === JOURNAL_FILL_HUB_CODE) {
    return {
      code,
      document: null,
      poster: await buildJournalPoster({
        organizationId: params.organizationId,
        code,
        name: "Все журналы",
        subtitle: "Сотрудник выбирает журнал после сканирования",
        orgName: params.orgName,
        origin: params.origin,
        qr: params.qr,
        point: qrPosterPoint(buildings, null, null),
      }),
    };
  }
  const template = await db.journalTemplate.findFirst({ where: { code }, select: { name: true } });
  if (!template) return { missing: { id: params.id, label: code, reason: "Такого журнала нет" } };
  let subtitle = "Запись в журнал с телефона";
  let document: { status: string; dateFrom: Date; dateTo: Date } | null = null;
  let documentBuildingId: string | null = null;
  if (documentId) {
    const found = await db.journalDocument.findFirst({
      where: { id: documentId, organizationId: params.organizationId, template: { code } },
      select: { title: true, status: true, dateFrom: true, dateTo: true, buildingId: true },
    });
    if (!found) {
      return { missing: { id: params.id, label: template.name, reason: "Документ не найден — возможно, его удалили" } };
    }
    document = { status: found.status, dateFrom: found.dateFrom, dateTo: found.dateTo };
    // Точка документа — своей строкой (`point`), в подзаголовке только документ.
    subtitle = found.title;
    documentBuildingId = found.buildingId;
  }
  // Документ — дополнительный QR до конца его периода; журнал — основной,
  // в сети точек привязан к активной точке.
  const validUntil = document ? journalFillValidUntil(document.dateTo) : null;
  const buildingId = documentId ? null : await resolveMainJournalQrBuilding(params.organizationId, params.activeBuildingId);
  const point = qrPosterPoint(buildings, documentId ? documentBuildingId : buildingId, null);
  const poster = verify
    ? await buildJournalPoster({
        organizationId: params.organizationId,
        code,
        ...HYGIENE_VERIFY_POSTER,
        orgName: params.orgName,
        documentId,
        origin: params.origin,
        verify: true,
        validUntil,
        buildingId,
        documentBuildingId,
        qr: params.qr,
        point,
      })
    : await buildJournalPoster({
        organizationId: params.organizationId,
        code,
        name: template.name,
        subtitle,
        orgName: params.orgName,
        documentId,
        origin: params.origin,
        validUntil,
        buildingId,
        documentBuildingId,
        qr: params.qr,
        point,
      });
  if (document) poster.periodLabel = formatPeriodLabel(document.dateFrom, document.dateTo);
  return { poster, code, document };
}

const ddmm = (date: Date) => `${String(date.getUTCDate()).padStart(2, "0")}.${String(date.getUTCMonth() + 1).padStart(2, "0")}`;

/** Период документа для подписи: «01.09–30.09.2026»; бессрочный — «с 01.09.2026». */
export function formatPeriodLabel(dateFrom: Date, dateTo: Date): string {
  const fromYear = dateFrom.getUTCFullYear();
  if (journalFillValidUntil(dateTo) === JOURNAL_FILL_PERPETUAL_UNTIL) return `с ${ddmm(dateFrom)}.${fromYear}`;
  const toYear = dateTo.getUTCFullYear();
  return fromYear === toYear ? `${ddmm(dateFrom)}–${ddmm(dateTo)}.${toYear}` : `${ddmm(dateFrom)}.${fromYear}–${ddmm(dateTo)}.${toYear}`;
}

/** Подсказка плаката документа: сам документ важнее состояния журнала. */
function documentNotice(
  document: { status: string; dateFrom: Date; dateTo: Date } | null,
  journalState: JournalQrState | undefined,
  day: Date
): string | null {
  if (document && document.dateFrom.getTime() <= day.getTime() && document.dateTo.getTime() >= day.getTime()) {
    if (document.status === "active") return null;
    if (document.status === "closed") return QR_POSTER_NOTICE_CLOSED;
  }
  return journalState ? NOTICE_BY_STATE[journalState] : null;
}

export type QrPostersResult = {
  posters: QrPoster[];
  missing: QrPosterMissing[];
  /**
   * Где объект (id → цех у оборудования, точка у помещения): на плакат не
   * печатается, но нужен странице QR-кодов для поиска и порядка.
   */
  locations?: Record<string, string>;
  /** Тип оборудования (id → `Equipment.type`): подпись наклейки фритюрницы и лампы. */
  equipmentTypes?: Record<string, string>;
};

/**
 * Все объекты организации данного вида (фильтр `allowed` — по id).
 * `explicitIds` — явно запрошенные в `ids=`: плакаты журналов по ним
 * собираются даже без документа на сегодня, а то, что собрать не
 * вышло, возвращается в `missing` с причиной — вместо пустого экрана
 * «Выбранные объекты не найдены».
 */
export async function loadQrPosters(params: {
  organizationId: string;
  kind: QrFillKind;
  origin: string;
  allowed?: (id: string) => boolean;
  explicitIds?: string[];
  /** Цвет рамки и центр QR — общие или по объекту кода (`QrStyle`). */
  qr?: QrStyle;
  /**
   * Только объекты этой точки (точка из шапки): помещения точки,
   * оборудование её цехов и цехов без точки. Нет — вся организация.
   */
  buildingId?: string | null;
  /**
   * Точка, для которой печатают (из шапки): её строку получает оборудование
   * цехов без точки. Своя точка объекта важнее (`qrPosterPoint`).
   */
  printPointId?: string | null;
  /**
   * Только оборудование цехов без точки («Без точки» в фильтре над списком).
   * Помещения всегда в здании — их при этом нет.
   */
  looseOnly?: boolean;
}): Promise<QrPostersResult> {
  const allowed = params.allowed ?? (() => true);
  const posters: QrPoster[] = [];
  const explicitIds = Array.from(new Set((params.explicitIds ?? []).map((id) => id.trim()).filter(Boolean)));
  if (params.kind === "journal") {
    const org = await db.organization.findUnique({
      where: { id: params.organizationId },
      select: {
        timezone: true,
        disabledJournalCodes: true,
        journalPeriods: true,
        name: true,
        journalShortName: true,
        legalProfileJson: true,
      },
    });
    if (!org) return { posters: [], missing: [] };
    const orgName = resolveOrgJournalName(org);
    const buildings = await loadQrPointBuildings(params.organizationId);
    // QR здесь общие для организации: строка точки — только у единственного объекта.
    const orgPoint = qrPosterPoint(buildings, null, null);
    const todayKey = todayKeyFor(org.timezone);
    const day = new Date(`${todayKey}T00:00:00.000Z`);
    const disabledCodes = parseDisabledCodes(org.disabledJournalCodes);
    const stateParams = { organizationId: params.organizationId, todayKey, disabledCodes, journalPeriods: org.journalPeriods };

    if (explicitIds.length > 0) {
      const missing: QrPosterMissing[] = [];
      const built: Array<Extract<ExplicitJournalPoster, { poster: QrPoster }>> = [];
      for (const id of explicitIds) {
        const result = await buildJournalPosterById({ organizationId: params.organizationId, id, orgName, origin: params.origin, qr: params.qr, buildings });
        if ("missing" in result) missing.push(result.missing);
        else built.push(result);
      }
      const states = await loadJournalQrStates({ ...stateParams, codes: built.map((item) => item.code) });
      return {
        posters: built.map((item) => ({ ...item.poster, notice: documentNotice(item.document, states.get(item.code), day) })),
        missing,
      };
    }

    // Журналы с кончившимся периодом — тоже на лист: первый скан откроет
    // документ нового периода.
    const journals = await listHubJournals(params.organizationId, Array.from(disabledCodes), todayKey, { includeLapsed: true });
    const states = await loadJournalQrStates({ ...stateParams, codes: journals.map((journal) => journal.code) });
    if (allowed(JOURNAL_FILL_HUB_CODE)) {
      posters.push(
        await buildJournalPoster({
          organizationId: params.organizationId,
          code: JOURNAL_FILL_HUB_CODE,
          name: "Все журналы",
          subtitle: "Один плакат на стену: сотрудник выбирает журнал после сканирования",
          orgName,
          origin: params.origin,
          qr: params.qr,
          point: orgPoint,
        })
      );
    }
    for (const journal of journals) {
      if (!allowed(journal.code)) continue;
      const state = states.get(journal.code);
      const notice = state ? NOTICE_BY_STATE[state] : null;
      posters.push({
        ...(await buildJournalPoster({
          organizationId: params.organizationId,
          code: journal.code,
          name: journal.name,
          subtitle: "Запись в журнал с телефона",
          orgName,
          origin: params.origin,
          qr: params.qr,
          point: orgPoint,
        })),
        notice,
      });
      if (journal.code === "hygiene" && allowed(`hygiene${HYGIENE_VERIFY_SUFFIX}`)) {
        posters.push({
          ...(await buildJournalPoster({
            organizationId: params.organizationId,
            code: journal.code,
            ...HYGIENE_VERIFY_POSTER,
            orgName,
            origin: params.origin,
            verify: true,
            qr: params.qr,
            point: orgPoint,
          })),
          notice,
        });
      }
    }
    return { posters, missing: [] };
  }
  const [orgName, pointBuildings] = await Promise.all([
    loadPosterOrgName(params.organizationId),
    loadQrPointBuildings(params.organizationId),
  ]);
  const wanted = (id: string) => allowed(id) && (explicitIds.length === 0 || explicitIds.includes(id));
  const locations: Record<string, string> = {};
  const equipmentTypes: Record<string, string> = {};
  const climateOff = new Map<string, string>();
  if (params.kind === "room") {
    const directory = await loadDirectoryBuildings(params.organizationId);
    // Климат помещения выключен — плаката нет (`climateQrRoomIds`).
    const withPoster = climateQrRoomIds(directory.flatMap((building) => building.rooms));
    const buildings = params.looseOnly
      ? []
      : directory.filter((building) => !params.buildingId || building.id === params.buildingId);
    for (const building of buildings) {
      const point = qrPosterPoint(pointBuildings, building.id, params.printPointId);
      for (const room of building.rooms) {
        if (!wanted(room.id)) continue;
        if (!withPoster.has(room.id)) {
          climateOff.set(room.id, room.name);
          continue;
        }
        locations[room.id] = building.name;
        posters.push(await buildRoomPoster({ ...room, buildingId: building.id }, point, params.origin, orgName, params.qr));
      }
    }
  } else {
    const equipment = await db.equipment.findMany({
      where: params.looseOnly
        ? { area: { organizationId: params.organizationId, buildingId: null } }
        : { area: { organizationId: params.organizationId }, ...equipmentBuildingWhere(params.buildingId) },
      orderBy: [{ area: { name: "asc" } }, { name: "asc" }],
      select: { id: true, name: true, type: true, tempMin: true, tempMax: true, area: { select: { name: true, buildingId: true } } },
    });
    // Номер таблички — порядок среди всего оборудования цеха, а не среди выбранного.
    const plateIndex = indexEquipmentInAreas(equipment.map((item) => ({ id: item.id, name: item.name, area: { name: item.area?.name ?? "" } })));
    for (const item of equipment) {
      if (!wanted(item.id)) continue;
      if (item.area?.name) locations[item.id] = item.area.name;
      equipmentTypes[item.id] = item.type;
      const point = qrPosterPoint(pointBuildings, item.area?.buildingId, params.printPointId);
      posters.push(await buildEquipmentPoster(item, params.origin, orgName, params.qr, plateIndex.get(item.id), point));
    }
  }
  const found = new Set(posters.map((poster) => poster.id));
  const missing = explicitIds
    .filter((id) => !found.has(id))
    .map((id) => ({
      id,
      label: climateOff.get(id) ?? id,
      reason: climateOff.has(id)
        ? "Контроль климата в помещении выключен — плакат не нужен"
        : "Не найдено в справочнике — возможно, удалено",
    }));
  return { posters, missing, locations, equipmentTypes };
}

/**
 * Помещения организации с QR-плакатом (климат включён, `climateQrRoomIds`) —
 * для счётчиков плакатов: экран QR, страница объекта, «Помещения».
 */
export async function loadClimateQrRooms(organizationId: string): Promise<Array<{ id: string; buildingId: string }>> {
  const rooms = await db.room.findMany({
    where: { building: { organizationId } },
    select: { id: true, name: true, climateNorms: true, buildingId: true },
  });
  const withPoster = climateQrRoomIds(rooms);
  return rooms.filter((room) => withPoster.has(room.id)).map((room) => ({ id: room.id, buildingId: room.buildingId }));
}

/** Один объект; `null`, если его нет или он не из этой организации. */
export async function loadQrPoster(params: {
  organizationId: string;
  kind: QrFillKind;
  id: string;
  origin: string;
  /** Активная точка кабинета — для основного QR журнала в сети точек. */
  activeBuildingId?: string | null;
  qr?: QrStyle;
  /**
   * Точка, для которой печатают (как `pointId` страницы QR): её строку
   * получает оборудование цеха без точки — превью совпадает с печатью.
   */
  printPointId?: string | null;
}): Promise<QrPoster | null> {
  const [orgName, buildings] = await Promise.all([
    loadPosterOrgName(params.organizationId),
    loadQrPointBuildings(params.organizationId),
  ]);
  if (params.kind === "journal") {
    const result = await buildJournalPosterById({
      organizationId: params.organizationId,
      id: params.id,
      orgName,
      origin: params.origin,
      activeBuildingId: params.activeBuildingId,
      qr: params.qr,
      buildings,
    });
    return "poster" in result ? result.poster : null;
  }
  if (params.kind === "room") {
    const room = await db.room.findFirst({
      where: { id: params.id, building: { organizationId: params.organizationId } },
      select: { id: true, name: true, climateNorms: true, buildingId: true },
    });
    if (!room) return null;
    return buildRoomPoster(room, qrPosterPoint(buildings, room.buildingId, params.printPointId), params.origin, orgName, params.qr);
  }
  const item = await db.equipment.findFirst({
    where: { id: params.id, area: { organizationId: params.organizationId } },
    select: { id: true, name: true, type: true, tempMin: true, tempMax: true, area: { select: { name: true, buildingId: true } } },
  });
  if (!item) return null;
  return buildEquipmentPoster(item, params.origin, orgName, params.qr, undefined, qrPosterPoint(buildings, item.area.buildingId, params.printPointId));
}
