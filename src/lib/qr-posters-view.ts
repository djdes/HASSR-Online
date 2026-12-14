import { journalDisplayName, type CustomNames } from "@/lib/custom-names";
import { db } from "@/lib/db";
import { equipmentBuildingWhere } from "@/lib/building-scope";
import { getDisabledJournalCodes, parseDisabledCodes } from "@/lib/disabled-journals";
import { JOURNAL_FILL_HUB_CODE, journalFillValidUntil, todayKeyFor } from "@/lib/journal-fill";
import { HYGIENE_VERIFY_SUFFIX, isJournalObjectQrCode, splitJournalPosterId } from "@/lib/journal-qr-target";
import { journalResponsibleLabel } from "@/lib/journal-responsible-person";
import { getOrgCustomNames } from "@/lib/org-custom-names";
import type { PrintBrand } from "@/lib/print-brand";
import { resolveOrgJournalName } from "@/lib/org-journal-name";
import {
  buildJournalPoster,
  formatPeriodLabel,
  loadMainJournalQrNotices,
  loadQrPointBuildings,
  loadClimateQrRooms,
  loadQrPoster,
  loadQrPosters,
  resolveMainJournalQrBuilding,
  type QrStyle,
} from "@/lib/qr-fill-poster";
import type { QrPoster, QrPosterItem, QrPosterMissing, QrPrintFormat } from "@/lib/qr-fill-types";
import { resolveJournalObjectScope } from "@/lib/qr-journal-scope";
import { loadQrPosterStyles } from "@/lib/qr-poster-style.server";
import { qrPosterPoint, type QrPointBuilding, type QrPosterPointLine } from "@/lib/qr-poster-point";
import { HEALTH_QR_NAME, HYGIENE_QR_NAME, planQrOverview } from "@/lib/qr-posters-overview";
import { orderQrPosterItems, type QrListEntry } from "@/lib/qr-posters-list";
import type { QrPostersRequest } from "@/lib/qr-posters-request";

/**
 * Сборка страницы «QR-коды журнала» (server-only): группы карточек на
 * готовых билдерах `qr-fill-poster.ts`, отметки и форматы по умолчанию.
 *
 * Экраны (`parseQrPostersRequest`):
 *   • journal  — основные QR журнала (отмечены; у гигиены два) +
 *     дополнительные QR активных документов (не отмечены, со сроком), а у
 *     журналов объектов вместо дополнительных — наклейки объектов (отмечены);
 *   • objects  — наклейки оборудования / помещений (отмечены);
 *   • overview — универсальные («Все журналы», «Допуск»; отмечены), основные
 *     QR ВСЕХ включённых журналов и журналов объектов (`qr-posters-overview.ts`).
 * `selectedIds` (старые ссылки с `ids=`) отмечает ровно эти карточки.
 *
 * Названия журналов на карточках — те, что видит компания («Настройки →
 * Названия»), официальное остаётся в поиске; сам плакат печатается как
 * раньше. Порядок карточек и поиск — `qr-posters-list.ts`: универсальные
 * первыми, журналы, документы и объекты — по алфавиту.
 *
 * Фирменный стиль (2026-12-14): каждая карточка — в стиле объекта своего
 * кода (`qr-poster-style.server.ts`): код рисуется в нём, а печать берёт
 * шапку и цвета карточки по `brandKey`.
 */

/** Карточка экрана + строки для поиска и сортировки (`qr-posters-list.ts`). */
type ScreenItem = QrPosterItem & QrListEntry;

/** Карточка страницы: ещё и чей фирменный стиль у неё на печати. */
export type QrPostersItem = ScreenItem & {
  /** Объект со своим стилем (ключ `QrPostersView.brands`) или "" — стиль организации. */
  brandKey: string;
};

export type QrPostersScreen = "journal" | "objects" | "overview";

