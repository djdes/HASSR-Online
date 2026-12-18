/**
 * «Периодичность контроля» — редактируемый текст в бумажной шапке документа.
 *
 * Эталон (lk.haccp-online.ru) печатает под строкой «орг / СИСТЕМА ХАССП /
 * СТР. 1 ИЗ 1» отдельную строку «Периодичность контроля | <текст>».
 * Раньше у нас этот текст был захардкожен и только для гигиенического
 * журнала (`HYGIENE_REGISTER_PERIODICITY`). Теперь он:
 *
 *   • имеет дефолт на каждый из 13 обязательных журналов (см. ниже);
 *   • редактируется при создании документа и в «Настройках журнала»;
 *   • хранится в `JournalDocument.config.controlPeriodicity` (string).
 *
 * Обратная совместимость: у старых документов ключа в config нет —
 * `readControlPeriodicity()` возвращает дефолт шаблона, поэтому шапка
 * выглядит так же, как раньше, без миграции данных.
 *
 * Storage-контракт (единственное место правды):
 *   config.controlPeriodicity?: string   // "" ⇒ строку не показываем
 */

import { HYGIENE_REGISTER_PERIODICITY } from "@/lib/hygiene-document";
import { CLIMATE_DOCUMENT_TEMPLATE_CODE } from "@/lib/climate-document";
import {
  COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE,
  getColdEquipmentReadingCount,
  type ColdEquipmentReadingModeId,
} from "@/lib/cold-equipment-document";

/** Ключ внутри `JournalDocument.config`. */
export const CONTROL_PERIODICITY_CONFIG_KEY = "controlPeriodicity";

/** Санитарный лимит — текст живёт в ячейке шапки, а не в поле «Примечание». */
export const CONTROL_PERIODICITY_MAX_LENGTH = 600;

/**
 * Дефолты по КАЖДОМУ журналу каталога.
 * Ключ — `JournalTemplate.code`.
 *
 * Раньше осмысленный текст был только у 13 обязательных журналов, а
 * остальным доставался `FALLBACK_CONTROL_PERIODICITY` — «Ежесменно,
 * перед началом работы». Он печатался в шапке годового плана обучения,
 * графиков поверки и ТО, журнала жалоб, актов забраковки, протоколов
 * аудита и учёта СИЗ, где смысла не имеет вовсе. Теперь периодичность
 * соответствует тому, как журнал реально ведут; тест
 * `control-periodicity.test.ts` следит, чтобы у каждого кода каталога
 * был свой текст.
 */
