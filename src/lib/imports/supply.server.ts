import type { Prisma, SupplyConnection } from "@prisma/client";
import { mappedProducts } from "@/lib/imports/matching.server";
import { db } from "@/lib/db";
import { buildingTargets } from "@/lib/building-targets";
import { parseProductUnitInput } from "@/lib/settings-products-presentation";
import { syncIikoData, syncPosterData } from "@/lib/supply/sync";
import { createPosterClient } from "@/lib/supply/poster";
import { decryptSecret } from "@/lib/integration-crypto";
import type { PosterStoredCredentials } from "@/lib/supply/connections";
import { iikoStoreDecision, readIikoStorePoints } from "@/lib/supply/supply-points";
import type { IikoSession } from "@/lib/supply/iiko";
import { matchesStore, type Filters } from "./options";
import { fingerprint, recordImport } from "./history.server";

type Tx = Prisma.TransactionClient;
export async function prepareSupply(session: IikoSession | null, connection: SupplyConnection, f: Filters) {
  const { organizationId, provider: source } = connection;
  const stores = readIikoStorePoints(connection.storePoints).map;
  const points = new Set((await buildingTargets(organizationId)).filter((id): id is string => !!id));
  const invoices: Prisma.SupplyDocumentCreateManyInput[] = [];
  const losses: Prisma.LossRecordCreateManyInput[] = [];
  const products: Prisma.ProductCreateManyInput[] = [];
  const options = {
    invoices: f.feed === "invoices",
    writeoffs: f.feed === "writeoffs",
    products: f.feed === "products",
  };
  const common: Omit<Parameters<typeof syncIikoData>[0], "client"> = {
    fromDate: f.from,
    toDate: f.to,
    options,
    storeDecision(store) {
      const decision = iikoStoreDecision(store, stores, points);
      return { ...decision, skip: decision.skip || !matchesStore(f, store, decision.buildingId) };
    },
    sink: {
      exists: async (externalId) =>
        source === "poster" && !!(await db.supplyDocument.count({ where: { organizationId, source, externalId } })),
      async save({ parsed, externalId, buildingId }) {
        if (
          parsed.date < f.from ||
          parsed.date > f.to ||
          !parsed.seller.name.toLowerCase().includes(f.supplier.toLowerCase())
        )
          return { created: false };
        invoices.push({
          organizationId,
          source,
          externalId,
          kind: parsed.kind,
          number: parsed.number,
          date: new Date(parsed.date),
          sellerName: parsed.seller.name,
          sellerInn: parsed.seller.inn,
          items: parsed.items as unknown as Prisma.InputJsonValue,
          total: parsed.total,
          shippedDate: new Date(parsed.date),
          buildingId,
        });
        return { created: true };
      },
    },
    losses: {
      exists: async (sourceEntryId) =>
        source === "poster" && !!(await db.lossRecord.count({ where: { organizationId, sourceEntryId } })),
      async save(loss, buildingId) {
        if (loss.date >= f.from && loss.date <= f.to)
          losses.push({
            ...loss,
            organizationId,
            buildingId,
            category: "writeoff",
            date: new Date(loss.date + "T12:00:00Z"),
          });
      },
    },
    products: {
      async addMissing(items) {
        for (const p of items)
          if (f.kind === "all" || p.kind === f.kind)
            products.push({
              organizationId,
              name: p.name.trim().slice(0, 200),
              kind: p.kind,
              unit: p.unit ? parseProductUnitInput(p.unit, "ru") : "kg",
            });
        return products.length;
      },
    },
  };
  if (session) await syncIikoData({ mapProducts:await mappedProducts(organizationId), ...common, client: { withSession: (work) => work(session) } });
  else if (source === "poster")
    await syncPosterData({
      ...common,
      client: createPosterClient(JSON.parse(decryptSecret(connection.credentialsEnc)) as PosterStoredCredentials),
    });
  else throw Error();
  if (options.products) return { feed: "products", rows: products } as const;
  if (options.writeoffs) return { feed: "writeoffs", rows: losses } as const;
  return { feed: "invoices", rows: invoices } as const;
}
type Plan = Awaited<ReturnType<typeof prepareSupply>>;
function novel(seen: Set<string>, key: string) {
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}
export async function selectNew(tx: Tx, organizationId: string, plan: Plan) {
  if (plan.feed === "products") {
    const names = new Set(
      (await tx.product.findMany({ where: { organizationId }, select: { name: true } })).map((p) =>
        p.name.trim().toLowerCase(),
      ),
    );
    return { feed: plan.feed, rows: plan.rows.filter((p) => novel(names, p.name.toLowerCase())) } as const;
  }
  if (plan.feed === "writeoffs") {
    const existing = await tx.lossRecord.findMany({
      where: { organizationId, sourceEntryId: { in: plan.rows.map((r) => r.sourceEntryId!) } },
      select: { sourceEntryId: true },
    });
    const known = new Set(existing.map((r) => r.sourceEntryId ?? ""));
    return { feed: plan.feed, rows: plan.rows.filter((r) => novel(known, r.sourceEntryId!)) } as const;
  }
  const source = plan.rows[0]?.source ?? "iiko";
  const existing = await tx.supplyDocument.findMany({
    where: {
      organizationId,
      OR: [
        { source, externalId: { in: plan.rows.map((r) => r.externalId) } },
        { date: { in: plan.rows.map((r) => new Date(r.date)) } },
      ],
    },
    select: { number: true, date: true, sellerInn: true, sellerName: true, source: true, externalId: true },
  });
  const ids = new Set(existing.filter((r) => r.source === source).map((r) => r.externalId));
  const identity = (r: { number: string; date: Date | string }, seller: string) =>
    JSON.stringify([r.number, r.date, seller]);
  const keys = new Set(existing.flatMap((r) => [identity(r, r.sellerName), identity(r, r.sellerInn ?? "")]));
  const rows = plan.rows.filter((r) => {
    if (!novel(ids, r.externalId) || !novel(keys, identity(r, r.sellerInn || r.sellerName))) return false;
    keys.add(identity(r, r.sellerName));
    return true;
  });
  return { feed: plan.feed, rows } as const;
}
export function supplyPreview(plan: Plan) {
  return {
    count: plan.rows.length,
    sample: plan.rows
      .slice(0, 5)
      .map((r) => ("number" in r ? r.number + " · " + r.sellerName : "name" in r ? r.name : r.productName)),
  };
}
export async function commitSupply(organizationId: string, userId: string | null, plan: Plan, poster = false) {
  return db.$transaction(
    async (tx) => {
      const fresh = await selectNew(tx, organizationId, plan);
      const rows = !fresh.rows.length
        ? []
        : fresh.feed === "invoices"
          ? await tx.supplyDocument.createManyAndReturn({ data: fresh.rows })
          : fresh.feed === "writeoffs"
            ? await tx.lossRecord.createManyAndReturn({ data: fresh.rows })
            : await tx.product.createManyAndReturn({ data: fresh.rows });
      await recordImport(tx, organizationId, userId, poster ? "poster" : plan.feed, rows.length, 0, {
        kind: plan.feed,
        ids: rows.map((r) => r.id),
        digest: fingerprint(rows),
      });
      return rows.length;
    },
    { isolationLevel: "Serializable", timeout: 60000 },
  );
}