export type QrPostersView = {
  screen: QrPostersScreen;
  journal: {
    code: string;
    name: string;
    isObject: boolean;
    disabled: boolean;
  } | null;
  /** Вид наклеек: экран объектов или журнал объектов. */
  objectKind: "equipment" | "room" | null;
  /** Наклейки сужены до строк документа. */
  documentTitle: string | null;
  items: QrPostersItem[];
  missing: QrPosterMissing[];
  /** Журнал объектов без объектов: кто должен их завести. */
  objectsEmpty: { responsible: string } | null;
  /** Общий экран: сколько наклеек у справочников. */
  counts: { equipment: number; rooms: number } | null;
  /** Наклейки показаны не все (выбор строк / документ). */
  filtered: boolean;
  origin: string;
  autoprint: boolean;
  /** Фирменный стиль экрана: логотип слева, сайт справа, цвета; `mono` — режим «Ч/б». */
  brand: PrintBrand;
  /** Стили карточек по `brandKey`: объектов со своим стилем и "" — организации. */
  brands: Record<string, PrintBrand>;
};

/** Экран до выбора стилей карточек. */
type ScreenBody = Omit<QrPostersView, "origin" | "autoprint" | "brand" | "brands" | "items"> & { items: ScreenItem[] };

const MAX_EXTRA_DOCUMENTS = 30;
const HYGIENE_VERIFY_TITLE = "Гигиенический журнал (сотрудники) — допуск";
const HYGIENE_VERIFY_SUBTITLE = "Для ответственного: «Допущен» или «Отстранён» каждому на смене";

const CAPTION = {
  hub: "Сотрудник сканирует, выбирает журнал и себя — запись ложится в действующий документ.",
  hubPoint: "Сотрудник сканирует, выбирает журнал этой точки и себя — запись ложится в документ точки.",
  main: "Сотрудник сканирует, выбирает себя и заполняет форму — запись ложится в действующий документ.",
  verify: "Ответственный сканирует и отмечает каждому на смене «Допущен» или «Отстранён».",
  objectMain: "Показывает статус объектов за сегодня. Записывают по наклейке на самом объекте.",
  equipment: "Сотрудник сканирует наклейку на дверце и вносит температуру.",
  uv: "Сотрудник сканирует наклейку на лампе и отмечает включение.",
  fryer: "Сотрудник сканирует наклейку на фритюрнице: жир, продукция и оценка — в журнал фритюрных жиров.",
  room: "Сотрудник сканирует наклейку в помещении и вносит температуру и влажность.",
} as const;

function objectSubtitle(code: string): string {
  if (code === "climate_control") return "Статус помещений · показания — по наклейке в помещении";
  if (code === "uv_lamp_runtime") return "Статус ламп · отметка — по наклейке на лампе";
  return "Статус холодильников · температура — по наклейке на дверце";
}

type OrgContext = {
  organizationId: string;
  orgName: string;
  todayKey: string;
  /** Выключенные журналы — набор точки, если она выбрана. */
  disabledCodes: Set<string>;
  journalPeriods: unknown;
  activeBuildingId: string | null;
  /**
   * Точка экрана (сканы 98, 2026-10-28: «должно только этой торговой
   * точки»): точка из шапки, если журналы ведутся по точкам. Наклейки,
   * их счётчики, «Все журналы» и набор журналов — только её. null — вся
   * организация, как раньше.
   */
  pointId: string | null;
  /** Здания организации — строка точки у документов (`qrPosterPoint`). */
  pointBuildings: QrPointBuilding[];
  /**
   * Какие документы журналов доступны на экране (аудит 2026-11-01): точки
   * человека и точка экрана, общие — всем. Пустое условие — все.
   */
  docWhere: Record<string, unknown>;
  /**
   * Строка точки на плакатах журналов: точка экрана, без неё — единственная
   * объект организации; несколько точек и «Вся организация» — нет.
   */
  printPoint: QrPosterPointLine | null;
  origin: string;
  /** Свои названия журналов организации. */
  names: CustomNames;
  /** Цвет рамки и центр фирменного QR — по объекту кода (`loadQrPosterStyles`). */
  qr: QrStyle;
  /** Открыто с `layout=plate`: оборудованию с температурой — табличка по умолчанию. */
  wantsPlate: boolean;
  /** `?point=none` («Без точки» в фильтре «Цехов» и «Оборудования»): только объекты цехов без точки. */
  looseOnly: boolean;
};