export const DEFAULT_CONTROL_PERIODICITY: Record<string, string> = {
  hygiene: HYGIENE_REGISTER_PERIODICITY.join(" "),
  health_check:
    "Перед каждой сменой — сотрудники производства; после болезни — дополнительно.",
  climate_control:
    "Ежедневно, в начале и в конце смены — по каждому помещению.",
  cold_equipment_control:
    "Ежедневно, не реже двух раз в смену — по каждой единице оборудования.",
  cleaning:
    "Текущая уборка — ежесменно; генеральная — не реже раза в месяц по графику.",
  general_cleaning:
    "Генеральная уборка — не реже одного раза в месяц по утверждённому графику.",
  cleaning_ventilation_checklist:
    "Очистка вентиляции — по графику, не реже раза в год; проверка состояния — ежемесячно.",
  uv_lamp_runtime:
    "При каждом включении установки — с учётом наработки ламп.",
  finished_product:
    "Перед раздачей каждой партии готовой продукции — бракеражной комиссией.",
  perishable_rejection:
    "При поступлении и перед реализацией каждой партии скоропортящейся продукции.",
  incoming_control:
    "При каждой приёмке партии продовольственного сырья и пищевых продуктов.",
  fryer_oil:
    "Ежедневно — перед началом и по окончании использования фритюрного жира.",
  med_books:
    "При приёме на работу, далее — по срокам медосмотров (приказ Минздрава № 29н).",

  /* ── Обучение и персонал ─────────────────────────────────────────── */
  training_plan:
    "План — на календарный год; обучение — по графику, не реже раза в год.",
  staff_training:
    "При приёме на работу (вводный инструктаж), далее — по графику, не реже раза в год.",
  ppe_issuance:
    "При каждой выдаче СИЗ и при замене по истечении срока носки.",

  /* ── Санитария и уборка ──────────────────────────────────────────── */
  sanitary_day_control:
    "Санитарный день — не реже одного раза в месяц, по утверждённому графику.",
  disinfectant_usage:
    "При каждом приготовлении и расходе рабочего раствора дезсредства.",
  pest_control:
    "Обработка — по графику, не реже раза в месяц; проверка точек — при каждом визите специалиста.",
  glass_items_list:
    "При изменении состава стеклянных и хрупких изделий, но не реже раза в год.",
  glass_control:
    "Ежесменно — осмотр стеклянных и хрупких изделий; внепланово — при каждом случае боя.",

  /* ── Оборудование ────────────────────────────────────────────────── */
  equipment_maintenance:
    "По графику ТО — не реже раза в год для каждой единицы оборудования.",
  equipment_calibration:
    "По графику поверки — в сроки для каждого прибора, не реже раза в год.",
  equipment_cleaning:
    "После каждой смены; разборная мойка — по графику санитарной обработки.",
  breakdown_history:
    "По событию — при каждой неисправности и при каждом ремонте оборудования.",
  metal_impurity:
    "Каждая партия сырья на магнитном контроле; проверка магнитов — ежесменно.",

  /* ── Продукция и процессы ────────────────────────────────────────── */
  incoming_raw_materials_control:
    "При каждой приёмке партии продовольственного сырья.",
  intensive_cooling:
    "При каждом цикле интенсивного охлаждения готового блюда.",
  product_writeoff:
    "По событию — при каждом факте забраковки и списания продукции.",
  traceability_test:
    "Не реже раза в год и после каждого изменения технологического процесса.",

  /* ── Инциденты и обратная связь ──────────────────────────────────── */
  accident_journal:
    "По событию — при каждой аварийной ситуации (отключение, протечка, поломка, ЧП).",
  complaint_register:
    "По мере поступления жалоб и претензий потребителей.",
  tableware_breakage:
    "При каждом случае боя посуды или инвентаря — сразу после сбора осколков.",

  /* ── Питание в детских и медицинских организациях ────────────────── */
  daily_samples:
    "Ежедневно — от каждого приёма пищи; хранение в холодильнике не менее 48 ч.",
  vitaminization:
    "В дни витаминизации — перед раздачей третьего (сладкого) блюда.",
  ration_control:
    "Раз в 10 дней или ежемесячно — сравнение фактического набора продуктов с нормой.",

  /* ── Перевозка и бассейн ─────────────────────────────────────────── */
  transport_temperature:
    "Каждый рейс — температура продукции при загрузке и выгрузке.",
  pool_water_control:
    "Ежедневно — перед открытием бассейна и далее по графику производственного контроля.",

  /* ── Инвентарь, салоны, выпуск продукции ─────────────────────────── */
  inventory_condition:
    "По графику ХАССП (ежесменно или еженедельно) и при каждом обнаружении повреждения.",
  presterilization: "После каждой предстерилизационной очистки партии инструментов.",
  instrument_sterilization:
    "Каждый цикл стерилизации — запись на каждую закладку инструментов.",
  medical_waste_b:
    "По событию — при каждом сборе, обеззараживании и передаче отходов на вывоз.",
  batch_release:
    "При каждой партии готовой продукции — перед отгрузкой.",
  ccp_monitoring:
    "По плану ХАССП — с периодичностью мониторинга каждой критической контрольной точки.",

  /* ── Внутренний аудит ────────────────────────────────────────────── */
  audit_plan:
    "План — на календарный год; внутренние аудиты — по графику, не реже раза в год.",
  audit_protocol:
    "Оформляется по итогам каждого внутреннего аудита.",
  audit_report:
    "По итогам каждого внутреннего аудита; рассмотрение руководством — не реже раза в год.",
};

