/*
 * Traceability output "pick from the finished product log" (2026-12-11, .agent/tasks/journal-receipts-reuse-2026-12-11):
 *   • released rows of the finished_product log of the document's point (and shared documents) are listed;
 *   • rows "release: no", rows older than 14 days, other points and other organizations are not;
 *   • one line per product, the freshest production first.
 * Builds its own organizations in the local database and removes them.
 *
 *   npx tsx scripts/e2e/finished-outputs-check.ts
 */
import "./env";

import { db } from "@/lib/db";
import { loadFinishedOutputs } from "@/lib/finished-outputs.server";

const TAG = `fochk${Date.now().toString(36)}`;
const orgIds: string[] = [];
let failed = 0;

function check(label: string, ok: boolean, extra?: unknown) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${!ok && extra !== undefined ? ` — ${JSON.stringify(extra)}` : ""}`);
}

async function main() {
  const now = new Date("2026-12-11T09:00:00Z");
  const org = await db.organization.create({ data: { name: `Выпуск ${TAG}`, type: "restaurant" } });
  const other = await db.organization.create({ data: { name: `Чужая ${TAG}`, type: "restaurant" } });
  orgIds.push(org.id, other.id);
  const pointA = await db.building.create({ data: { organizationId: org.id, name: "Цех А" } });
  const pointB = await db.building.create({ data: { organizationId: org.id, name: "Цех Б" } });
  const template = await db.journalTemplate.upsert({
    where: { code: "finished_product" },
    update: {},
    create: { code: "finished_product", name: "finished_product", fields: [] },
  });
  const doc = (organizationId: string, buildingId: string | null, title: string, from: string, to: string, rows: object[]) => ({
    organizationId,
    templateId: template.id,
    buildingId,
    title,
    dateFrom: new Date(from),
    dateTo: new Date(to),
    config: { rows },
  });

  await db.journalDocument.createMany({
    data: [
      doc(org.id, pointA.id, "Цех А", "2026-12-01", "2026-12-31", [
        { id: "a1", productName: "Пельмени", productionDateTime: "2026-12-05T10:00", portionWeight: "250", releaseAllowed: "yes" },
        { id: "a2", productName: "Пельмени", productionDateTime: "2026-12-10T10:00", releaseAllowed: "yes" },
        { id: "a3", productName: "Суп забракованный", productionDateTime: "2026-12-10T11:00", releaseAllowed: "no" },
        { id: "a4", productName: "Салат ноябрьский", productionDateTime: "2026-11-20T11:00", releaseAllowed: "yes" },
      ]),
      doc(org.id, null, "Общий", "2026-12-01", "2026-12-31", [
        { id: "s1", productName: "Котлета", productionDateTime: "2026-12-11T08:00", releaseAllowed: "yes" },
      ]),
      doc(org.id, pointB.id, "Цех Б", "2026-12-01", "2026-12-31", [
        { id: "b1", productName: "Блины цеха Б", productionDateTime: "2026-12-10T08:00", releaseAllowed: "yes" },
      ]),
      doc(org.id, pointA.id, "Старый", "2026-10-01", "2026-10-31", [
        { id: "o1", productName: "Октябрьский торт", productionDateTime: "2026-10-10T08:00", releaseAllowed: "yes" },
      ]),
      doc(other.id, null, "Чужой", "2026-12-01", "2026-12-31", [
        { id: "x1", productName: "Чужой пирог", productionDateTime: "2026-12-10T08:00", releaseAllowed: "yes" },
      ]),
    ],
  });

  const outputs = await loadFinishedOutputs({ organizationId: org.id, pointId: pointA.id, now });
  const names = outputs.map((item) => item.productName);
  check("point A sees its own and shared output, freshest first", JSON.stringify(names) === JSON.stringify(["Котлета", "Пельмени"]), names);
  check("one line per product, the latest production", outputs.find((item) => item.productName === "Пельмени")?.madeAt === "2026-12-10");
  check("release refused is not listed", !names.includes("Суп забракованный"));
  check("rows older than 14 days are not listed", !names.includes("Салат ноябрьский") && !names.includes("Октябрьский торт"));
  check("another point is not listed", !names.includes("Блины цеха Б"));
  check("another organization is not listed", !names.includes("Чужой пирог"));

  const shared = await loadFinishedOutputs({ organizationId: org.id, pointId: null, now });
  check("a document without a point sees every point", shared.some((item) => item.productName === "Блины цеха Б"));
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
