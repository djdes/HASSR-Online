import { db } from "@/lib/db";
import { recordsAtPointWhere } from "@/lib/point-records";
import {
  buildTraceabilityReceipts,
  TRACEABILITY_RECEIPT_DAYS,
  type TraceabilityReceipt,
} from "@/lib/traceability-receipts";

/**
 * Поступления для окна строки прослеживаемости: строки журналов приёмки и
 * входного контроля точки документа (и общих) за последние
 * TRACEABILITY_RECEIPT_DAYS дней плюс складские партии `received` той же точки.
 * `journalCodes` — журналы приёмки, которые человеку можно читать.
 */
export async function loadTraceabilityReceipts(params: {
  organizationId: string;
  pointId: string | null;
  journalCodes: readonly string[];
  now?: Date;
}): Promise<TraceabilityReceipt[]> {
  const now = params.now ?? new Date();
  const since = new Date(now.getTime() - TRACEABILITY_RECEIPT_DAYS * 24 * 60 * 60 * 1000);
  const pointWhere = recordsAtPointWhere(params.pointId);

  const [documents, batches] = await Promise.all([
    params.journalCodes.length === 0
      ? Promise.resolve([])
      : db.journalDocument.findMany({
          where: {
            organizationId: params.organizationId,
            template: { code: { in: [...params.journalCodes] } },
            dateTo: { gte: since },
            ...pointWhere,
          },
          orderBy: { dateFrom: "desc" },
          take: 60,
          select: { id: true, config: true, template: { select: { code: true } } },
        }),
    db.batch.findMany({
      where: { organizationId: params.organizationId, status: "received", ...pointWhere },
      orderBy: { receivedAt: "desc" },
      take: 200,
      select: {
        id: true,
        code: true,
        productName: true,
        supplier: true,
        quantity: true,
        unit: true,
        receivedAt: true,
        expiryDate: true,
      },
    }),
  ]);

  return buildTraceabilityReceipts({
    documents: documents.map((document) => ({
      id: document.id,
      templateCode: document.template.code,
      config: document.config,
    })),
    batches,
  });
}
