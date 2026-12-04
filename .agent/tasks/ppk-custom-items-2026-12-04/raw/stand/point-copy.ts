/*
 * AC7: a new point gets the organization's custom item — the structure, the item text and its files —
 * through the generic `ensurePointPpk` copy. Local stand database only.
 *
 *   source stand-env.sh && npx tsx point-copy.ts <data.json>
 */
import "/home/user/HASSR-Online/scripts/e2e/env";
import { readFileSync } from "node:fs";
import { db } from "@/lib/db";
import { PPK_CUSTOM_TEXT_BLOCK, customItemFolder, customItemTextSingleton } from "@/lib/ppk/custom-items";
import { loadCustomItemText } from "@/lib/ppk/custom-items.server";
import { ensurePointPpk } from "@/lib/ppk/scope.server";
import { PPK_LAYOUT_BLOCK, addLayoutCustomItem, defaultPpkLayout, normalizePpkLayout } from "@/lib/ppk/structure-layout";
import { loadPpkStructure } from "@/lib/ppk/structure-layout.server";

const C = "c-pointcopy001";

async function main() {
  if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(process.env.DATABASE_URL ?? "")) throw new Error("local database only");
  const { orgId } = JSON.parse(readFileSync(process.argv[2], "utf8")) as { orgId: string };
  const layout = addLayoutCustomItem(defaultPpkLayout(), "plan", C, "Программа обучения персонала");
  // Organization-level data, written exactly like the API does.
  await db.ppkRecord.create({ data: { organizationId: orgId, buildingId: null, block: PPK_LAYOUT_BLOCK, singleton: PPK_LAYOUT_BLOCK, data: layout as never } });
  await db.ppkRecord.create({
    data: { organizationId: orgId, buildingId: null, block: PPK_CUSTOM_TEXT_BLOCK, singleton: customItemTextSingleton(C, null), data: { item: C, text: "Обучение раз в год." } },
  });
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  await db.knowledgeDocument.create({
    data: { organizationId: orgId, buildingId: null, folder: customItemFolder(C), title: "приказ.png", fileName: "приказ.png", mimeType: "image/png", sizeBytes: png.byteLength, content: png, uploadedByName: "Стенд" },
  });

  const building = await db.building.create({ data: { organizationId: orgId, name: "Точка на Мира", kind: "point" } });
  try {
    await ensurePointPpk({ organizationId: orgId, buildingId: building.id });
    const scope = { organizationId: orgId, buildingId: building.id };
    const point = await loadPpkStructure(scope);
    const pointItem = point.items.find((item) => item.id === C);
    const pointLayout = await db.ppkRecord.findFirst({ where: { organizationId: orgId, buildingId: building.id, block: PPK_LAYOUT_BLOCK }, select: { singleton: true, data: true } });
    const pointTextRecord = await db.ppkRecord.findFirst({ where: { organizationId: orgId, buildingId: building.id, block: PPK_CUSTOM_TEXT_BLOCK }, select: { singleton: true } });
    const pointText = await loadCustomItemText(scope, C);
    const pointFiles = await db.knowledgeDocument.findMany({ where: { organizationId: orgId, buildingId: building.id, folder: customItemFolder(C) }, select: { fileName: true, sizeBytes: true } });
    const result = {
      pointLayoutSingleton: pointLayout?.singleton,
      // jsonb reorders object keys: compare normalized layouts.
      pointLayoutEqualsOrg: JSON.stringify(normalizePpkLayout(pointLayout?.data)) === JSON.stringify(layout),
      pointItem: pointItem ? { number: pointItem.number, custom: pointItem.custom, title: pointItem.custom ? pointItem.customTitle : null } : null,
      pointTotal: point.items.length,
      pointTextSingleton: pointTextRecord?.singleton,
      expectedTextSingleton: customItemTextSingleton(C, building.id),
      pointText: pointText?.text ?? null,
      pointFiles,
    };
    console.log(JSON.stringify(result, null, 2));
    const ok =
      result.pointLayoutSingleton === `${PPK_LAYOUT_BLOCK}@${building.id}` &&
      result.pointLayoutEqualsOrg &&
      result.pointItem?.custom === true &&
      result.pointItem.number === "2.11" &&
      result.pointTotal === 33 &&
      result.pointTextSingleton === result.expectedTextSingleton &&
      result.pointText === "Обучение раз в год." &&
      pointFiles.length === 1 &&
      pointFiles[0].fileName === "приказ.png";
    console.log(ok ? "POINT COPY PASS" : "POINT COPY FAIL");
    process.exitCode = ok ? 0 : 1;
  } finally {
    // Clean up only what this check created (and the point with its copies).
    await db.ppkRecord.deleteMany({ where: { organizationId: orgId, buildingId: building.id } });
    await db.knowledgeDocument.deleteMany({ where: { organizationId: orgId, buildingId: building.id } });
    await db.building.delete({ where: { id: building.id } });
    await db.ppkRecord.deleteMany({ where: { organizationId: orgId, buildingId: null, block: { in: [PPK_LAYOUT_BLOCK, PPK_CUSTOM_TEXT_BLOCK] } } });
    await db.knowledgeDocument.deleteMany({ where: { organizationId: orgId, buildingId: null, folder: customItemFolder(C) } });
  }
}

main()
  .then(() => db.$disconnect())
  .catch(async (error) => {
    console.error(error);
    await db.$disconnect();
    process.exit(1);
  });
