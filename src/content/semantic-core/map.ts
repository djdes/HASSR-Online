import core from "./core.json";
import type { SemanticCoreEntry, SemanticGroup } from "./types";

/**
 * Карта страниц семантического ядра (лист «Карта» таблицы «Санпин_1.xlsx»).
 * `core.json` — выгрузка таблицы как есть: страницы, адреса и запросы.
 * Здесь — то, что из таблицы берётся с правкой регистра: H1 страниц.
 */
export const SEMANTIC_CORE: ReadonlyArray<SemanticCoreEntry> = core as SemanticCoreEntry[];

/** H1 по колонке «Для H1» (регистр аббревиатур поправлен). Только русская версия сайта. */
export const SEMANTIC_H1: Readonly<Record<string, string>> = {
  home: "Электронные журналы ХАССП и СанПиН",
  "zhurnaly-dlya-obschepita": "Журналы HACCP для общепита (СанПиН)",
  finished_product: "Бракеражный журнал",
  cold_equipment_control: "Журнал температурного режима в холодильнике",
  incoming_control: "Журнал приёмки и входного контроля продукции",
  fryer_oil: "Журнал учёта замены фритюрных жиров",
  cleaning: "Журнал текущих уборок",
  general_cleaning: "Журнал учёта проведения генеральных уборок",
  equipment_maintenance: "Журнал технического обслуживания и ремонта оборудования",
  tableware_breakage: "Журнал учёта боя посуды в общепите",
  pest_control: "Журнал учёта дезинфекции, дезинсекции и дератизации",
  climate_control: "Журнал учёта температуры и влажности в складских помещениях",
  med_books: "Журнал учёта медицинских книжек",
  vitaminization: "Журнал витаминизации блюд",
  traceability_test: "Журнал прослеживаемости продукции на производстве",
  uv_lamp_runtime: "Журнал работы бактерицидной лампы",
  equipment_cleaning: "Журнал мойки и дезинфекции оборудования",
  instrument_sterilization: "Журнал контроля работы стерилизаторов",
  disinfectant_usage: "Журнал учёта расходования дезинфицирующих средств",
  "zhurnal-planovo-predupreditelnyh-rabot": "Журнал планово-предупредительных работ",
  daily_samples: "Журнал суточных проб готовой продукции",
  complaint_register: "Журнал учёта рекламаций",
  glass_control: "Журнал контроля изделий из стекла и хрупкого пластика",
  transport_temperature: "Журнал контроля температурного режима при транспортировке",
  hygiene: "Гигиенический журнал (журнал здоровья)",
  metal_impurity: "Журнал учёта металлопримесей",
  equipment_calibration: "Журнал поверки весоизмерительного оборудования",
  "zhurnal-vlazhnosti-i-temperatury-v-pomeshchenii": "Журнал учёта влажности и температуры в помещении",
  "dlya-detskogo-sada": "Журналы в детском саду по СанПиН",
  "zhurnaly-dlya-shkolnoy-stolovoy": "Журналы для школьной столовой по СанПиН",
  "zhurnal-predsterilizacionnoy-obrabotki": "Журнал учёта качества предстерилизационной обработки",
  "zhurnal-osmotra-pomeshcheniy-pered-zakrytiem": "Журнал осмотра помещений перед закрытием",
  "zhurnal-utilizacii-pishchevyh-othodov": "Журнал учёта утилизации пищевых отходов",
  "zhurnal-nesootvetstvuyushchey-produkcii": "Журнал регистрации несоответствующей продукции",
  "zhurnal-obrabotki-yaic": "Журнал обработки яиц на пищеблоке",
  "zhurnal-proizvodstvennogo-kontrolya": "Журнал производственного контроля",
  "zhurnal-ochistki-ventilyacii": "Журнал очистки вентиляции",
  prikazy: "Приказы в общепите",
  "o-sozdanii-rabochey-gruppy-haccp": "Приказ о создании рабочей группы ХАССП и назначении ответственных",
  "akt-zabrakovki-tovara": "Акт забраковки товара",
  "programma-proizvodstvennogo-kontrolya": "Электронная программа производственного контроля",
  "akt-spisaniya-produktov-pitaniya": "Акт списания продуктов питания",
  "akt-ochistki-vozduhovodov": "Акт очистки воздуховодов систем вентиляции",
  "dokumenty-haccp-dlya-obshchepita": "Документы ХАССП для предприятий общественного питания",
  "dlya-kafe": "ХАССП для кафе",
  training_plan: "График обучения сотрудников на пищевом производстве",
  "grafik-uborki-tualeta": "График уборки туалета по СанПиН",
  ration_control: "Ведомость контроля за рационом питания",
  "generalnaya-uborka-restorana": "Чек-лист генеральной уборки ресторана",
  "sroki-hraneniya-produktov-po-sanpin": "Сроки хранения продуктов по СанПиН",
  "usloviya-i-sroki-hraneniya-produktov-obshchepit": "Товарное соседство в холодильнике по СанПиН в общепите",
  "sanpin-2-3-2-4-4282-26": "Санитарные нормы для общепита",
  "dlya-magazina": "СанПиН для продуктовых магазинов",
  "shtrafy-dlya-obshchepita": "Штрафы для общепита",
  "shtrafy-dlya-sotrudnikov-obshchepita": "Штрафы для сотрудников общепита",
  sanitary_day_control: "Что такое санитарный день в общепите",
  "markirovka-produktov-i-zagotovok-na-kuhne": "Маркировка в общепите по СанПиН",
  "tri-vida-uborki": "Отличие генеральной уборки от текущей в общепите",
  "grafik-generalnyh-uborok-v-obshchepite": "График проведения генеральных уборок в общепите",
};

export function semanticEntry(id: string): SemanticCoreEntry | null {
  return SEMANTIC_CORE.find((entry) => entry.id === id) ?? null;
}

export function semanticEntryByPath(pathname: string): SemanticCoreEntry | null {
  return SEMANTIC_CORE.find((entry) => entry.path === pathname) ?? null;
}

export function semanticH1(id: string): string | null {
  return Object.hasOwn(SEMANTIC_H1, id) ? SEMANTIC_H1[id] : null;
}

/**
 * Группы подвала «как в таблице»: жёлтые строки «Журналы», «Документы по
 * СанПиН» (приказы, акты, прочие документы), «Чек-листы», «Блог».
 */
/**
 * Разделы карты ядра. В подвале — одной строкой ссылок на хабы разделов
 * (аудит SEO 2026-12-10: сотня сквозных ссылок на все страницы ядра на
 * каждом адресе размывала вес и повторяла одни и те же анкоры), а страницы
 * раздела перечислены на самом хабе и связаны перелинковкой в текстах.
 */
export const SEMANTIC_FOOTER_GROUPS: ReadonlyArray<{ id: string; title: string; groups: ReadonlyArray<SemanticGroup>; hub: string }> = [
  { id: "journals", title: "Журналы", groups: ["journals"], hub: "/journals-info/zhurnaly-dlya-obschepita" },
  { id: "documents", title: "Документы по СанПиН", groups: ["orders", "acts", "docs"], hub: "/dokumenty-haccp-dlya-obshchepita" },
  { id: "checklists", title: "Чек-листы", groups: ["checklists"], hub: "/chek-listy/generalnaya-uborka-restorana" },
  { id: "blog", title: "Блог", groups: ["blog"], hub: "/blog" },
];
