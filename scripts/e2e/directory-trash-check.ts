/*
 * Directory bin and shared supplier/manufacturer memory (2026-12-11, .agent/tasks/directory-cleanup-2026-12-11):
 *   • the first read of `supplier`/`manufacturer` suggestions moves every value from the organization's
 *     earlier journals (rows and document lists), products and batches into the memory, once;
 *   • product suggestions include the product directory; a product in the bin is not suggested;
 *   • bin: trash / restore (a product whose name is taken again is skipped) / purge / empty;
 *     a purged name stays a tombstone and does not come back from old journals; typing it again revives it;
 *   • items older than 30 days are purged by the daily sweep;
 *   • another organization's ids are never touched.
 * Builds its own organizations in the local database and removes them.
 *
 *   npx tsx scripts/e2e/directory-trash-check.ts
 */
import "./env";

import { db } from "@/lib/db";
import {
  emptyDirectoryTrash,
  loadDirectoryTrash,
  loadPartnerDirectory,
  purgeExpiredDirectoryTrashEverywhere,
  purgeNames,
  purgeProducts,
  restoreNames,
  restoreProducts,
  trashNames,
  trashProducts,
} from "@/lib/directory-trash.server";
import { listNameSuggestions, rememberNames } from "@/lib/name-suggestions-db";

const TAG = `dtchk${Date.now().toString(36)}`;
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
  return db.journalTemplate.upsert({
    where: { code },
    update: {},
    create: { code, name: code, fields: [] },
  });
}

