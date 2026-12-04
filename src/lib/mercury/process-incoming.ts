/**
 * Приёмка партии по ВСД: строка журнала + (опционально) гашение.
 *
 * Порядок операций здесь важнее кода. Сначала мы фиксируем СВОЙ
 * документ — строку журнала входного контроля, — и только потом ставим
 * команду гашения в очередь. Не наоборот.
 *
 * Причина в П-15: журнал приёмки это наш собственный юридически
 * значимый документ, и он не должен зависеть от доступности Ветис. Если
 * Меркурий лежит, у клиента всё равно есть заполненный журнал, а
 * гашение доедет само. Обратный порядок означал бы, что при недоступном
 * шлюзе приёмка не фиксируется вообще.
 */
import { documentBuildingTargets } from "@/lib/building-targets";
import { db } from "@/lib/db";
import { ensureActiveDocument } from "@/lib/journal-auto-create";

import { loadVetDocumentsIntoJournal } from "./journal-load.server";
import type { ConsignmentDecision } from "./types";

/** Шаблон, в который попадает приёмка по ВСД. */
const ACCEPTANCE_TEMPLATE_CODE = "incoming_control";

export type PhysicalCheckInput = {
  deliveryHour?: string;
  deliveryMinute?: string;
  transportConditionOk: boolean;
  packagingOk: boolean;
  organolepticOk: boolean;
  documentsOk: boolean;
  productTemperature?: string;
  actualVolume?: number | null;
  decision: ConsignmentDecision;
  discrepancyReason?: string;
  correctiveActions?: string;
};

export type ProcessIncomingOutcome = {
  vetDocumentId: string;
  journalDocumentId: string;
  journalRowId: string;
  batchKey: string;
  /** true — команда гашения поставлена в очередь. */
  queuedForProcessing: boolean;
};

/**
 * Записать приёмку и, если попросили, поставить гашение в очередь.
 *
 * `withdraw = false` — валидный сценарий: клиент ведёт журнал у нас, а
 * гасит сам в кабинете Меркурия. Тогда ВСД помечается `acknowledged`.
 */
export async function processIncomingVetDocument(input: {
  vetDocumentId: string;
  organizationId: string;
  actor: { id: string; name: string | null; role: string };
  check: PhysicalCheckInput;
  withdraw: boolean;
  /**
   * Точка, если у ВСД её нет (площадка не сопоставлена): объект,
   * которую человек выбрал в шапке. Без точки при включённых точках
   * приёмку не оформляем — строка ушла бы в журнал не той точки.
   */
  fallbackBuildingId?: string | null;
}): Promise<ProcessIncomingOutcome> {
  const vsdRow = await db.mercuryVetDocument.findFirst({
    where: { id: input.vetDocumentId, organizationId: input.organizationId },
    select: { id: true, buildingId: true, localStatus: true },
  });
  if (!vsdRow) throw new Error("ВСД не найден");

  // Переход в processing только из состояний «ещё не гасили»: это часть
  // защиты от двойного гашения наравне с unique (организация, uuid).
  // ВСД, уже записанный в журнал, второй строки не получит — это решает
  // захват в `loadVetDocumentsIntoJournal`.
  if (!["new", "acknowledged", "process_failed"].includes(vsdRow.localStatus)) {
    throw new Error(
      `ВСД уже в статусе «${vsdRow.localStatus}» — повторная приёмка невозможна`,
    );
  }

  // 1. Документ журнала приёмки — тем же путём, что ночной cron, на точку
  // площадки ВСД (2026-11-01): раньше строка падала в журнал приёмки любой
  // точки, а без него создавался общий. Офис — не объект (2026-11-23):
  // приёмка на офис не заводится — просим выбрать объект.
  const targets = await documentBuildingTargets(input.organizationId);
  const orgPoints = targets.filter((id): id is string => Boolean(id));
  const pointId = orgPoints.length === 0
    ? null
    : [vsdRow.buildingId, input.fallbackBuildingId].find(
        (id): id is string => typeof id === "string" && orgPoints.includes(id),
      ) ?? null;
  if (orgPoints.length > 0 && !pointId) {
    throw new Error(
      "У ВСД не указан объект: выберите объект вверху страницы, и приёмка попадёт в его журнал",
    );
  }
  const report = await ensureActiveDocument(db, {
    organizationId: input.organizationId,
    templateCode: ACCEPTANCE_TEMPLATE_CODE,
    now: new Date(),
    buildingId: pointId,
  });
  if (!report.documentId) {
    throw new Error("Не удалось открыть журнал приёмки");
  }

  // 2–5. Строка (данные ВСД + физический контроль, введённый человеком),
  // партия, отметка на ВСД и команда гашения — одной транзакцией под
  // блокировкой документа (`journal-load.server.ts`).
  const outcome = await loadVetDocumentsIntoJournal({
    organizationId: input.organizationId,
    documentId: report.documentId,
    actor: { id: input.actor.id, name: input.actor.name },
    items: [
      {
        vetDocumentId: vsdRow.id,
        check: {
          decision: input.check.decision === "ACCEPT" ? "accept" : "reject",
          transportOk: input.check.transportConditionOk,
          documentsOk: input.check.documentsOk,
          packagingOk: input.check.packagingOk,
          organolepticOk: input.check.organolepticOk,
          deliveryHour: input.check.deliveryHour,
          deliveryMinute: input.check.deliveryMinute,
          productTemperature: input.check.productTemperature,
          reason: input.check.correctiveActions,
        },
        command: {
          decision: input.check.decision,
          actualVolume: input.check.actualVolume ?? null,
          discrepancyReason: input.check.discrepancyReason ?? null,
        },
      },
    ],
    withdraw: input.withdraw,
  });
  const entry = outcome.loaded[0];

  return {
    vetDocumentId: vsdRow.id,
    journalDocumentId: outcome.journalDocumentId,
    journalRowId: entry.rowId,
    batchKey: entry.batchKey,
    queuedForProcessing: outcome.queued > 0,
  };
}