/**
 * Прежние (длинные) тексты периодичности по умолчанию. Диалог создания
 * документа сохраняет дефолт в `config.controlPeriodicity`, поэтому у
 * документов, созданных до сокращения, в config лежит старый длинный
 * текст. Если владелец его не менял (текст совпадает с прежним дефолтом
 * этого журнала), печатаем и показываем новый короткий. Свой текст
 * владельца не трогаем.
 */
export const LEGACY_DEFAULT_CONTROL_PERIODICITY: Record<string, string[]> = {
  hygiene: [
    "Ежесменно перед началом смены – всех для сотрудников производства; для других сотрудников компании – при визите на производственный участок (однократно перед проходом на участок)",
  ],
  health_check: [
    "Ежесменно перед началом смены — для всех сотрудников производства; при выходе после болезни — дополнительно.",
  ],
  climate_control: [
    "Ежедневно, не менее двух раз в смену (в начале и в конце рабочего дня) — по каждому помещению.",
  ],
  cold_equipment_control: [
    "Ежедневно, не менее двух раз в смену — по каждой единице холодильного оборудования.",
  ],
  cleaning: [
    "Текущая уборка — ежедневно (ежесменно); генеральная уборка — не реже одного раза в месяц по графику.",
  ],
  cleaning_ventilation_checklist: [
    "Очистка систем вентиляции и кондиционирования — по графику, но не реже одного раза в год; проверка состояния — ежемесячно.",
  ],
  uv_lamp_runtime: [
    "При каждом включении бактерицидной установки — с фиксацией времени наработки ламп.",
  ],
  finished_product: [
    "Перед каждой раздачей (реализацией) партии готовой продукции — бракеражной комиссией.",
  ],
  perishable_rejection: [
    "Ежедневно — при поступлении и перед реализацией каждой партии скоропортящейся продукции.",
  ],
  med_books: [
    "При приёме на работу и далее по срокам периодических медицинских осмотров, установленным приказом Минздрава № 29н.",
  ],
  training_plan: [
    "План составляется на календарный год; обучение — по утверждённому графику, не реже одного раза в год.",
  ],
  staff_training: [
    "При приёме на работу (вводный инструктаж) и далее по графику обучения, не реже одного раза в год.",
  ],
  ppe_issuance: [
    "При каждой выдаче средств индивидуальной защиты, а также при замене по истечении срока носки.",
  ],
  disinfectant_usage: [
    "При каждом приготовлении и расходовании рабочего раствора дезинфицирующего средства.",
  ],
  pest_control: [
    "По графику обработки — не реже одного раза в месяц; проверка контрольных точек — при каждом посещении специалиста.",
  ],
  glass_items_list: [
    "Опись пересматривается при каждом изменении состава стеклянных и хрупких изделий, но не реже одного раза в год.",
  ],
  glass_control: [
    "Ежедневно (ежесменно) — осмотр стеклянных и хрупких изделий; внепланово — при каждом случае боя.",
  ],
  equipment_maintenance: [
    "По графику технического обслуживания — не реже одного раза в год для каждой единицы оборудования.",
  ],
  equipment_calibration: [
    "По графику поверки средств измерений — в сроки, установленные для каждого прибора, но не реже одного раза в год.",
  ],
  equipment_cleaning: [
    "После каждой смены (по окончании работы оборудования), а разборная мойка — по графику санитарной обработки.",
  ],
  metal_impurity: [
    "При каждой партии сырья, проходящей магнитный (металлодетекторный) контроль; проверка магнитов — ежесменно.",
  ],
  traceability_test: [
    "Проверка прослеживаемости — не реже одного раза в год, а также после каждого изменения в технологическом процессе.",
  ],
  tableware_breakage: [
    "По событию — при каждом случае боя посуды или инвентаря, сразу после сбора осколков.",
  ],
  daily_samples: [
    "Ежедневно — от каждого приёма пищи; пробы хранятся в холодильнике не менее 48 часов.",
  ],
  vitaminization: [
    "Ежедневно в дни витаминизации — непосредственно перед раздачей третьего (сладкого) блюда.",
  ],
  transport_temperature: [
    "При каждом рейсе — замер температуры продукции при загрузке и при выгрузке.",
  ],
  pool_water_control: [
    "Ежедневно — перед открытием бассейна и далее по графику производственного контроля в течение дня.",
  ],
  inventory_condition: [
    "По графику программы ХАССП — как правило, ежесменно или еженедельно, а также при каждом обнаружении повреждения.",
  ],
  presterilization: ["После каждой предстерилизационной очистки партии инструментов."],
  instrument_sterilization: [
    "При каждом цикле стерилизации — запись на каждую закладку инструментов в стерилизатор.",
  ],
  medical_waste_b: [
    "По событию — при каждом сборе, обеззараживании и передаче отходов вывозящей организации.",
  ],
  audit_plan: [
    "План составляется на календарный год; внутренние аудиты — по утверждённому графику, не реже одного раза в год.",
  ],
  audit_report: [
    "Оформляется по итогам каждого внутреннего аудита и рассматривается руководством не реже одного раза в год.",
  ],
};