async function main() {
  const org = await makeOrg("Корзина");
  const other = await makeOrg("Чужая");
  const incoming = await template("incoming_raw_materials_control");
  const perishable = await template("perishable_rejection");

  // Два прошлых журнала и один текущий — у каждого свои списки.
  await db.journalDocument.createMany({
    data: [
      {
        organizationId: org.id,
        templateId: incoming.id,
        title: "Ноябрь",
        dateFrom: new Date("2026-11-01"),
        dateTo: new Date("2026-11-30"),
        config: {
          rows: [{ productName: "клубника", manufacturer: "AGRO GREEN FOR TRADE, Египет", supplier: "ООО АГРОАЙС" }],
          products: ["клубника"],
          manufacturers: ["AGRO GREEN FOR TRADE, Египет", "Старый завод"],
          suppliers: ["ООО АГРОАЙС"],
        },
      },
      {
        organizationId: org.id,
        templateId: perishable.id,
        title: "Скоропорт",
        dateFrom: new Date("2026-10-01"),
        dateTo: new Date("2026-10-31"),
        config: { rows: [{ productName: "молоко", manufacturer: "Молочный завод", supplier: "ООО Молоко" }], manufacturers: [], suppliers: [] },
      },
      {
        organizationId: org.id,
        templateId: incoming.id,
        title: "Декабрь",
        dateFrom: new Date("2026-12-01"),
        dateTo: new Date("2026-12-31"),
        config: {
          rows: [{ productName: "камедь ксантановая", manufacturer: "HENAN TEANMIMI SUGAR", supplier: "ООО РЕВАДА ЭКО" }],
          manufacturers: ["HENAN TEANMIMI SUGAR"],
          suppliers: ["ООО РЕВАДА ЭКО"],
        },
      },
    ],
  });
  await db.product.createMany({
    data: [
      { organizationId: org.id, name: "контейнер 500мл", unit: "pcs", supplier: "ООО Тара" },
      { organizationId: org.id, name: "корица", unit: "kg" },
      { organizationId: org.id, name: "Крахмал EXP-Pulpiz", unit: "kg" },
      { organizationId: other.id, name: "Чужой продукт", unit: "kg" },
    ],
  });

  /* ─── Перенос поставщиков и производителей из всех журналов ─── */
  const manufacturers = await listNameSuggestions(org.id, "manufacturer");
  const suppliers = await listNameSuggestions(org.id, "supplier");
  check(
    "manufacturers from every earlier journal (rows + lists)",
    ["HENAN TEANMIMI SUGAR", "AGRO GREEN FOR TRADE, Египет", "Старый завод", "Молочный завод"].every((name) => manufacturers.values.includes(name)),
    manufacturers.values
  );
  check(
    "suppliers from journals and products; journals newest first",
    ["ООО РЕВАДА ЭКО", "ООО АГРОАЙС", "ООО Молоко", "ООО Тара"].every((name) => suppliers.values.includes(name)) &&
      suppliers.values.indexOf("ООО РЕВАДА ЭКО") < suppliers.values.indexOf("ООО АГРОАЙС") &&
      suppliers.values.indexOf("ООО АГРОАЙС") < suppliers.values.indexOf("ООО Молоко"),
    suppliers.values
  );
  const memoryCount = await db.nameSuggestion.count({ where: { organizationId: org.id, scope: { in: ["manufacturer", "supplier"] } } });
  await listNameSuggestions(org.id, "supplier");
  check(
    "backfill runs once (second read adds nothing)",
    memoryCount === (await db.nameSuggestion.count({ where: { organizationId: org.id, scope: { in: ["manufacturer", "supplier"] } } }))
  );
  check("other organization sees none of it", (await listNameSuggestions(other.id, "supplier")).values.length === 0);

  /* ─── Подсказки сырья: справочник продуктов ─── */
  const products = await listNameSuggestions(org.id, "product");
  check(
    "product suggestions include the whole product directory",
    ["контейнер 500мл", "корица", "Крахмал EXP-Pulpiz"].every((name) => products.values.includes(name)) &&
      !products.values.includes("Чужой продукт"),
    products.values
  );

  /* ─── Корзина: продукты ─── */
  const container = await db.product.findFirstOrThrow({ where: { organizationId: org.id, name: "контейнер 500мл" } });
  const cinnamon = await db.product.findFirstOrThrow({ where: { organizationId: org.id, name: "корица" } });
  const foreign = await db.product.findFirstOrThrow({ where: { organizationId: other.id } });
  await rememberNames({ organizationId: org.id, scope: "product", values: ["контейнер 500мл"], usedAt: new Date("2026-11-15") });
  const trashed = await trashProducts(org.id, [container.id, cinnamon.id, foreign.id]);
  check("trash moves own products only", trashed.changed === 2, trashed);
  check("foreign product untouched", (await db.product.findUniqueOrThrow({ where: { id: foreign.id } })).isActive === true);
  const afterTrash = await listNameSuggestions(org.id, "product");
  check(
    "trashed product is not suggested (neither from directory nor from memory)",
    !afterTrash.values.includes("контейнер 500мл") && !afterTrash.values.includes("корица"),
    afterTrash.values
  );
  check("active product reads skip the bin", (await db.product.count({ where: { organizationId: org.id, isActive: true } })) === 1);

  // Завели «корицу» заново — восстановленная стала бы дублем.
  await db.product.create({ data: { organizationId: org.id, name: "Корица", unit: "kg" } });
  const restored = await restoreProducts(org.id, [container.id, cinnamon.id]);
  check("restore returns the product, skips a taken name", restored.changed === 1 && restored.skipped.join() === "корица", restored);
  check(
    "restored product is active again",
    (await db.product.findUniqueOrThrow({ where: { id: container.id } })).isActive === true &&
      (await listNameSuggestions(org.id, "product")).values.includes("контейнер 500мл")
  );

  await trashProducts(org.id, [container.id]);
  const purged = await purgeProducts(org.id, [container.id]);
  check("purge deletes the product row", purged.changed === 1 && (await db.product.count({ where: { id: container.id } })) === 0);
  check(
    "purged product's name does not come back from the name memory",
    !(await listNameSuggestions(org.id, "product")).values.includes("контейнер 500мл")
  );

  /* ─── Корзина: поставщики и производители ─── */
  const partners = await loadPartnerDirectory(org.id);
  const oldFactory = partners.find((row) => row.name === "Старый завод" && row.scope === "manufacturer");
  const agro = partners.find((row) => row.name === "ООО АГРОАЙС" && row.scope === "supplier");
  check("partner directory lists the memory", Boolean(oldFactory && agro), partners.map((row) => `${row.scope}:${row.name}`));
  await trashNames(org.id, [oldFactory!.id, agro!.id]);
  check(
    "trashed names leave the suggestions",
    !(await listNameSuggestions(org.id, "manufacturer")).values.includes("Старый завод") &&
      !(await listNameSuggestions(org.id, "supplier")).values.includes("ООО АГРОАЙС")
  );
  const trashList = await loadDirectoryTrash(org.id);
  check(
    "bin lists products and names",
    trashList.some((item) => item.kind === "name" && item.name === "Старый завод") &&
      trashList.some((item) => item.kind === "product" && item.name === "корица"),
    trashList
  );
  check("restore name", (await restoreNames(org.id, [agro!.id])).changed === 1 && (await listNameSuggestions(org.id, "supplier")).values.includes("ООО АГРОАЙС"));
  check("purge name → tombstone", (await purgeNames(org.id, [oldFactory!.id])).changed === 1);
  check(
    "tombstone: not in the bin, not suggested, not re-imported from old journals",
    !(await loadDirectoryTrash(org.id)).some((item) => item.name === "Старый завод") &&
      !(await listNameSuggestions(org.id, "manufacturer")).values.includes("Старый завод")
  );
  await rememberNames({ organizationId: org.id, scope: "manufacturer", values: ["Старый завод"] });
  check("typing the name again revives it", (await listNameSuggestions(org.id, "manufacturer")).values[0] === "Старый завод");

  /* ─── Срок 30 дней ─── */
  const longAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
  const molokoSupplier = await db.nameSuggestion.findFirstOrThrow({ where: { organizationId: org.id, scope: "supplier", value: "ООО Молоко" } });
  await db.nameSuggestion.update({ where: { id: molokoSupplier.id }, data: { deletedAt: longAgo } });
  await db.product.update({ where: { id: cinnamon.id }, data: { deletedAt: longAgo } });
  const swept = await purgeExpiredDirectoryTrashEverywhere();
  check("daily sweep purges items older than 30 days", swept.products >= 1 && swept.names >= 1, swept);
  check(
    "swept items are gone",
    (await db.product.count({ where: { id: cinnamon.id } })) === 0 &&
      (await db.nameSuggestion.findUniqueOrThrow({ where: { id: molokoSupplier.id } })).purgedAt !== null
  );

  /* ─── Очистить корзину ─── */
  const krahmal = await db.product.findFirstOrThrow({ where: { organizationId: org.id, name: "Крахмал EXP-Pulpiz" } });
  await trashProducts(org.id, [krahmal.id]);
  await trashNames(org.id, [agro!.id]);
  const emptied = await emptyDirectoryTrash(org.id);
  check("empty bin purges everything in it", emptied.changed === 2 && (await loadDirectoryTrash(org.id)).length === 0, emptied);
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
