/* Сгенерировано из core.json: все страницы ядра, кроме новых статей блога (те — в prisma/seed-articles.ts). */
import type { SemanticPageText } from "../types";
import { PAGE as P_home } from "./home";
import { PAGE as P_zhurnaly_dlya_obschepita } from "./zhurnaly-dlya-obschepita";
import { PAGE as P_finished_product } from "./finished_product";
import { PAGE as P_cold_equipment_control } from "./cold_equipment_control";
import { PAGE as P_incoming_control } from "./incoming_control";
import { PAGE as P_fryer_oil } from "./fryer_oil";
import { PAGE as P_cleaning } from "./cleaning";
import { PAGE as P_general_cleaning } from "./general_cleaning";
import { PAGE as P_equipment_maintenance } from "./equipment_maintenance";
import { PAGE as P_tableware_breakage } from "./tableware_breakage";
import { PAGE as P_pest_control } from "./pest_control";
import { PAGE as P_climate_control } from "./climate_control";
import { PAGE as P_med_books } from "./med_books";
import { PAGE as P_vitaminization } from "./vitaminization";
import { PAGE as P_traceability_test } from "./traceability_test";
import { PAGE as P_uv_lamp_runtime } from "./uv_lamp_runtime";
import { PAGE as P_equipment_cleaning } from "./equipment_cleaning";
import { PAGE as P_instrument_sterilization } from "./instrument_sterilization";
import { PAGE as P_disinfectant_usage } from "./disinfectant_usage";
import { PAGE as P_zhurnal_planovo_predupreditelnyh_rabot } from "./zhurnal-planovo-predupreditelnyh-rabot";
import { PAGE as P_daily_samples } from "./daily_samples";
import { PAGE as P_complaint_register } from "./complaint_register";
import { PAGE as P_glass_control } from "./glass_control";
import { PAGE as P_transport_temperature } from "./transport_temperature";
import { PAGE as P_hygiene } from "./hygiene";
import { PAGE as P_metal_impurity } from "./metal_impurity";
import { PAGE as P_equipment_calibration } from "./equipment_calibration";
import { PAGE as P_zhurnal_vlazhnosti_i_temperatury_v_pomeshchenii } from "./zhurnal-vlazhnosti-i-temperatury-v-pomeshchenii";
import { PAGE as P_dlya_detskogo_sada } from "./dlya-detskogo-sada";
import { PAGE as P_zhurnaly_dlya_shkolnoy_stolovoy } from "./zhurnaly-dlya-shkolnoy-stolovoy";
import { PAGE as P_zhurnal_predsterilizacionnoy_obrabotki } from "./zhurnal-predsterilizacionnoy-obrabotki";
import { PAGE as P_zhurnal_osmotra_pomeshcheniy_pered_zakrytiem } from "./zhurnal-osmotra-pomeshcheniy-pered-zakrytiem";
import { PAGE as P_zhurnal_utilizacii_pishchevyh_othodov } from "./zhurnal-utilizacii-pishchevyh-othodov";
import { PAGE as P_zhurnal_nesootvetstvuyushchey_produkcii } from "./zhurnal-nesootvetstvuyushchey-produkcii";
import { PAGE as P_zhurnal_obrabotki_yaic } from "./zhurnal-obrabotki-yaic";
import { PAGE as P_zhurnal_proizvodstvennogo_kontrolya } from "./zhurnal-proizvodstvennogo-kontrolya";
import { PAGE as P_zhurnal_ochistki_ventilyacii } from "./zhurnal-ochistki-ventilyacii";
import { PAGE as P_prikazy } from "./prikazy";
import { PAGE as P_o_sozdanii_rabochey_gruppy_haccp } from "./o-sozdanii-rabochey-gruppy-haccp";
import { PAGE as P_akt_zabrakovki_tovara } from "./akt-zabrakovki-tovara";
import { PAGE as P_programma_proizvodstvennogo_kontrolya } from "./programma-proizvodstvennogo-kontrolya";
import { PAGE as P_akt_spisaniya_produktov_pitaniya } from "./akt-spisaniya-produktov-pitaniya";
import { PAGE as P_akt_ochistki_vozduhovodov } from "./akt-ochistki-vozduhovodov";
import { PAGE as P_dokumenty_haccp_dlya_obshchepita } from "./dokumenty-haccp-dlya-obshchepita";
import { PAGE as P_dlya_kafe } from "./dlya-kafe";
import { PAGE as P_training_plan } from "./training_plan";
import { PAGE as P_grafik_uborki_tualeta } from "./grafik-uborki-tualeta";
import { PAGE as P_ration_control } from "./ration_control";
import { PAGE as P_generalnaya_uborka_restorana } from "./generalnaya-uborka-restorana";
import { PAGE as P_usloviya_i_sroki_hraneniya_produktov_obshchepit } from "./usloviya-i-sroki-hraneniya-produktov-obshchepit";
import { PAGE as P_sanpin_2_3_2_4_4282_26 } from "./sanpin-2-3-2-4-4282-26";
import { PAGE as P_dlya_magazina } from "./dlya-magazina";
import { PAGE as P_sanitary_day_control } from "./sanitary_day_control";
import { PAGE as P_markirovka_produktov_i_zagotovok_na_kuhne } from "./markirovka-produktov-i-zagotovok-na-kuhne";
import { PAGE as P_tri_vida_uborki } from "./tri-vida-uborki";

