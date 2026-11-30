/**
 * Разовая починка (тикет 2026-11-30): документы точек, где ответственным или
 * проверяющим стоит человек, закреплённый только за другим объектом
 * (документы созданы до ответственных по точкам). Прогоняет по ним каскад
 * ответственных: действующие ответственные точки, авто-подбор из её людей,
 * а без замены — пусто. Только активные документы; закрытые не трогаем.
 *
 * Usage: tsx scripts/repair-stray-responsibles.ts [--apply]
 */
import { db } from "../src/lib/db";
import { applyResponsiblesToDocuments, isStrayAtPoint } from "../src/lib/journal-responsibles-cascade";

async function main() {
  const apply = process.argv.includes("--apply");
  const docs = await db.journalDocument.findMany({
    where: { status: "active", buildingId: { not: null }, OR: [{ responsibleUserId: { not: null } }, { verifierUserId: { not: null } }] },
    select: { id: true, organizationId: true, templateId: true, buildingId: true, responsibleUserId: true, verifierUserId: true, template: { select: { code: true } } },
  });
  const orgIds = [...new Set(docs.map((d) => d.organizationId))];
  const [buildings, users] = await Promise.all([
    db.building.findMany({ where: { organizationId: { in: orgIds } }, select: { id: true, organizationId: true, kind: true } }),
    db.user.findMany({
      where: { id: { in: [...new Set(docs.flatMap((d) => [d.responsibleUserId, d.verifierUserId]).filter((id): id is string => Boolean(id)))] } },
      select: { id: true, name: true, buildingIds: true },
    }),
  ]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const groups = new Map<string, { organizationId: string; templateId: string; code: string; ids: string[] }>();
  for (const doc of docs) {
    const orgBuildings = buildings.filter((b) => b.organizationId === doc.organizationId);
    if (orgBuildings.length < 2) continue;
    const args = {
      orgBuildingIds: orgBuildings.map((b) => b.id),
      officeIds: orgBuildings.filter((b) => b.kind === "office").map((b) => b.id),
      buildingId: doc.buildingId as string,
    };
    const stray = [doc.responsibleUserId, doc.verifierUserId].filter(
      (id) => id && isStrayAtPoint({ ...args, userBuildingIds: userById.get(id)?.buildingIds ?? undefined }),
    );
    if (stray.length === 0) continue;
    console.log(`${doc.template.code} ${doc.id} @${doc.buildingId}: ${stray.map((id) => userById.get(id as string)?.name).join(", ")}`);
    const key = `${doc.organizationId}:${doc.templateId}`;
    const group = groups.get(key) ?? { organizationId: doc.organizationId, templateId: doc.templateId, code: doc.template.code, ids: [] };
    group.ids.push(doc.id);
    groups.set(key, group);
  }
  console.log(`документов: ${[...groups.values()].reduce((n, g) => n + g.ids.length, 0)}, журналов: ${groups.size}`);
  if (!apply) return console.log("сухой прогон — добавьте --apply");

  let updated = 0;
  for (const group of groups.values()) {
    const access = await db.jobPositionJournalAccess.findMany({
      where: { organizationId: group.organizationId, templateId: group.templateId },
      select: { jobPositionId: true },
    });
    updated += await applyResponsiblesToDocuments({
      organizationId: group.organizationId,
      templateId: group.templateId,
      journalCode: group.code,
      positionIds: access.map((a) => a.jobPositionId),
      scope: "active-any",
      onlyDocumentIds: group.ids,
    });
  }
  console.log(`обновлено документов: ${updated}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