/**
 * Название журнала на карточке: своё («Настройки → Названия») или
 * `fallback` (официальное или особая подпись общего QR). У общего QR
 * гигиены и здоровья к своему названию добавляется, что это отметка
 * перед сменой.
 */
function cardName(ctx: OrgContext, code: string, fallback: string, official: string): string {
  const shown = journalDisplayName(ctx.names, code, official);
  if (shown === official) return fallback;
  return fallback === HYGIENE_QR_NAME || fallback === HEALTH_QR_NAME ? `${shown} — отметка перед сменой` : shown;
}

function pick(selectedIds: string[] | null, key: string, fallback: boolean): boolean {
  return selectedIds ? selectedIds.includes(key) : fallback;
}

async function buildingName(buildingId: string | null): Promise<string | null> {
  if (!buildingId) return null;
  const building = await db.building.findUnique({ where: { id: buildingId }, select: { name: true } });
  return building?.name ?? null;
}

/** Основные QR журнала: сам журнал и у гигиены «допуск». */
async function mainItems(ctx: OrgContext, code: string, name: string, request: QrPostersRequest, isObject: boolean): Promise<ScreenItem[]> {
  const buildingId = ctx.pointId;
  const point = await buildingName(buildingId);
  const notices = isObject
    ? new Map<string, string | null>()
    : await loadMainJournalQrNotices({ ...ctx, codes: [code] });
  // Точка печатается своей строкой под шапкой (`point`), в подзаголовке её нет.
  const subtitle = isObject ? objectSubtitle(code) : "Запись в журнал с телефона";
  const format: QrPrintFormat = (!isObject && request.format) || "a4";
  const label = cardName(ctx, code, name, name);
  const items: ScreenItem[] = [
    {
      key: code,
      group: "main",
      poster: {
        ...(await buildJournalPoster({ organizationId: ctx.organizationId, code, name, subtitle, orgName: ctx.orgName, origin: ctx.origin, qr: ctx.qr, buildingId, point: ctx.printPoint })),
        notice: notices.get(code) ?? null,
      },
      defaultSelected: pick(request.selectedIds, code, true),
      defaultFormat: format,
      label,
      sublabel: point,
      caption: isObject ? CAPTION.objectMain : CAPTION.main,
      buildingName: point,
      search: [label, name, code, point],
    },
  ];
  if (code === "hygiene") {
    const key = `hygiene${HYGIENE_VERIFY_SUFFIX}`;
    items.push({
      key,
      group: "main",
      poster: {
        ...(await buildJournalPoster({
          organizationId: ctx.organizationId,
          code,
          name: HYGIENE_VERIFY_TITLE,
          subtitle: HYGIENE_VERIFY_SUBTITLE,
          orgName: ctx.orgName,
          origin: ctx.origin, qr: ctx.qr,
          buildingId,
          verify: true,
          point: ctx.printPoint,
        })),
        notice: notices.get(code) ?? null,
      },
      defaultSelected: pick(request.selectedIds, key, true),
      defaultFormat: format,
      label: "Допуск сотрудников к смене",
      sublabel: point,
      caption: CAPTION.verify,
      buildingName: point,
      search: ["Допуск сотрудников к смене", HYGIENE_VERIFY_TITLE, label, code, point],
    });
  }
  return items;
}

type ExtraDoc = {
  id: string;
  title: string;
  status: string;
  dateFrom: Date;
  dateTo: Date;
  buildingId: string | null;
  building: { name: string } | null;
};