export const SEMANTIC_PAGES: Readonly<Record<string, SemanticPageText>> = {
  "home": P_home,
  "zhurnaly-dlya-obschepita": P_zhurnaly_dlya_obschepita,
  "finished_product": P_finished_product,
  "cold_equipment_control": P_cold_equipment_control,
  "incoming_control": P_incoming_control,
  "fryer_oil": P_fryer_oil,
  "cleaning": P_cleaning,
  "general_cleaning": P_general_cleaning,
  "equipment_maintenance": P_equipment_maintenance,
  "tableware_breakage": P_tableware_breakage,
  "pest_control": P_pest_control,
  "climate_control": P_climate_control,
  "med_books": P_med_books,
  "vitaminization": P_vitaminization,
  "traceability_test": P_traceability_test,
  "uv_lamp_runtime": P_uv_lamp_runtime,
  "equipment_cleaning": P_equipment_cleaning,
  "instrument_sterilization": P_instrument_sterilization,
  "disinfectant_usage": P_disinfectant_usage,
  "zhurnal-planovo-predupreditelnyh-rabot": P_zhurnal_planovo_predupreditelnyh_rabot,
  "daily_samples": P_daily_samples,
  "complaint_register": P_complaint_register,
  "glass_control": P_glass_control,
  "transport_temperature": P_transport_temperature,
  "hygiene": P_hygiene,
  "metal_impurity": P_metal_impurity,
  "equipment_calibration": P_equipment_calibration,
  "zhurnal-vlazhnosti-i-temperatury-v-pomeshchenii": P_zhurnal_vlazhnosti_i_temperatury_v_pomeshchenii,
  "dlya-detskogo-sada": P_dlya_detskogo_sada,
  "zhurnaly-dlya-shkolnoy-stolovoy": P_zhurnaly_dlya_shkolnoy_stolovoy,
  "zhurnal-predsterilizacionnoy-obrabotki": P_zhurnal_predsterilizacionnoy_obrabotki,
  "zhurnal-osmotra-pomeshcheniy-pered-zakrytiem": P_zhurnal_osmotra_pomeshcheniy_pered_zakrytiem,
  "zhurnal-utilizacii-pishchevyh-othodov": P_zhurnal_utilizacii_pishchevyh_othodov,
  "zhurnal-nesootvetstvuyushchey-produkcii": P_zhurnal_nesootvetstvuyushchey_produkcii,
  "zhurnal-obrabotki-yaic": P_zhurnal_obrabotki_yaic,
  "zhurnal-proizvodstvennogo-kontrolya": P_zhurnal_proizvodstvennogo_kontrolya,
  "zhurnal-ochistki-ventilyacii": P_zhurnal_ochistki_ventilyacii,
  "prikazy": P_prikazy,
  "o-sozdanii-rabochey-gruppy-haccp": P_o_sozdanii_rabochey_gruppy_haccp,
  "akt-zabrakovki-tovara": P_akt_zabrakovki_tovara,
  "programma-proizvodstvennogo-kontrolya": P_programma_proizvodstvennogo_kontrolya,
  "akt-spisaniya-produktov-pitaniya": P_akt_spisaniya_produktov_pitaniya,
  "akt-ochistki-vozduhovodov": P_akt_ochistki_vozduhovodov,
  "dokumenty-haccp-dlya-obshchepita": P_dokumenty_haccp_dlya_obshchepita,
  "dlya-kafe": P_dlya_kafe,
  "training_plan": P_training_plan,
  "grafik-uborki-tualeta": P_grafik_uborki_tualeta,
  "ration_control": P_ration_control,
  "generalnaya-uborka-restorana": P_generalnaya_uborka_restorana,
  "usloviya-i-sroki-hraneniya-produktov-obshchepit": P_usloviya_i_sroki_hraneniya_produktov_obshchepit,
  "sanpin-2-3-2-4-4282-26": P_sanpin_2_3_2_4_4282_26,
  "dlya-magazina": P_dlya_magazina,
  "sanitary_day_control": P_sanitary_day_control,
  "markirovka-produktov-i-zagotovok-na-kuhne": P_markirovka_produktov_i_zagotovok_na_kuhne,
  "tri-vida-uborki": P_tri_vida_uborki,
};
