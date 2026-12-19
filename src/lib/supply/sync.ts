/**
 * Загрузка входящих УПД из Диадока и СБИС — без БД: что есть и куда
 * сохранить, передаёт вызывающий (`sync.server.ts`). Так обход страниц,
 * пропуск уже загруженных и отношение к битым файлам проверяются тестами
 * на подменённых клиентах.
 *
 * Битый или не-УПД файл не останавливает загрузку остальных: он считается
 * в `failed`, а ошибка входа или сети — прерывает (её покажут в настройках).
 */
import type { DiadocClient } from "./diadoc";
import { isUpdDocument } from "./diadoc";
import type { IikoClient } from "./iiko";
import { buildIikoDirectory, iikoInvoiceToDocument, iikoProductsForDirectory, iikoWriteoffToLosses, type IikoLoss } from "./iiko-map";
import type { PosterClient } from "./poster";
import {
  buildPosterDirectory,
  posterLossId,
  posterProductsForDirectory,
  posterSupplyToDocument,
  posterWasteToLosses,
  type PosterLoss,
} from "./poster-map";
import type { SabyIncomingApi } from "./saby-incoming";
import { pickUpdAttachment } from "./saby-incoming";
import { parseUpd, UpdParseError, type ParsedUpd } from "./upd";

/** Позиция для справочника продуктов (тип — в `products.server.ts`, здесь без БД). */
export type DirectoryItem = { name: string; unit: string | null; kind?: "raw" | "semi" | "finished" };

/** Больше страниц за один заход не листаем: остальное — в следующий раз. */
export const MAX_SYNC_PAGES = 10;

export type SyncCounters = { created: number; skipped: number; failed: number };

export type SyncSink = {
  /** Уже загружен ли документ с таким внешним id. */
  exists(externalId: string): Promise<boolean>;
  /** `buildingId` — точка, известная заранее (склад iiko); без неё точку ищет сохранение. */
  save(input: { externalId: string; parsed: ParsedUpd; fileName: string | null; buildingId?: string | null }): Promise<{ created: boolean }>;
};

async function store(
  sink: SyncSink,
  counters: SyncCounters,
  externalId: string,
  fileName: string | null,
  download: () => Promise<Uint8Array>,
): Promise<void> {
  if (await sink.exists(externalId)) {
    counters.skipped += 1;
    return;
  }
  let parsed: ParsedUpd;
  try {
    parsed = parseUpd(await download());
  } catch (error) {
    if (error instanceof UpdParseError) {
      counters.failed += 1;
      return;
    }
    throw error;
  }
  const saved = await sink.save({ externalId, parsed, fileName });
  if (saved.created) counters.created += 1;
  else counters.skipped += 1;
}

/** Диадок: входящие ящика с `fromDate`, только УПД. Внешний id — `messageId:entityId`. */
export async function syncDiadocDocuments(input: {
  client: Pick<DiadocClient, "listIncoming" | "downloadContent">;
  boxId: string;
  fromDate: string;
  sink: SyncSink;
}): Promise<SyncCounters> {
  const counters: SyncCounters = { created: 0, skipped: 0, failed: 0 };
  let after: string | null = null;
  for (let page = 0; page < MAX_SYNC_PAGES; page += 1) {
    const { documents, nextIndexKey } = await input.client.listIncoming(input.boxId, input.fromDate, after);
    for (const doc of documents.filter(isUpdDocument)) {
      await store(input.sink, counters, `${doc.messageId}:${doc.entityId}`, doc.fileName, () =>
        input.client.downloadContent(input.boxId, doc),
      );
    }
    if (!nextIndexKey) break;
    after = nextIndexKey;
  }
  return counters;
}

/** СБИС: входящие документы реализации за период. Внешний id — идентификатор документа. */
export async function syncSabyDocuments(input: {
  api: SabyIncomingApi;
  download: (url: string) => Promise<Uint8Array>;
  fromDate: string;
  toDate: string;
  sink: SyncSink;
}): Promise<SyncCounters> {
  const counters: SyncCounters = { created: 0, skipped: 0, failed: 0 };
  for (let page = 0; page < MAX_SYNC_PAGES; page += 1) {
    const { documents, hasMore } = await input.api.listIncoming(input.fromDate, input.toDate, page);
    for (const doc of documents) {
      if (await input.sink.exists(doc.id)) {
        counters.skipped += 1;
        continue;
      }
      const full = doc.attachments.length > 0 ? doc : await input.api.readDocument(doc.id);
      const attachment = full ? pickUpdAttachment(full.attachments) : null;
      if (!attachment?.url) {
        // Входящий документ реализации без УПД (акт, счёт) — не накладная.
        counters.skipped += 1;
        continue;
      }
      const url = attachment.url;
      await store(input.sink, counters, doc.id, attachment.name, () => input.download(url));
    }
    if (!hasMore) break;
  }
  return counters;
}

export type IikoSyncCounters = SyncCounters & { losses: number; products: number };

/**
 * iiko: одна сессия на всё (лицензия сервера!) — справочники, приходные
 * накладные во «Входящие», акты списания в «Потери», новые товары,
 * заготовки и блюда в справочник продуктов (с видом продукции). Внешний id накладной — её id в iiko,
 * строки потерь — `iiko:<акт>:<строка>`.
 *
 * `storeDecision` — склад документа → точка или «не загружать» (настройки
 * iiko, 2026-11-01). Без него — как раньше: всё без точки.
 */
