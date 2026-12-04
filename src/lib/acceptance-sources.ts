import { buildingWhere } from "@/lib/building-scope";
import { LOADABLE_VSD_STATUSES } from "@/lib/mercury/journal-load";

/**
 * Откуда ещё приходят поставки в журнал приёмки (спеки
 * mercury-iiko-acceptance-2026-11-21 и mercury-journal-load-2026-12-04):
 * ВСД из Меркурия загружаются прямо в журнал (оба журнала приёмки), а
 * накладные iiko приходят во «Входящие». Журнал показывает это прямо над
 * таблицей, а не только на отдельных экранах.
 *
 * Чистый модуль: типы и правила нужны и серверу, и журналу в браузере.
 */

/**
 * Журнал, куда ложатся строки накладных из «Входящих» (`supply/documents.server.ts`)
 * и «Оформить приёмку» на «Входящих ВСД» (`mercury/process-incoming.ts`).
 * Пункт «Из iiko» есть только в нём. Загрузчик Меркурия — в обоих журналах.
 */
export const SUPPLY_ROWS_TEMPLATE_CODE = "incoming_control";

export function receivesSupplyRows(templateCode: string): boolean {
  return templateCode === SUPPLY_ROWS_TEMPLATE_CODE;
}

/** «Входящие ВСД»: оформление приёмки по ВСД. */
export const MERCURY_INCOMING_HREF = "/mercury";
/** «Входящие»: накладные iiko, Диадока, СБИС — кнопка «Принять». */
export const SUPPLY_INBOX_HREF = "/edo";
/** Подключение iiko. */
export const IIKO_SETTINGS_HREF = "/settings/integrations/iiko";

/** Подключение Меркурия: окно подключения, если ВСД ещё не приходят. */
export const MERCURY_SETTINGS_HREF = "/settings/integrations/mercury";

/** Загрузчик ВСД в журнале. */
export type AcceptanceMercury = {
  /** Интеграция включена — окно загружает. false — руководству подсказка, где подключить. */
  connected: boolean;
  /** ВСД точки документа (и общие), которые ещё не в журнале. */
  pending: number;
  /** Из них — с прошедшим сроком гашения. */
  overdue: number;
  /** Руководство и режим гашения не «Только читать»: окно предлагает погасить. */
  canWithdraw: boolean;
};

/**
 * Что показать в журнале приёмки. Загрузчик Меркурия — каждому, кто пишет
 * в журнал (вариант 2 владельца, 04.12.2026: загружает тот, кто ведёт
 * журнал, гасит руководство). «Из iiko» — руководству и только в журнале
 * продукции. `null` — ни полосы, ни пунктов меню.
 */
export type AcceptanceSources = {
  /** null — Меркурия нет в тарифе, или он не подключён, а человек не руководитель. */
  mercury: AcceptanceMercury | null;
  /** null — пункта «Из iiko» нет. */
  iiko: { connected: boolean } | null;
};

/** ВСД точки документа (и общие), которые можно загрузить: ещё не гасили и нет строки журнала. */
export function mercuryLoadableWhere(organizationId: string, buildingId: string | null) {
  return {
    organizationId,
    ...buildingWhere(buildingId),
    localStatus: { in: [...LOADABLE_VSD_STATUSES] },
    journalRowId: null,
  };
}

export type MercuryLoadableWhere = ReturnType<typeof mercuryLoadableWhere>;

/** Полоса «В Меркурии N ВСД ждут приёмки» — только когда есть что загружать. */
export function showMercuryStrip(sources: AcceptanceSources | null | undefined): boolean {
  return Boolean(sources?.mercury?.connected && sources.mercury.pending > 0);
}

/** Куда ведёт пункт «Из iiko»: во «Входящие» или подключить iiko. */
export function iikoTarget(connected: boolean): { href: string; kind: "inbox" | "connect" } {
  return connected ? { href: SUPPLY_INBOX_HREF, kind: "inbox" } : { href: IIKO_SETTINGS_HREF, kind: "connect" };
}
