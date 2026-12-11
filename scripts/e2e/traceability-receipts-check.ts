/*
 * Traceability journal: "pick from receiving and batches" (2026-12-11, .agent/tasks/traceability-receipts-2026-12-11):
 *   • rows of the product receiving and raw material incoming control journals become receipts;
 *   • rejected and empty rows are skipped; a row whose batch exists is listed once, as the batch;
 *   • documents older than 180 days, other points and other organizations are not listed;
 *   • journals the person may not read are left out (journalCodes);
 *   • warehouse batches of the point are listed, newest first.
 * Builds its own organizations in the local database and removes them.
 *
 *   npx tsx scripts/e2e/traceability-receipts-check.ts
 */
import "./env";

import { db } from "@/lib/db";
import { TRACEABILITY_RECEIPT_JOURNAL_CODES } from "@/lib/traceability-receipts";
import { loadTraceabilityReceipts } from "@/lib/traceability-receipts.server";

const TAG = `trchk${Date.now().toString(36)}`;
const orgIds: string[] = [];
let failed = 0;

function check(label: string, ok: boolean, extra?: unknown) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${!ok && extra !== undefined ? ` — ${JSON.stringify(extra)}` : ""}`);
}

async function makeOrg(name: string) {
  const org = await db.organization.create({ data: { name: `${name} ${TAG}`, type: "restaurant" } });
  orgIds.push(org.id);
  return org;
}

async function template(code: string) {
  return db.journalTemplate.upsert({ where: { code }, update: {}, create: { code, name: code, fields: [] } });
}

async function main() {
  const now = new Date("2026-12-11T09:00:00Z");
  const org = await makeOrg("Прослеживаемость");
  const other = await makeOrg("Чужая");
  const pointA = await db.building.create({ data: { organizationId: org.id, name: "Цех А" } });
  const pointB = await db.building.create({ data: { organizationId: org.id, name: "Цех Б" } });
  const products = await template("incoming_control");
  const raw = await template("incoming_raw_materials_control");

  const sugarBatch = await db.batch.create({
    data: {
      organizationId: org.id,
      buildingId: pointA.id,
      code: `B-${TAG}-1`,
      productName: "Сахар",
      supplier: "Сахарный завод",
      quantity: 40,
      unit: "kg",
      receivedAt: new Date("2026-12-08T08:00:00Z"),
    },
  });
  await db.batch.create({
    data: {
      organizationId: org.id,
      buildingId: pointB.id,
      code: `B-${TAG}-2`,
      productName: "Соль цеха Б",
      quantity: 1,
      unit: "kg",
    },
  });
  await db.batch.create({
    data: {
      organizationId: org.id,
      buildingId: pointA.id,
      code: `B-${TAG}-3`,
      productName: "Израсходованная партия",
      quantity: 0,
      unit: "kg",
      status: "consumed",
    },
  });

  await db.journalDocument.createMany({
    data: [
      {
        organizationId: org.id,
        templateId: raw.id,
        buildingId: pointA.id,
        title: "Декабрь — сырьё",
        dateFrom: new Date("2026-12-01"),
        dateTo: new Date("2026-12-31"),
        config: {
          rows: [
            {
              id: "r1",
              deliveryDate: "2026-12-05",
              productName: "Крахмал Lyckeby PU 51-010",
              supplier: "ООО Тара-Сервис",
              batchInfo: "25 кг, партия 778, 01.11.2026",
              acceptanceDecision: "accept",
            },
            { id: "r2", deliveryDate: "2026-12-06", productName: "Мука отклонённая", acceptanceDecision: "reject" },
            {
              id: "r3",
              deliveryDate: "2026-12-08",
              productName: "Сахар",
              supplier: "Сахарный завод",
              batchId: sugarBatch.id,
              batchCode: sugarBatch.code,
            },
          ],
        },
      },
      {
        organizationId: org.id,
        templateId: products.id,
        buildingId: null,
        title: "Декабрь — продукция (общий)",
        dateFrom: new Date("2026-12-01"),
        dateTo: new Date("2026-12-31"),
        config: {
          rows: [{ id: "p1", deliveryDate: "2026-12-09", productName: "Сливки 33%", manufacturerSupplier: "Молкомбинат", batchInfo: "12 шт" }],
        },
      },
      {
        organizationId: org.id,
        templateId: raw.id,
        buildingId: pointB.id,
        title: "Декабрь — цех Б",
        dateFrom: new Date("2026-12-01"),
        dateTo: new Date("2026-12-31"),
        config: { rows: [{ id: "b1", deliveryDate: "2026-12-07", productName: "Мука цеха Б" }] },
      },
      {
        organizationId: org.id,
        templateId: raw.id,
        buildingId: pointA.id,
        title: "Старый",
        dateFrom: new Date("2026-03-01"),
        dateTo: new Date("2026-03-31"),
        config: { rows: [{ id: "o1", deliveryDate: "2026-03-05", productName: "Старое сырьё" }] },
      },
      {
        organizationId: other.id,
        templateId: raw.id,
        title: "Чужой",
        dateFrom: new Date("2026-12-01"),
        dateTo: new Date("2026-12-31"),
        config: { rows: [{ id: "x1", deliveryDate: "2026-12-05", productName: "Чужое сырьё" }] },
      },
    ],
  });

  const receipts = await loadTraceabilityReceipts({
    organizationId: org.id,
    pointId: pointA.id,
    journalCodes: TRACEABILITY_RECEIPT_JOURNAL_CODES,
    now,
  });
  const names = receipts.map((item) => `${item.source}:${item.productName}`);
  console.log(names.join(" | "));

  check(
    "rows of both receiving journals and the point's batches, newest first",
    JSON.stringify(names) ===
      JSON.stringify(["acceptance:Сливки 33%", "batch:Сахар", "acceptance:Крахмал Lyckeby PU 51-010"]),
    names,
  );
  const starch = receipts.find((item) => item.productName.startsWith("Крахмал"));
  check(
    "batch number, production date and quantity are read from the row",
    starch?.batchNumber === "778" && starch.productionDate === "2026-11-01" && starch.quantity === 25 && starch.unit === "kg",
    starch,
  );
  check("rejected row is not listed", !names.some((name) => name.includes("отклонённая")));
  check("row with a batch is listed once, as the batch", names.filter((name) => name.endsWith(":Сахар")).length === 1 && receipts.find((item) => item.productName === "Сахар")?.batchId === sugarBatch.id);
  check("another point's rows and batches are not listed", !names.some((name) => name.includes("цеха Б")));
  check("documents older than 180 days are not listed", !names.some((name) => name.includes("Старое")));
  check("another organization is not listed", !names.some((name) => name.includes("Чужое")));
  check("consumed batches are not listed", !names.some((name) => name.includes("Израсходованная")));

  const rawOnly = await loadTraceabilityReceipts({
    organizationId: org.id,
    pointId: pointA.id,
    journalCodes: ["incoming_raw_materials_control"],
    now,
  });
  check(
    "journals the person may not read are left out",
    !rawOnly.some((item) => item.productName === "Сливки 33%") && rawOnly.some((item) => item.productName.startsWith("Крахмал")),
  );

  const noJournals = await loadTraceabilityReceipts({ organizationId: org.id, pointId: pointA.id, journalCodes: [], now });
  check(
    "without journal access only batches remain",
    noJournals.length === 1 && noJournals[0].source === "batch",
    noJournals.map((item) => item.productName),
  );

  const shared = await loadTraceabilityReceipts({
    organizationId: org.id,
    pointId: null,
    journalCodes: TRACEABILITY_RECEIPT_JOURNAL_CODES,
    now,
  });
  check("a document without a point sees every point", shared.some((item) => item.productName === "Мука цеха Б"));
}

main()
  .catch((error) => {
    failed += 1;
    console.error(error);
  })
  .finally(async () => {
    await db.organization.deleteMany({ where: { id: { in: orgIds } } }).catch(() => undefined);
    await db.$disconnect();
    console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
    process.exit(failed === 0 ? 0 : 1);
  });