export async function syncIikoData(input: {
  client: Pick<IikoClient, "withSession">;
  mapProducts?:(dir:ReturnType<typeof buildIikoDirectory>)=>Set<string>;
  fromDate: string;
  toDate: string;
  options: { invoices: boolean; writeoffs: boolean; products: boolean };
  sink: SyncSink;
  losses: { exists(sourceEntryId: string): Promise<boolean>; save(loss: IikoLoss, buildingId: string | null): Promise<void> };
  products: { addMissing(items: DirectoryItem[]): Promise<number> };
  storeDecision?: (storeId: string | null) => { skip: boolean; buildingId: string | null };
}): Promise<IikoSyncCounters> {
  const decide = input.storeDecision ?? (() => ({ skip: false, buildingId: null }));
  const counters: IikoSyncCounters = { created: 0, skipped: 0, failed: 0, losses: 0, products: 0 };
  await input.client.withSession(async (session) => {
    // По очереди, не параллельно: одна сессия iiko — один запрос за раз.
    const products = await session.products();
    const units = await session.units();
    const suppliers = input.options.invoices ? await session.suppliers() : [];
    const dir = buildIikoDirectory(products, units, suppliers);
    const skip=input.mapProducts?.(dir);

    if (input.options.invoices) {
      for (const invoice of await session.incomingInvoices(input.fromDate, input.toDate)) {
        const store = decide(invoice.storeId);
        const parsed = store.skip ? null : iikoInvoiceToDocument(invoice, dir);
        if (!parsed || (await input.sink.exists(invoice.id))) {
          counters.skipped += 1;
          continue;
        }
        const saved = await input.sink.save({ externalId: invoice.id, parsed, fileName: null, buildingId: store.buildingId });
        if (saved.created) counters.created += 1;
        else counters.skipped += 1;
      }
    }
    if (input.options.writeoffs) {
      for (const writeoff of await session.writeoffs(input.fromDate, input.toDate)) {
        const store = decide(writeoff.storeId);
        if (store.skip) continue;
        for (const loss of iikoWriteoffToLosses(writeoff, dir)) {
          if (await input.losses.exists(loss.sourceEntryId)) continue;
          await input.losses.save(loss, store.buildingId);
          counters.losses += 1;
        }
      }
    }
    if (input.options.products) counters.products = await input.products.addMissing(iikoProductsForDirectory(dir,skip));
  });
  return counters;
}

/**
 * Poster: больше стольких поставок и списаний со строками за один заход не
 * запрашиваем (у Poster ограничение частоты, ошибка 700) — остальное заберём
 * в следующий раз.
 */
export const MAX_POSTER_DOCUMENTS_PER_SYNC = 100;

export type PosterSyncCounters = SyncCounters & { losses: number; products: number };

/**
 * Poster (спека pos-menu-poster-2026-11-21, Р3): поставки — во «Входящие»
 * (внешний id — номер поставки), ручные списания — в «Потери»
 * (`poster:<списание>:<позиция>`), меню и ингредиенты — в справочник с видом
 * продукции. `storeDecision` — склад Poster → точка или «не загружать», как
 * у складов iiko.
 */
export async function syncPosterData(input: {
  client: Pick<PosterClient, "supplies" | "supplyItems" | "wastes" | "waste" | "products" | "ingredients" | "suppliers">;
  fromDate: string;
  toDate: string;
  options: { invoices: boolean; writeoffs: boolean; products: boolean };
  sink: SyncSink;
  losses: { exists(sourceEntryId: string): Promise<boolean>; save(loss: PosterLoss, buildingId: string | null): Promise<void> };
  products: { addMissing(items: DirectoryItem[]): Promise<number> };
  storeDecision?: (storeId: string | null) => { skip: boolean; buildingId: string | null };
}): Promise<PosterSyncCounters> {
  const decide = input.storeDecision ?? (() => ({ skip: false, buildingId: null }));
  const counters: PosterSyncCounters = { created: 0, skipped: 0, failed: 0, losses: 0, products: 0 };
  const needMenu = input.options.writeoffs || input.options.products;
  const products = needMenu ? await input.client.products() : [];
  const ingredients = needMenu ? await input.client.ingredients() : [];
  const suppliers = input.options.invoices ? await input.client.suppliers() : [];
  const dir = buildPosterDirectory(products, ingredients, suppliers);

  if (input.options.invoices) {
    let fetched = 0;
    for (const supply of await input.client.supplies(input.fromDate, input.toDate)) {
      const store = decide(supply.storageId);
      if (supply.deleted || store.skip || (await input.sink.exists(supply.id))) {
        counters.skipped += 1;
        continue;
      }
      if (fetched >= MAX_POSTER_DOCUMENTS_PER_SYNC) break;
      fetched += 1;
      const parsed = posterSupplyToDocument(supply, await input.client.supplyItems(supply.id), supply.supplierId ? dir.suppliers.get(supply.supplierId) : null);
      if (!parsed) {
        counters.skipped += 1;
        continue;
      }
      const saved = await input.sink.save({ externalId: supply.id, parsed, fileName: null, buildingId: store.buildingId });
      if (saved.created) counters.created += 1;
      else counters.skipped += 1;
    }
  }
  if (input.options.writeoffs) {
    let fetched = 0;
    for (const waste of await input.client.wastes(input.fromDate, input.toDate)) {
      const store = decide(waste.storageId);
      // Первая позиция уже в «Потерях» — списание загружено, состав не запрашиваем.
      if (waste.deleted || store.skip || (await input.losses.exists(posterLossId(waste.id, 1)))) continue;
      if (fetched >= MAX_POSTER_DOCUMENTS_PER_SYNC) break;
      fetched += 1;
      for (const loss of posterWasteToLosses(await input.client.waste(waste.id), dir)) {
        if (await input.losses.exists(loss.sourceEntryId)) continue;
        await input.losses.save(loss, store.buildingId);
        counters.losses += 1;
      }
    }
  }
  if (input.options.products) counters.products = await input.products.addMissing(posterProductsForDirectory(products, ingredients));
  return counters;
}
