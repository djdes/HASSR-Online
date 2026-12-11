import test from "node:test";
import assert from "node:assert/strict";

import { NORM_CATALOG } from "./norm-catalog";
import { NORM_JOURNALS, linkedJournals } from "./norm-journals";
import { ALL_JOURNAL_CODES } from "@/lib/onboarding-presets";
import { SPHERE_RULES } from "@/lib/sphere-journal-rules";

test("связи: документы из каталога, журналы — существующие коды, без повторов", () => {
  for (const [id, codes] of Object.entries(NORM_JOURNALS)) {
    assert.ok(NORM_CATALOG.some((doc) => doc.id === id), `${id} в каталоге`);
    assert.ok(codes.length > 0, id);
    assert.equal(new Set(codes).size, codes.length, id);
    for (const code of codes) assert.ok(ALL_JOURNAL_CODES.includes(code), `${id}: журнал ${code}`);
  }
});

/** Подписи норм в правилах сфер → документ каталога. */
const LAW_LABEL_TO_NORM: Record<string, string> = {
  "СанПиН 2.3/2.4.4282-26": "sanpin-4282",
  "ТР ТС 021/2011, ст. 10": "trts-021",
  "СанПиН 3.3686-21": "sanpin-3686",
  "СанПиН 2.1.3684-21": "sanpin-3684",
  "СП 2.1.4284-26": "sp-4284",
};

test("журнал, который правила сфер обосновывают документом каталога, связан с этим документом", () => {
  let checked = 0;
  for (const rules of Object.values(SPHERE_RULES)) {
    for (const rule of rules.electronicRequired) {
      if (!rule.law) continue;
      const normId = LAW_LABEL_TO_NORM[rule.law.label];
      if (!normId) continue;
      checked += 1;
      assert.ok(NORM_JOURNALS[normId]?.includes(rule.code), `${rules.sphere}: ${rule.code} → ${normId}`);
    }
  }
  assert.ok(checked > 20, `проверено правил: ${checked}`);
});

test("linkedJournals: только включённые журналы документа, порядок включённых", () => {
  const enabled = [
    { code: "cold_equipment_control", name: "Холод" },
    { code: "med_books", name: "Медкнижки" },
    { code: "hygiene", name: "Гигиена" },
  ];
  assert.deepEqual(linkedJournals({ id: "sanpin-4282" }, enabled).map((j) => j.code), ["cold_equipment_control", "hygiene"]);
  assert.deepEqual(linkedJournals({ id: "order-29n" }, enabled).map((j) => j.code), ["med_books"]);
  assert.deepEqual(linkedJournals({ id: "fz-52" }, enabled), []);
});