async function extraItemsForDoc(ctx: OrgContext, code: string, name: string, doc: ExtraDoc, request: QrPostersRequest, highlighted: boolean): Promise<ScreenItem[]> {
  const validUntil = journalFillValidUntil(doc.dateTo);
  const expired = ctx.todayKey > validUntil;
  const periodLabel = formatPeriodLabel(doc.dateFrom, doc.dateTo);
  const variants = code === "hygiene" ? [false, true] : [false];
  // Точка документа — своей строкой под шапкой; общий документ — единственного объекта.
  const point = qrPosterPoint(ctx.pointBuildings, doc.buildingId, null);
  const items: ScreenItem[] = [];
  for (const verify of variants) {
    const key = `${code}${verify ? HYGIENE_VERIFY_SUFFIX : ""}:${doc.id}`;
    const poster: QrPoster = {
      ...(await buildJournalPoster({
        organizationId: ctx.organizationId,
        code,
        name: verify ? HYGIENE_VERIFY_TITLE : name,
        subtitle: doc.title,
        orgName: ctx.orgName,
        origin: ctx.origin, qr: ctx.qr,
        documentId: doc.id,
        documentBuildingId: doc.buildingId,
        validUntil,
        verify,
        point,
      })),
      periodLabel,
      notice: doc.status === "closed" ? "Документ закрыт — пока его не вернут в активные, запись по этому QR не пройдёт" : null,
    };
    items.push({
      key,
      group: "extra",
      poster,
      defaultSelected: expired ? false : pick(request.selectedIds, key, false),
      defaultFormat: request.format ?? "a4",
      label: verify ? `Допуск · ${doc.title}` : doc.title,
      sublabel: [periodLabel, doc.building?.name].filter(Boolean).join(" · "),
      caption: verify ? `Допуск только в документ «${doc.title}».` : `Запись только в документ «${doc.title}».`,
      expired,
      buildingName: doc.building?.name ?? null,
      highlighted,
      // Пара гигиены (запись и допуск одного документа) — рядом.
      sortName: doc.title,
      search: [doc.title, verify ? "Допуск" : null, periodLabel, doc.building?.name, name, code],
    });
  }
  return items;
}

/** Документ из адреса (`doc=`, `ids=код:документ`) доступен на экране. */
async function docVisible(ctx: OrgContext, documentId: string): Promise<boolean> {
  const found = await db.journalDocument.findFirst({
    where: { id: documentId, organizationId: ctx.organizationId, AND: [ctx.docWhere] },
    select: { id: true },
  });
  return Boolean(found);
}