/**
 * Сколько замеров в смену — от него зависит текст периодичности.
 *
 * ПОЧЕМУ: шапка холодильников печатала «не реже двух раз в смену», даже
 * когда у каждого холодильника один замер в день, а климат — «в начале и в
 * конце смены» при одном времени контроля (2026-12-13). Теперь текст по
 * умолчанию следует настройке документа. `twice` — прежний текст.
 */
export type ReadingsPeriodicityVariant = "once" | "twice" | "thrice" | "many";

export const READINGS_CONTROL_PERIODICITY: Record<
  string,
  Partial<Record<ReadingsPeriodicityVariant, string>>
> = {
  cold_equipment_control: {
    once: "Ежедневно, один раз в смену — по каждой единице оборудования.",
    twice: DEFAULT_CONTROL_PERIODICITY.cold_equipment_control,
    thrice: "Ежедневно, три раза в смену — по каждой единице оборудования.",
  },
  climate_control: {
    once: "Ежедневно, один раз в смену — по каждому помещению.",
    twice: DEFAULT_CONTROL_PERIODICITY.climate_control,
    thrice: "Ежедневно, три раза в смену — по каждому помещению.",
    many: "Ежедневно, несколько раз в смену — по каждому помещению.",
  },
};

function asConfigRecord(config: unknown): Record<string, unknown> | null {
  return config && typeof config === "object" && !Array.isArray(config)
    ? (config as Record<string, unknown>)
    : null;
}

/**
 * Число замеров в смену по конфигу документа; `null` — журнал без такой
 * настройки или конфиг не разобрать.
 *
 * - холодильники — наименьшее число замеров среди строк: шапка должна быть
 *   верна для каждого холодильника;
 * - климат — число сроков контроля (своих нет — один, «10:00»).
 */
export function readingsPerShift(
  templateCode: string | null | undefined,
  config: unknown
): number | null {
  const record = asConfigRecord(config);
  if (!record) return null;
  if (templateCode === COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE) {
    if (!Array.isArray(record.equipment)) return null;
    const counts = record.equipment
      .map(asConfigRecord)
      .filter((item): item is Record<string, unknown> => item !== null)
      .map((item) =>
        getColdEquipmentReadingCount({
          readingMode: item.readingMode as ColdEquipmentReadingModeId | undefined,
        })
      );
    return counts.length > 0 ? Math.min(...counts) : null;
  }
  if (templateCode === CLIMATE_DOCUMENT_TEMPLATE_CODE) {
    const times = Array.isArray(record.controlTimes)
      ? record.controlTimes.filter((time) => typeof time === "string" && time.trim() !== "")
      : [];
    return Math.max(times.length, 1);
  }
  return null;
}

function readingsVariant(count: number): ReadingsPeriodicityVariant {
  if (count <= 1) return "once";
  if (count === 2) return "twice";
  if (count === 3) return "thrice";
  return "many";
}

/** Текст периодичности для числа замеров; `null` — у журнала такого текста нет. */
function readingsPeriodicity(templateCode: string, count: number): string | null {
  const texts = READINGS_CONTROL_PERIODICITY[templateCode];
  if (!texts) return null;
  return texts[readingsVariant(count)] ?? texts.thrice ?? null;
}

