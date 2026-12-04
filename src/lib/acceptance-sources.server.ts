import {
  mercuryLoadableWhere,
  receivesSupplyRows,
  type AcceptanceMercury,
  type AcceptanceSources,
  type MercuryLoadableWhere,
} from "@/lib/acceptance-sources";
import { hasPlanFeature } from "@/lib/billing.server";
import { db } from "@/lib/db";

/** Источники данных — отдельно, чтобы правило проверялось тестом без базы. */
export type AcceptanceSourcesDeps = {
  planHasMercury(organizationId: string): Promise<boolean>;
  mercuryIntegration(organizationId: string): Promise<{ enabled: boolean; autoProcessMode: string } | null>;
  iikoConnection(organizationId: string): Promise<{ id: string } | null>;
  countVetDocuments(where: MercuryLoadableWhere & { processingDueAt?: { lt: Date } }): Promise<number>;
};

const dbDeps: AcceptanceSourcesDeps = {
  // «Меркурий» — возможность «Премиума» (и пробного, прежней «Подписки», демо).
  planHasMercury: (organizationId) => hasPlanFeature(organizationId, "mercury").catch(() => false),
  mercuryIntegration: (organizationId) =>
    db.mercuryIntegration.findUnique({ where: { organizationId }, select: { enabled: true, autoProcessMode: true } }),
  iikoConnection: (organizationId) =>
    db.supplyConnection.findUnique({
      where: { organizationId_provider: { organizationId, provider: "iiko" } },
      select: { id: true },
    }),
  countVetDocuments: (where) => db.mercuryVetDocument.count({ where }),
};

/**
 * Подсказки журнала приёмки (оба журнала). Загрузчик ВСД — тому, кто пишет
 * в журнал; без права записи — `null` и ни одного запроса. Гасить и
 * подключать Меркурий, открывать «Входящие» iiko — руководству (`canManage`).
 */
export async function loadAcceptanceSources(
  params: {
    organizationId: string;
    buildingId: string | null;
    templateCode: string;
    /** Пишет в этот журнал: `canWriteJournal` и не контроль-группа. */
    canWrite: boolean;
    /** Руководство с правом записи. */
    canManage: boolean;
    now?: Date;
  },
  deps: AcceptanceSourcesDeps = dbDeps,
): Promise<AcceptanceSources | null> {
  if (!params.canWrite) return null;
  const { organizationId, buildingId } = params;
  const wantsIiko = params.canManage && receivesSupplyRows(params.templateCode);
  const [available, integration, iiko] = await Promise.all([
    deps.planHasMercury(organizationId),
    deps.mercuryIntegration(organizationId),
    wantsIiko ? deps.iikoConnection(organizationId) : Promise.resolve(null),
  ]);

  let mercury: AcceptanceMercury | null = null;
  if (available && integration?.enabled) {
    const where = mercuryLoadableWhere(organizationId, buildingId);
    const [pending, overdue] = await Promise.all([
      deps.countVetDocuments(where),
      deps.countVetDocuments({ ...where, processingDueAt: { lt: params.now ?? new Date() } }),
    ]);
    mercury = {
      connected: true,
      pending,
      overdue,
      canWithdraw: params.canManage && integration.autoProcessMode !== "off",
    };
  } else if (available && params.canManage) {
    // Руководитель видит пункт и в окне — где подключить Меркурий.
    mercury = { connected: false, pending: 0, overdue: 0, canWithdraw: false };
  }

  const iikoSource = wantsIiko ? { connected: Boolean(iiko) } : null;
  if (!mercury && !iikoSource) return null;
  return { mercury, iiko: iikoSource };
}
