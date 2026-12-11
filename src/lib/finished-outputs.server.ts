import { db } from "@/lib/db";
import { recordsAtPointWhere } from "@/lib/point-records";
import {
  buildFinishedOutputs,
  FINISHED_OUTPUT_DAYS,
  FINISHED_OUTPUT_TEMPLATE_CODE,
  type FinishedOutput,
} from "@/lib/finished-outputs";

/**
 * Выпуск продукции точки документа (и общих) за FINISHED_OUTPUT_DAYS дней
 * из бракеражного журнала готовой продукции.
 */
export async function loadFinishedOutputs(params: {
  organizationId: string;
  pointId: string | null;
  now?: Date;
}): Promise<FinishedOutput[]> {
  const now = params.now ?? new Date();
  const since = new Date(now.getTime() - FINISHED_OUTPUT_DAYS * 24 * 60 * 60 * 1000);
  const documents = await db.journalDocument.findMany({
    where: {
      organizationId: params.organizationId,
      template: { code: FINISHED_OUTPUT_TEMPLATE_CODE },
      dateTo: { gte: since },
      ...recordsAtPointWhere(params.pointId),
    },
    orderBy: { dateFrom: "desc" },
    take: 30,
    select: { id: true, config: true },
  });
  return buildFinishedOutputs({ documents, now });
}