async function journalScreen(ctx: OrgContext, request: QrPostersRequest, code: string, requestedDocumentId: string | null): Promise<ScreenBody> {
  const empty = { objectKind: null, documentTitle: null, objectsEmpty: null, counts: null, filtered: false } as const;
  // Документ чужой точки по прямой ссылке — как удалённый (аудит 2026-11-01):
  // ни его QR, ни наклеек его объектов.
  const documentId = requestedDocumentId && (await docVisible(ctx, requestedDocumentId)) ? requestedDocumentId : null;
  const template = await db.journalTemplate.findFirst({ where: { code }, select: { id: true, name: true } });
  if (!template || code === JOURNAL_FILL_HUB_CODE) {
    return { ...empty, screen: "journal", journal: null, items: [], missing: [{ id: code, label: code, reason: "Такого журнала нет" }] };
  }
  const isObject = isJournalObjectQrCode(code);
  const journal = { code, name: cardName(ctx, code, template.name, template.name), isObject, disabled: ctx.disabledCodes.has(code) };
  const items = await mainItems(ctx, code, template.name, request, isObject);
  const missing: QrPosterMissing[] = [];

  if (isObject) {
    const scope = await resolveJournalObjectScope(ctx.organizationId, code, ctx.todayKey, documentId);
    const objectKind = scope?.kind ?? (code === "climate_control" ? "room" : "equipment");
    const ids = new Set(scope?.ids ?? []);
    // Без документа — объекты точки; документ сам задаёт свои строки.
    const loaded = await loadQrPosters({
      organizationId: ctx.organizationId,
      kind: objectKind,
      origin: ctx.origin,
      qr: ctx.qr,
      allowed: (id) => ids.has(id),
      buildingId: scope?.document ? null : ctx.pointId,
      printPointId: ctx.pointId,
    });
    for (const poster of loaded.posters) {
      items.push({
        key: poster.id,
        group: "object",
        poster,
        defaultSelected: pick(request.selectedIds, poster.id, true),
        defaultFormat: ctx.wantsPlate && poster.plate ? "plate" : (request.format ?? "sticker"),
        label: poster.title,
        sublabel: poster.norms.length > 0 ? `норма ${poster.norms.join(", ")}` : null,
        caption: objectKind === "room" ? CAPTION.room : code === "uv_lamp_runtime" ? CAPTION.uv : CAPTION.equipment,
        location: loaded.locations?.[poster.id] ?? null,
        search: [poster.title, loaded.locations?.[poster.id]],
      });
    }
    const objectsEmpty = loaded.posters.length === 0
      ? { responsible: await journalResponsibleLabel({ organizationId: ctx.organizationId, templateCode: code, todayKey: ctx.todayKey, documentId }) }
      : null;
    return {
      screen: "journal",
      journal,
      objectKind,
      documentTitle: scope?.document?.title ?? null,
      items,
      missing,
      objectsEmpty,
      counts: null,
      filtered: Boolean(scope?.document),
    };
  }

  const day = new Date(`${ctx.todayKey}T00:00:00.000Z`);
  const select = {
    id: true,
    title: true,
    status: true,
    dateFrom: true,
    dateTo: true,
    buildingId: true,
    building: { select: { name: true } },
  } as const;
  const docs: ExtraDoc[] = await db.journalDocument.findMany({
    where: { organizationId: ctx.organizationId, templateId: template.id, status: "active", dateTo: { gte: day }, AND: [ctx.docWhere] },
    orderBy: [{ dateFrom: "desc" }, { createdAt: "desc" }],
    take: MAX_EXTRA_DOCUMENTS,
    select,
  });
  // Документы из адреса (`doc=`, `ids=код:документ`), которых нет в списке:
  // закончившийся — строкой «срок истёк», закрытый — с подсказкой.
  const wantedDocIds = new Set<string>();
  if (documentId) wantedDocIds.add(documentId);
  for (const id of request.selectedIds ?? []) {
    const part = splitJournalPosterId(id);
    if (part.documentId && part.code === code) wantedDocIds.add(part.documentId);
  }
  const listed = new Set(docs.map((doc) => doc.id));
  const extraIds = Array.from(wantedDocIds).filter((id) => !listed.has(id));
  if (extraIds.length > 0) {
    const found: ExtraDoc[] = await db.journalDocument.findMany({
      where: { id: { in: extraIds }, organizationId: ctx.organizationId, templateId: template.id, AND: [ctx.docWhere] },
      select,
    });
    const foundIds = new Set(found.map((doc) => doc.id));
    for (const id of extraIds) {
      if (!foundIds.has(id)) missing.push({ id: `${code}:${id}`, label: template.name, reason: "Документ не найден — возможно, его удалили" });
    }
    docs.push(...found);
  }
  // Документ, из которого пришли, — первым.
  docs.sort((a, b) => Number(wantedDocIds.has(b.id)) - Number(wantedDocIds.has(a.id)));
  for (const doc of docs) items.push(...(await extraItemsForDoc(ctx, code, template.name, doc, request, wantedDocIds.has(doc.id))));
  return { ...empty, screen: "journal", journal, items, missing };
}

