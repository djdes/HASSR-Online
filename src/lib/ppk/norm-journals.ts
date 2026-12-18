/**
 * Связь нормативных документов каталога с журналами: какие журналы ведутся
 * по документу. Показывается во вкладке «Нормативные документы» под
 * документом — ссылками на включённые у объекта журналы.
 *
 * Набор намеренно узкий: только журналы, которых документ касается прямо
 * (формы приложений СанПиН, правила из `sphere-journal-rules.ts`, учёт СИЗ,
 * поверка средств измерений и т. п.). Тест сверяет его с правилами сфер.
 */
import type { NormDoc } from "./norm-catalog";

export const NORM_JOURNALS: Readonly<Record<string, readonly string[]>> = {
  "trts-021": ["incoming_raw_materials_control", "finished_product", "metal_impurity", "traceability_test", "ccp_monitoring"],
  "sanpin-4282": [
    "hygiene",
    "cold_equipment_control",
    "climate_control",
    "finished_product",
    "perishable_rejection",
    "fryer_oil",
    "daily_samples",
    "vitaminization",
  ],
  "sanpin-3684": ["medical_waste_b"],
  "sanpin-3686": ["pest_control", "disinfectant_usage"],
  "sp-4284": ["general_cleaning", "disinfectant_usage", "presterilization", "instrument_sterilization", "pool_water_control"],
  "order-29n": ["med_books"],
  "order-90n": ["med_books"],
  "order-229": ["med_books"],
  "order-1122n": ["med_books"],
  "order-msh-862": ["incoming_control"],
  "fz-102": ["equipment_calibration"],
  "pp-604": ["product_writeoff"],
  "pp-2464": ["staff_training"],
  "order-766n": ["ppe_issuance"],
  "order-767n": ["ppe_issuance"],
  "gost-51705": ["ccp_monitoring", "traceability_test", "audit_plan", "audit_protocol", "audit_report"],
};

/** Журналы документа из тех, что включены у объекта; порядок — как в `enabled`. */
export function linkedJournals<J extends { code: string }>(doc: Pick<NormDoc, "id">, enabled: readonly J[]): J[] {
  const codes = NORM_JOURNALS[doc.id];
  if (!codes) return [];
  return enabled.filter((journal) => codes.includes(journal.code));
}
