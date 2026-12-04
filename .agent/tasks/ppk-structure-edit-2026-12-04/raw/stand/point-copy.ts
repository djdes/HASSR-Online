/* AC5: a new point gets a copy of the organization's structure (generic ensurePointPpk copy). */
import "/home/user/HASSR-Online/scripts/e2e/env";
import { readFileSync } from "node:fs";
import { db } from "@/lib/db";
import { ensurePointPpk } from "@/lib/ppk/scope.server";
import { PPK_LAYOUT_BLOCK, defaultPpkLayout, normalizePpkLayout, setLayoutItemHidden, setLayoutItemTitle, moveLayoutItem } from "@/lib/ppk/structure-layout";
import { loadPpkStructure } from "@/lib/ppk/structure-layout.server";

async function main() {
  const { orgId } = JSON.parse(readFileSync("/tmp/claude-0/s/222020490294/scratchpad/stand/data.json", "utf8"));
  let layout = setLayoutItemHidden(defaultPpkLayout(), "2-5", true);
  layout = setLayoutItemTitle(layout, "1-9", "Термины и сокращения");
  layout = moveLayoutItem(layout, "app-6", "primary", 0);
  // Organization-level custom structure, written exactly like the API does (singleton record).
  await db.ppkRecord.create({ data: { organizationId: orgId, buildingId: null, block: PPK_LAYOUT_BLOCK, singleton: PPK_LAYOUT_BLOCK, data: layout as never } });
  const building = await db.building.create({ data: { organizationId: orgId, name: "Точка на Ленина", kind: "point" } });
  await ensurePointPpk({ organizationId: orgId, buildingId: building.id });
  const copy = await db.ppkRecord.findFirst({ where: { organizationId: orgId, buildingId: building.id, block: PPK_LAYOUT_BLOCK }, select: { singleton: true, data: true } });
  const point = await loadPpkStructure({ organizationId: orgId, buildingId: building.id });
  const org = await loadPpkStructure({ organizationId: orgId, buildingId: null });
  const result = {
    pointRecordSingleton: copy?.singleton,
    // jsonb reorders object keys: compare normalized layouts.
    pointRecordEqualsOrg: JSON.stringify(normalizePpkLayout(copy?.data)) === JSON.stringify(layout),
    pointHidden: point.hidden.map((item) => item.id),
    pointFirstItems: point.sections[0].items.slice(0, 3).map((item) => `${item.number} ${item.id}${item.customTitle ? ` «${item.customTitle}»` : ""}`),
    pointTermsTitle: point.items.find((item) => item.id === "1-9")?.customTitle,
    orgTotal: org.items.length,
    pointTotal: point.items.length,
  };
  console.log(JSON.stringify(result, null, 2));
  // Independent copies: changing the point does not change the organization.
  await db.ppkRecord.updateMany({ where: { organizationId: orgId, buildingId: building.id, block: PPK_LAYOUT_BLOCK }, data: { data: defaultPpkLayout() as never } });
  const orgAfter = await db.ppkRecord.findFirst({ where: { organizationId: orgId, buildingId: null, block: PPK_LAYOUT_BLOCK }, select: { data: true } });
  console.log(JSON.stringify({ orgUnchangedAfterPointEdit: JSON.stringify(normalizePpkLayout(orgAfter?.data)) === JSON.stringify(layout) }));
  // Clean up: the live UI check starts from the standard structure at the organization level.
  await db.ppkRecord.deleteMany({ where: { organizationId: orgId } });
  await db.building.delete({ where: { id: building.id } });
}

main()
  .then(() => db.$disconnect())
  .catch(async (error) => {
    console.error(error);
    await db.$disconnect();
    process.exit(1);
  });