async function objectsScreen(ctx: OrgContext, request: QrPostersRequest, kind: "equipment" | "room"): Promise<ScreenBody> {
  // Отмеченные в адресе (`ids=`) — ровно они; иначе объекты точки из шапки
  // (или выбранной в фильтре над списком), а «Без точки» — цехов без точки.
  const explicitIds = request.selectedIds ?? [];
  const loaded = await loadQrPosters({
    organizationId: ctx.organizationId,
    kind,
    origin: ctx.origin,
    qr: ctx.qr,
    explicitIds,
    // Отмеченные в адресе — тоже в пределах точки экрана (аудит 2026-11-01).
    buildingId: ctx.pointId,
    looseOnly: explicitIds.length === 0 && ctx.looseOnly,
    printPointId: ctx.pointId,
  });
  const format = request.format ?? "a4";
  return {
    screen: "objects",
    journal: null,
    objectKind: kind,
    documentTitle: null,
    items: loaded.posters.map((poster) => ({
      key: poster.id,
      group: "object" as const,
      poster,
      defaultSelected: true,
      defaultFormat: ctx.wantsPlate && poster.plate ? "plate" : format,
      label: poster.title,
      sublabel: poster.norms.length > 0 ? `норма ${poster.norms.join(", ")}` : null,
      caption:
        kind === "room"
          ? CAPTION.room
          : poster.equipmentKind === "fryer"
            ? CAPTION.fryer
            : poster.equipmentKind === "uv"
              ? CAPTION.uv
              : CAPTION.equipment,
      location: loaded.locations?.[poster.id] ?? null,
      search: [poster.title, loaded.locations?.[poster.id]],
    })),
    missing: loaded.missing,
    objectsEmpty: null,
    counts: null,
    filtered: Boolean(request.selectedIds),
  };
}

