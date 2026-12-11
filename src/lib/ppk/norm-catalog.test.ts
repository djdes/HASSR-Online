import test from "node:test";
import assert from "node:assert/strict";

import {
  NORM_CATALOG,
  NORM_GROUPS,
  RETIRED_NORM_IDS,
  fullNormTitle,
  migrateNormIds,
  normMatchesQuery,
} from "./norm-catalog";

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

test("название и пояснение: пояснение — реквизиты и применимость, полная формулировка их соединяет", () => {
  const fz52 = NORM_CATALOG.find((doc) => doc.id === "fz-52")!;
  assert.equal(fz52.title, "Федеральный закон от 30.03.1999 № 52-ФЗ «О санитарно-эпидемиологическом благополучии населения»");
  assert.equal(
    fullNormTitle(fz52),
    "Федеральный закон от 30.03.1999 № 52-ФЗ «О санитарно-эпидемиологическом благополучии населения». Для организации производственного контроля учитываются, в частности, статьи 11, 15, 17, 24, 25, 29, 32, 34 и 36",
  );
  const sp4284 = NORM_CATALOG.find((doc) => doc.id === "sp-4284")!;
  assert.match(sp4284.note ?? "", /^утверждённые постановлением .* № 20, в применимой части$/);
  assert.equal(fullNormTitle(sp4284), `${sp4284.title}, ${sp4284.note}`);
  assert.equal(fullNormTitle({ title: "Гражданский кодекс Российской Федерации" }), "Гражданский кодекс Российской Федерации");
  for (const doc of NORM_CATALOG) {
    if (doc.note) assert.ok(!doc.title.includes(doc.note), `${doc.id}: пояснение не повторяется в названии`);
  }
  assert.equal(NORM_CATALOG.filter((doc) => doc.note).length, 20);
});

test("поиск: по номеру, словам названия и пояснения; регистр и «ё» не важны", () => {
  const ids = (query: string) => NORM_CATALOG.filter((doc) => normMatchesQuery(doc, query)).map((doc) => doc.id);
  assert.deepEqual(ids("4282"), ["sanpin-4282"]);
  assert.deepEqual(ids("29н"), ["order-29n"]);
  assert.ok(ids("ПРИМЕНИМОЙ ЧАСТИ").includes("sp-4284"));
  assert.ok(ids("её маркировки").includes("trts-022"));
  assert.ok(ids("ее маркировки").includes("trts-022"));
  assert.equal(ids("  ").length, NORM_CATALOG.length);
  assert.deepEqual(ids("нет такого документа"), []);
});
