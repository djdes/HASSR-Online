import test from "node:test";
import assert from "node:assert/strict";

import { NORM_CATALOG, NORM_GROUPS, RETIRED_NORM_IDS, migrateNormIds } from "./norm-catalog";

test("id каталога уникальны, у каждого записи есть название и раздел", () => {
  const ids = NORM_CATALOG.map((doc) => doc.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const doc of NORM_CATALOG) {
    assert.ok(doc.title.trim().length > 0, doc.id);
    assert.ok(!doc.title.endsWith("."), `${doc.id}: без точки в конце`);
    assert.ok((NORM_GROUPS as readonly string[]).includes(doc.group), doc.id);
    assert.equal(typeof doc.recommended, "boolean", doc.id);
  }
});

test("состав по перечню «Нормативка» (2026-12-11): 71 документ в 9 разделах, 14 рекомендуемых", () => {
  assert.equal(NORM_CATALOG.length, 71);
  const perGroup = Object.fromEntries(NORM_GROUPS.map((group) => [group, NORM_CATALOG.filter((doc) => doc.group === group).length]));
  assert.deepEqual(perGroup, { laws: 14, eaeu: 13, sanitary: 8, hygiene: 6, veterinary: 2, government: 5, codes: 13, safety: 5, guidelines: 5 });
  // Документы идут по разделам подряд, как в перечне.
  const order = NORM_CATALOG.map((doc) => NORM_GROUPS.indexOf(doc.group));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.equal(NORM_CATALOG.filter((doc) => doc.recommended).length, 14);
  for (const id of ["fz-52", "fz-29", "trts-021", "trts-022", "sanpin-4282", "sp-1058", "sanpin-3686", "sanpin-3685", "gost-51705", "order-29n"]) {
    assert.ok(NORM_CATALOG.find((doc) => doc.id === id)?.recommended, id);
  }
  assert.equal(NORM_CATALOG.find((doc) => doc.id === "trts-033")?.recommended, false);
  assert.match(NORM_CATALOG.find((doc) => doc.id === "sp-4284")?.title ?? "", /^СП 2\.1\.4284-26 /);
  assert.match(NORM_CATALOG.find((doc) => doc.id === "gost-51705")?.title ?? "", /Системы менеджмента качества/);
  assert.ok(!NORM_CATALOG.some((doc) => /3678-20|3648-20/.test(doc.title)), "старые СанПиН 3678-20 и СП 3648-20 убраны");
});

test("выбывшие документы: преемник из каталога или снятие отметки", () => {
  for (const [id, next] of Object.entries(RETIRED_NORM_IDS)) {
    assert.ok(!NORM_CATALOG.some((doc) => doc.id === id), `${id} не в каталоге`);
    if (next !== null) assert.ok(NORM_CATALOG.some((doc) => doc.id === next), `${next} в каталоге`);
  }
  assert.deepEqual(migrateNormIds(["fz-52", "sanpin-3678", "sp-3648", "sp-4284"]), ["fz-52", "sp-4284"]);
  assert.deepEqual(migrateNormIds(["nope"]), ["nope"]);
});