async function overviewScreen(ctx: OrgContext, request: QrPostersRequest): Promise<ScreenBody> {
  const format = request.format ?? "a4";
  // Все включённые журналы организации — так же, как считает главная
  // (активные шаблоны минус выключенные). См. `qr-posters-overview.ts`:
  // раньше журналы без действующего документа (например, гигиена с
  // закрытым документом месяца) на странице пропадали.
  const templates = await db.journalTemplate.findMany({
    where: { isActive: true },
    orderBy: { sortOrder: "asc" },
    select: { code: true, name: true, description: true },
  });
  const official = new Map(templates.map((template) => [template.code, template]));
  const plan = planQrOverview(templates, ctx.disabledCodes, JOURNAL_FILL_HUB_CODE);
  const buildingId = ctx.pointId;
  const point = await buildingName(buildingId);
  const notices = await loadMainJournalQrNotices({
    ...ctx,
    codes: [...plan.journals, ...plan.objectJournals].map((journal) => journal.code),
  });
  // Точка — своей строкой под шапкой плаката (`point`), в подзаголовках её нет.
  const journalSubtitle = "Запись в журнал с телефона";

  // Универсальные — каждый отдельной карточкой, отмечены для печати.
  const items: ScreenItem[] = [
    {
      key: JOURNAL_FILL_HUB_CODE,
      group: "main",
      // QR точки: журналы и документы только этой точки (скан 98, лист 6).
      poster: await buildJournalPoster({
        organizationId: ctx.organizationId,
        code: JOURNAL_FILL_HUB_CODE,
        name: "Все журналы",
        subtitle: "Один плакат на стену: сотрудник выбирает журнал после сканирования",
        orgName: ctx.orgName,
        origin: ctx.origin, qr: ctx.qr,
        buildingId,
        point: ctx.printPoint,
      }),
      defaultSelected: pick(request.selectedIds, JOURNAL_FILL_HUB_CODE, true),
      defaultFormat: format,
      label: "Все журналы",
      sublabel: point,
      caption: point ? CAPTION.hubPoint : CAPTION.hub,
      buildingName: point,
      search: ["Все журналы", "универсальный общий", point],
    },
  ];
  if (plan.hygieneVerify) {
    const key = `hygiene${HYGIENE_VERIFY_SUFFIX}`;
    items.push({
      key,
      group: "main",
      poster: {
        ...(await buildJournalPoster({
          organizationId: ctx.organizationId,
          code: "hygiene",
          name: HYGIENE_VERIFY_TITLE,
          subtitle: HYGIENE_VERIFY_SUBTITLE,
          orgName: ctx.orgName,
          origin: ctx.origin, qr: ctx.qr,
          buildingId,
          verify: true,
          point: ctx.printPoint,
        })),
        notice: notices.get("hygiene") ?? null,
      },
      defaultSelected: pick(request.selectedIds, key, true),
      defaultFormat: format,
      label: "Допуск сотрудников к смене",
      sublabel: point,
      caption: CAPTION.verify,
      buildingName: point,
      search: ["Допуск сотрудников к смене", HYGIENE_VERIFY_TITLE, "hygiene", point],
    });
  }

  // Журналы и журналы объектов — основной QR каждого, не отмечены.
  // Журналы объектов отличает клиент по коду (`isJournalObjectQrCode`).
  for (const journal of [...plan.journals, ...plan.objectJournals]) {
    const isObject = isJournalObjectQrCode(journal.code);
    const template = official.get(journal.code);
    const label = cardName(ctx, journal.code, journal.name, template?.name ?? journal.name);
    items.push({
      key: journal.code,
      group: "extra",
      poster: {
        ...(await buildJournalPoster({
          organizationId: ctx.organizationId,
          code: journal.code,
          name: journal.name,
          subtitle: isObject ? objectSubtitle(journal.code) : journalSubtitle,
          orgName: ctx.orgName,
          origin: ctx.origin, qr: ctx.qr,
          buildingId,
          point: ctx.printPoint,
        })),
        notice: notices.get(journal.code) ?? null,
      },
      defaultSelected: pick(request.selectedIds, journal.code, false),
      defaultFormat: format,
      label,
      sublabel: point,
      caption: isObject ? CAPTION.objectMain : CAPTION.main,
      buildingName: point,
      search: [label, journal.name, template?.name, template?.description, journal.code, point],
    });
  }
  // Старые ссылки на несколько журналов: чего нет в списке — собрать по id.
  const missing: QrPosterMissing[] = [];
  const known = new Set(items.map((item) => item.key));
  for (const id of request.selectedIds ?? []) {
    if (known.has(id)) continue;
    const linkedDocument = splitJournalPosterId(id).documentId;
    if (linkedDocument && !(await docVisible(ctx, linkedDocument))) {
      missing.push({ id, label: splitJournalPosterId(id).code || id, reason: "Журнал или документ не найден" });
      continue;
    }
    const poster = await loadQrPoster({ organizationId: ctx.organizationId, kind: "journal", id, origin: ctx.origin, qr: ctx.qr, activeBuildingId: ctx.activeBuildingId });
    if (!poster) {
      missing.push({ id, label: splitJournalPosterId(id).code || id, reason: "Журнал или документ не найден" });
      continue;
    }
    items.push({
      key: poster.id,
      group: "extra",
      poster,
      defaultSelected: !(poster.validUntil && ctx.todayKey > poster.validUntil),
      defaultFormat: format,
      label: poster.title,
      // Точка документа — своей строкой на печати; на экране — рядом с документом.
      sublabel: [poster.subtitle, poster.point?.short].filter(Boolean).join(" · "),
      caption: CAPTION.main,
      expired: Boolean(poster.validUntil && ctx.todayKey > poster.validUntil),
      search: [poster.title, poster.subtitle, poster.point?.short, poster.periodLabel, poster.journalCode],
    });
  }
  // Счётчики наклеек — по точке экрана (скан 98, лист 7).
  const [equipment, rooms] = await Promise.all([
    db.equipment.count({ where: { area: { organizationId: ctx.organizationId }, ...equipmentBuildingWhere(ctx.pointId) } }),
    // Плакаты помещений — только с включённым климатом (`climateQrRoomIds`).
    loadClimateQrRooms(ctx.organizationId).then(
      (list) => list.filter((room) => !ctx.pointId || room.buildingId === ctx.pointId).length
    ),
  ]);
  return {
    screen: "overview",
    journal: null,
    objectKind: null,
    documentTitle: null,
    items,
    missing,
    objectsEmpty: null,
    counts: { equipment, rooms },
    filtered: false,
  };
}