function normalizeSpaces(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Если шаблона нет в таблице (кастомный журнал организации) — нейтральный
 * текст. «Ежесменно, перед началом работы» здесь не подходит: это
 * утверждение о порядке контроля, а не заглушка.
 */
export const FALLBACK_CONTROL_PERIODICITY = "По мере необходимости.";

/**
 * Дефолтный текст периодичности для шаблона журнала. С конфигом документа
 * холодильники и климат получают текст под число замеров в смену.
 */
export function getDefaultControlPeriodicity(
  templateCode?: string | null,
  config?: unknown
): string {
  if (!templateCode) return FALLBACK_CONTROL_PERIODICITY;
  const count = config === undefined ? null : readingsPerShift(templateCode, config);
  const byReadings = count === null ? null : readingsPeriodicity(templateCode, count);
  return byReadings ?? DEFAULT_CONTROL_PERIODICITY[templateCode] ?? FALLBACK_CONTROL_PERIODICITY;
}

/**
 * Текст — один из стандартных этого журнала (нынешний, прежний длинный или
 * вариант под число замеров), а не свой текст владельца.
 */
export function isDefaultControlPeriodicity(
  text: string,
  templateCode?: string | null
): boolean {
  if (!templateCode) return false;
  const stored = normalizeSpaces(text);
  if (!stored) return false;
  const defaults = [
    DEFAULT_CONTROL_PERIODICITY[templateCode],
    ...(LEGACY_DEFAULT_CONTROL_PERIODICITY[templateCode] ?? []),
    ...Object.values(READINGS_CONTROL_PERIODICITY[templateCode] ?? {}),
  ].filter((value): value is string => typeof value === "string");
  return defaults.some((value) => normalizeSpaces(value) === stored);
}

/**
 * Конфиг документа с периодичностью под его число замеров. Меняется только
 * стандартный текст (в `nextConfig`, а если там ключа нет, — в
 * `previousConfig`); свой текст владельца, пустая строка (строку убрали из
 * шапки) и отсутствие ключа (дефолт считается при чтении) не трогаем.
 */
export function alignControlPeriodicityWithConfig<T>(
  templateCode: string | null | undefined,
  nextConfig: T,
  previousConfig?: unknown
): T {
  if (!templateCode || !READINGS_CONTROL_PERIODICITY[templateCode]) return nextConfig;
  const next = asConfigRecord(nextConfig);
  if (!next) return nextConfig;
  const raw =
    next[CONTROL_PERIODICITY_CONFIG_KEY] ??
    asConfigRecord(previousConfig)?.[CONTROL_PERIODICITY_CONFIG_KEY];
  if (typeof raw !== "string" || !isDefaultControlPeriodicity(raw, templateCode)) {
    return nextConfig;
  }
  const target = getDefaultControlPeriodicity(templateCode, next);
  if (next[CONTROL_PERIODICITY_CONFIG_KEY] === target) return nextConfig;
  return { ...next, [CONTROL_PERIODICITY_CONFIG_KEY]: target } as T;
}

/** Обрезка/нормализация пользовательского ввода перед сохранением. */
export function sanitizeControlPeriodicity(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, CONTROL_PERIODICITY_MAX_LENGTH);
}

/**
 * Чтение периодичности из сохранённого config документа.
 *
 * Back-compat: ключа нет (старые документы) → дефолт шаблона.
 * Ключ есть, но пустая строка → пустая строка (владелец сознательно убрал
 * строку из шапки), поэтому «нет ключа» и «пустая строка» различаются.
 */
export function readControlPeriodicity(
  config: unknown,
  templateCode?: string | null
): string {
  if (config && typeof config === "object" && !Array.isArray(config)) {
    const raw = (config as Record<string, unknown>)[CONTROL_PERIODICITY_CONFIG_KEY];
    if (typeof raw === "string") {
      // Стандартный текст (прежний длинный или вариант под другое число
      // замеров) — показываем нынешний под настройку документа.
      if (templateCode && isDefaultControlPeriodicity(raw, templateCode)) {
        return getDefaultControlPeriodicity(templateCode, config);
      }
      return raw.trim().slice(0, CONTROL_PERIODICITY_MAX_LENGTH);
    }
  }
  return getDefaultControlPeriodicity(templateCode, config);
}