export async function loadQrPostersView(params: {
  organizationId: string;
  request: QrPostersRequest;
  origin: string;
  activeBuildingId: string | null;
  /** `?point=none`: наклейки только оборудования цехов без точки. */
  looseOnly?: boolean;
  /** `?bw=1`: всё чёрное на белом. */
  mono?: boolean;
  /** Условие видимых документов (точки человека и экрана); нет — все. */
  visibleDocumentWhere?: Record<string, unknown>;
}): Promise<QrPostersView> {
  // Табличка — формат оборудования; остальным карточкам «plate» не нужен.
  const wantsPlate = params.request.format === "plate";
  const request: QrPostersRequest = wantsPlate ? { ...params.request, format: null } : params.request;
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
  const pointId = await resolveMainJournalQrBuilding(params.organizationId, params.activeBuildingId);
  // Каждая карточка — в стиле объекта своего кода (2026-12-14): документ —
  // объекта документа, наклейка — объекта цеха, помещение — своего здания;
  // без своего объекта — объекта экрана, в «Вся организация» — общий стиль.
  const styles = await loadQrPosterStyles(params.organizationId, { pointId, mono: params.mono });
  const pointBuildings = await loadQrPointBuildings(params.organizationId);
  const ctx: OrgContext = {
    organizationId: params.organizationId,
    orgName: resolveOrgJournalName(org),
    todayKey: todayKeyFor(org?.timezone),
    disabledCodes: pointId
      ? await getDisabledJournalCodes(params.organizationId, pointId)
      : parseDisabledCodes(org?.disabledJournalCodes),
    journalPeriods: org?.journalPeriods ?? null,
    activeBuildingId: params.activeBuildingId,
    pointId,
    pointBuildings,
    docWhere: params.visibleDocumentWhere ?? {},
    printPoint: qrPosterPoint(pointBuildings, null, pointId),
    origin: params.origin,
    names: await getOrgCustomNames(params.organizationId),
    qr: (buildingId) => styles.of(buildingId).then((style) => style.qr),
    wantsPlate,
    looseOnly: params.looseOnly === true,
  };

  let body: ScreenBody;
  const target = request.target;
  if (target.type === "journal") {
    body = await journalScreen(ctx, request, target.code, target.documentId);
  } else if (target.type === "objects") {
    // Меню холодильников и климата (`kind=…&doc=`) — экран их журнала.
    const document = target.documentId
      ? await db.journalDocument.findFirst({
          where: { id: target.documentId, organizationId: ctx.organizationId },
          select: { template: { select: { code: true } } },
        })
      : null;
    body =
      document && isJournalObjectQrCode(document.template.code)
        ? await journalScreen(ctx, request, document.template.code, target.documentId)
        : await objectsScreen(ctx, request, target.kind);
  } else {
    body = await overviewScreen(ctx, request);
  }
  // Стиль карточки на печати — тот же, в котором нарисован её код.
  const brands: Record<string, PrintBrand> = {};
  const items = await Promise.all(
    orderQrPosterItems(body.items).map(async (item): Promise<QrPostersItem> => {
      const style = await styles.of(item.poster.buildingId);
      const brandKey = style.key ?? "";
      brands[brandKey] = style.brand;
      return { ...item, brandKey };
    }),
  );
  return {
    ...body,
    items,
    origin: params.origin,
    autoprint: request.autoprint,
    brand: styles.page.brand,
    brands,
  };
}
