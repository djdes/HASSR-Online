import { getRegisterJournal } from "@/lib/register-journals";
import { CCP_MONITORING_FIELDS, CCP_MONITORING_TEMPLATE_CODE } from "@/lib/ccp-monitoring-journal";
import { ACTIVE_JOURNAL_CATALOG } from "@/lib/journal-catalog";
import { getDefaultConfigForJournal } from "@/lib/journal-default-configs";
import {
  buildExampleHygieneEntryMap,
  type HygieneEntryData,
} from "@/lib/hygiene-document";
import {
  normalizeClimateDocumentConfig,
  type ClimateEntryData,
} from "@/lib/climate-document";
import {
  normalizeColdEquipmentDocumentConfig,
  type ColdEquipmentEntryData,
} from "@/lib/cold-equipment-document";
import type { JournalDocumentPdfInput } from "@/lib/document-pdf";
import { blankExtrasEquipmentRows, type BlankExtras } from "@/lib/blank-download-extras";

/**
 * Заполненные образцы журналов для публичного лендинга.
 *
 * Витрина, а не выгрузка: организация, сотрудники и показания
 * вымышленные, в БД ничего не читается. Тем же кодом рендерится и
 * настоящий журнал клиента — расхождения между «образцом» и тем, что
 * человек получит после регистрации, быть не может.
 *
 * Данные проходят через штатные нормализаторы каждого журнала: если
 * схема поменяется, образец сломается на сборке, а не тихо на проде.
 */

/** Организация-витрина. Совпадает с мокапом бланка в шапке лендинга. */
export const SAMPLE_ORGANIZATION = {
  name: "ООО «Ромашка»",
  journalShortName: null,
  legalProfileJson: null,
  inn: "7701234567",
  address: "г. Москва, ул. Пищевая, д. 12",
  phone: "+7 495 000-00-00",
};

export const SAMPLE_USERS = [
  {
    id: "sample-user-1",
    name: "Иванова Мария Петровна",
    role: "manager",
    email: "sample1@example.com",
    positionTitle: "Заведующая производством",
  },
  {
    id: "sample-user-2",
    name: "Петров Сергей Иванович",
    role: "head_chef",
    email: "sample2@example.com",
    positionTitle: "Шеф-повар",
  },
  {
    id: "sample-user-3",
    name: "Сидорова Анна Викторовна",
    role: "cook",
    email: "sample3@example.com",
    positionTitle: "Повар холодного цеха",
  },
  {
    id: "sample-user-4",
    name: "Кузнецов Дмитрий Олегович",
    role: "cook",
    email: "sample4@example.com",
    positionTitle: "Повар горячего цеха",
  },
  {
    id: "sample-user-5",
    name: "Морозова Елена Андреевна",
    role: "cleaner",
    email: "sample5@example.com",
    positionTitle: "Уборщица",
  },
];

export const SAMPLE_AREAS = [
  {
    id: "sample-area-1",
    name: "Горячий цех",
    detergent: "Ника-Супер 1,0 %, Део-Хлор 0,05 %",
    currentScope: [
      "Производственные столы, плиты и пароконвектомат",
      "Раковины, полы и сливные трапы",
    ],
    generalScope: [
      "Стены на всю высоту, вытяжные зонты и жироуловители",
      "Пространство за тепловым оборудованием, двери и светильники",
    ],
  },
  {
    id: "sample-area-2",
    name: "Холодный цех",
    detergent: "Прогресс 0,5 %, Аламинол 1,0 %",
    currentScope: [
      "Разделочные столы, слайсер и холодильные столы",
      "Бактерицидный облучатель и пол",
    ],
    generalScope: [
      "Стены, потолок и вентиляционные решётки",
      "Холодильные камеры снаружи, уплотнители и стеллажи",
    ],
  },
  {
    id: "sample-area-3",
    name: "Моечная",
    detergent: "Ника-Экстра М 1,0 %, Хлорамин Б 0,5 %",
    currentScope: [
      "Моечные ванны и посудомоечная машина",
      "Столы приёмки посуды, жироуловитель и пол",
    ],
    generalScope: [
      "Стены, кафель и решётки вентиляции",
      "Пространство под моечными ваннами и инвентарь",
    ],
  },
  {
    id: "sample-area-4",
    name: "Склад сухих продуктов",
    detergent: "Прогресс 0,5 %, Ника-Экстра М 0,5 %",
    currentScope: [
      "Полы, проходы между стеллажами и подтоварники",
      "Входная дверь и ручки",
    ],
    generalScope: [
      "Стеллажи и полки полностью, стены",
      "Плафоны освещения и вентиляционные каналы",
    ],
  },
];

export const SAMPLE_EQUIPMENT = [
  {
    id: "sample-eq-1",
    name: "Холодильник №1 (мясо)",
    type: "fridge",
    tempMin: 0,
    tempMax: 4,
  },
  {
    id: "sample-eq-2",
    name: "Холодильник №2 (молочка)",
    type: "fridge",
    tempMin: 2,
    tempMax: 6,
  },
  {
    id: "sample-eq-3",
    name: "Морозильный ларь",
    type: "freezer",
    tempMin: -20,
    tempMax: -18,
  },
];

export const SAMPLE_PRODUCTS = [
  { id: "sample-product-1", name: "Салат «Цезарь»" },
  { id: "sample-product-2", name: "Суп-пюре грибной" },
  { id: "sample-product-3", name: "Котлета по-киевски" },
];

/**
 * Период образца — фиксированный, а не «последние две недели»:
 * иначе один и тот же файл менялся бы каждый день, и его нельзя было
 * бы закешировать на CDN.
 */
export const SAMPLE_DATE_FROM = new Date("2026-04-01T00:00:00.000Z");
export const SAMPLE_DATE_TO = new Date("2026-04-14T00:00:00.000Z");

/**
 * Журналы, для которых отдаём образец, — весь активный каталог.
 *
 * Список не дублируем: коды и названия берём из journal-catalog, иначе
 * при добавлении журнала образец пришлось бы вписывать вторым местом,
 * и он бы про него забыли.
 */
export const SAMPLE_JOURNAL_CODES = ACTIVE_JOURNAL_CATALOG.map(
  (item) => item.code
);

export type SampleJournalCode = string;

const SAMPLE_CODE_SET = new Set<string>(SAMPLE_JOURNAL_CODES);

export function isSampleJournalCode(code: string): code is SampleJournalCode {
  return SAMPLE_CODE_SET.has(code);
}

/** Ключи дат образца: 14 дней подряд, ISO YYYY-MM-DD. */
function sampleDateKeys(): string[] {
  const out: string[] = [];
  const cursor = new Date(SAMPLE_DATE_FROM);
  while (cursor <= SAMPLE_DATE_TO) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

/**
 * Шаблон журнала. Значения полей — те же, что сеет prisma/seed.ts:
 * рендерер читает из шаблона только `code`, `name` и `fields`, но
 * тип требует полную строку.
 */
function sampleTemplate(code: string, name: string) {
  return {
    id: `sample-template-${code}`,
    code,
    name,
    description: null,
    // Реестрам без своего экрана колонки бланка дают поля шаблона —
    // без них образец печатался бы одной колонкой «№».
    // Мониторинг ККТ — журнал записей: колонки бланка — поля его формы.
    fields: (getRegisterJournal(code)?.fields ??
      (code === CCP_MONITORING_TEMPLATE_CODE ? CCP_MONITORING_FIELDS : [])) as unknown as never,
    isActive: true,
    sortOrder: 0,
    isMandatorySanpin: true,
    isMandatoryHaccp: false,
    fillMode: "per-employee",
    defaultAssigneeId: null,
    bonusAmountKopecks: 0,
    taskScope: "personal",
    allowNoEvents: true,
    noEventsReasons: [] as unknown as never,
    allowFreeTextReason: false,
  };
}

function sampleDocument(
  code: string,
  name: string,
  config: Record<string, unknown>
) {
  return {
    id: `sample-doc-${code}`,
    templateId: `sample-template-${code}`,
    organizationId: "sample-org",
    title: name,
    config: config as unknown as never,
    dateFrom: SAMPLE_DATE_FROM,
    dateTo: SAMPLE_DATE_TO,
    responsibleUserId: SAMPLE_USERS[0].id,
    responsibleTitle: SAMPLE_USERS[0].positionTitle,
    verifierUserId: null,
    verificationStatus: null,
    verificationDecidedById: null,
    verificationDecidedAt: null,
    verificationRejectReason: null,
    status: "active",
    autoFill: false,
    createdById: SAMPLE_USERS[0].id,
    createdAt: SAMPLE_DATE_FROM,
    updatedAt: SAMPLE_DATE_TO,
    template: sampleTemplate(code, name),
    organization: SAMPLE_ORGANIZATION,
  };
}

let entrySeq = 0;
function sampleEntry(
  employeeId: string,
  dateKey: string,
  data: Record<string, unknown>
) {
  entrySeq += 1;
  return {
    id: `sample-entry-${entrySeq}`,
    documentId: "sample-doc",
    employeeId,
    date: new Date(`${dateKey}T00:00:00.000Z`),
    data: data as unknown as never,
    verificationStatus: null,
    verificationRejectReason: null,
    verificationDecidedById: null,
    verificationDecidedAt: null,
    createdAt: new Date(`${dateKey}T09:00:00.000Z`),
    updatedAt: new Date(`${dateKey}T09:00:00.000Z`),
  };
}

/** Названия журналов — из каталога, чтобы не разъезжались с сайтом. */
const SAMPLE_TITLES: Record<string, string> = Object.fromEntries(
  ACTIVE_JOURNAL_CATALOG.map((item) => [item.code, item.name])
);

/**
 * Показания приборов образца. Значения в пределах нормы, кроме одной
 * намеренной отметки — по ней видно, что сервис подсвечивает выход за
 * границы, а не рисует ровный «идеальный» журнал.
 */
function buildHygieneEntries() {
  const dateKeys = sampleDateKeys();
  const employeeIds = SAMPLE_USERS.map((u) => u.id);
  const map = buildExampleHygieneEntryMap(employeeIds, dateKeys) as Record<
    string,
    HygieneEntryData
  >;
  return Object.entries(map).map(([key, data]) => {
    const [employeeId, dateKey] = key.split(":");
    return sampleEntry(employeeId, dateKey, data as Record<string, unknown>);
  });
}

function buildHealthEntries() {
  const out: ReturnType<typeof sampleEntry>[] = [];
  for (const dateKey of sampleDateKeys()) {
    for (const user of SAMPLE_USERS) {
      out.push(
        sampleEntry(user.id, dateKey, {
          signed: true,
          measures: null,
        })
      );
    }
  }
  return out;
}

function buildClimateEntries(config: Record<string, unknown>) {
  const normalized = normalizeClimateDocumentConfig(config);
  const out: ReturnType<typeof sampleEntry>[] = [];
  const dateKeys = sampleDateKeys();

  dateKeys.forEach((dateKey, dayIndex) => {
    const measurements: ClimateEntryData["measurements"] = {};
    normalized.rooms.forEach((room, roomIndex) => {
      const perTime: Record<string, { temperature: number; humidity: number }> =
        {};
      normalized.controlTimes.forEach((time, timeIndex) => {
        // Цех прогревается к вечеру, поэтому вторая проверка теплее —
        // ровные одинаковые числа в журнале выглядят как приписка.
        const drift = (dayIndex % 3) * 0.4 + timeIndex * 0.6 + roomIndex * 0.3;
        perTime[time] = {
          temperature: Number((18.4 + drift).toFixed(1)),
          humidity: Math.round(52 + ((dayIndex + timeIndex) % 5) * 2),
        };
      });
      measurements[room.id] = perTime;
    });

    out.push(
      sampleEntry(SAMPLE_USERS[0].id, dateKey, {
        responsibleTitle: SAMPLE_USERS[0].positionTitle,
        measurements,
      })
    );
  });

  return out;
}

function buildColdEquipmentEntries(config: Record<string, unknown>) {
  const normalized = normalizeColdEquipmentDocumentConfig(config);
  const out: ReturnType<typeof sampleEntry>[] = [];

  sampleDateKeys().forEach((dateKey, dayIndex) => {
    const temperatures: ColdEquipmentEntryData["temperatures"] = {};
    normalized.equipment.forEach((item, index) => {
      const source = SAMPLE_EQUIPMENT.find((e) => e.name === item.name);
      const min = source?.tempMin ?? 0;
      const max = source?.tempMax ?? 4;
      const mid = (min + max) / 2;
      temperatures[item.id] = Number(
        (mid + (((dayIndex + index) % 3) - 1) * 0.5).toFixed(1)
      );
    });
    out.push(
      sampleEntry(SAMPLE_USERS[1].id, dateKey, {
        responsibleTitle: SAMPLE_USERS[1].positionTitle,
        temperatures,
      })
    );
  });

  return out;
}

/**
 * Собирает вход для рендерера PDF по коду журнала.
 *
 * Конфигурация берётся штатным `getDefaultConfigForJournal` — той же
 * функцией, что отрабатывает при создании настоящего документа в
 * кабинете. Поэтому образец показывает реальную структуру бланка, а
 * не нарисованную отдельно копию.
 */
/**
 * Строки образца для табличных реестров (register-journals.ts): у них
 * записи живут в `config.rows`, а штатный генератор конфигурации строк
 * не создаёт — без этого образец был бы пустой таблицей.
 */
const SAMPLE_REGISTER_ROWS: Record<string, Array<Record<string, string>>> = {
  daily_samples: [
    { date: "2026-04-01", meal: "Завтрак", dish: "Каша овсяная молочная", mass: "150", takenAt: "08:10", storageTemp: "4", disposedAt: "03.04 в 08:15", responsible: "Иванова М. П." },
    { date: "2026-04-01", meal: "Обед", dish: "Суп гороховый", mass: "100", takenAt: "12:05", storageTemp: "4", disposedAt: "03.04 в 12:10", responsible: "Иванова М. П." },
  ],
  vitaminization: [
    { date: "2026-04-01", dish: "Компот из сухофруктов", preparation: "Аскорбиновая кислота", portions: "120", amount: "6", addedAt: "11:40", servedAt: "12:15", responsible: "Иванова М. П." },
    { date: "2026-04-02", dish: "Кисель ягодный", preparation: "Аскорбиновая кислота", portions: "118", amount: "5.9", addedAt: "11:45", servedAt: "12:20", responsible: "Иванова М. П." },
  ],
  ration_control: [
    { period: "01.04–10.04", productGroup: "Молоко и кисломолочные продукты", normPerPerson: "350", factPerPerson: "340", deviation: "-2.9", note: "" },
    { period: "01.04–10.04", productGroup: "Овощи свежие", normPerPerson: "280", factPerPerson: "290", deviation: "3.6", note: "" },
  ],
  transport_temperature: [
    { date: "2026-04-01", vehicle: "Газель А123БВ", route: "Школа № 5", product: "Обеды в термоконтейнерах", loadTemp: "75", unloadTemp: "68", time: "11:30", responsible: "Петров С. А." },
    { date: "2026-04-02", vehicle: "Газель А123БВ", route: "Детсад «Солнышко»", product: "Молочная продукция", loadTemp: "3", unloadTemp: "5", time: "07:50", responsible: "Петров С. А." },
  ],
  tableware_breakage: [
    { date: "2026-04-03", item: "Тарелка глубокая", quantity: "1", zone: "Зал", cause: "Упала с подноса", fragments: "Да", responsible: "Сидорова А. В." },
    { date: "2026-04-09", item: "Стакан", quantity: "2", zone: "Бар", cause: "Трещина при мойке", fragments: "Да", responsible: "Сидорова А. В." },
  ],
  pool_water_control: [
    { date: "2026-04-01", time: "07:00", pool: "Большой бассейн", waterTemp: "27", freeChlorine: "0.4", boundChlorine: "0.1", ph: "7.4", transparency: "Видна разметка дна", visitors: "", responsible: "Кузнецов Д. И." },
    { date: "2026-04-01", time: "13:00", pool: "Большой бассейн", waterTemp: "27.5", freeChlorine: "0.5", boundChlorine: "0.1", ph: "7.3", transparency: "Видна разметка дна", visitors: "34", responsible: "Кузнецов Д. И." },
  ],
  inventory_condition: [
    { date: "2026-04-01", zone: "Холодный цех", item: "Доска разделочная «СО»", material: "Пластик", condition: "Исправен", action: "", responsible: "Иванова М. П." },
    { date: "2026-04-01", zone: "Мясной цех", item: "Доска разделочная «СМ»", material: "Пластик", condition: "Изъят из работы", action: "Трещина по краю — заменена новой", responsible: "Иванова М. П." },
    { date: "2026-04-01", zone: "Горячий цех", item: "Лопатка", material: "Металл", condition: "Исправен", action: "", responsible: "Иванова М. П." },
  ],
  presterilization: [
    { date: "2026-04-01", time: "12:15", instruments: "Кусачки — 3 шт.", method: "Ультразвуковая очистка", control: "Визуальный контроль, 3 шт.", result: "Пройден", action: "", responsible: "Смирнова О. Н." },
    { date: "2026-04-01", time: "14:30", instruments: "Ножницы — 2 шт.", method: "Ручная очистка", control: "Визуальный контроль, 2 шт.", result: "Не пройден", action: "Направлены на повторную очистку", responsible: "Смирнова О. Н." },
  ],
  instrument_sterilization: [
    { date: "2026-04-01", instruments: "Кусачки — 3 шт., пушер — 2 шт.", method: "Воздушный (сухожар)", mode: "180 °C, 60 мин", indicator: "Да", sterilizer: "Сухожар ГП-20", responsible: "Смирнова О. Н." },
    { date: "2026-04-01", instruments: "Ножницы — 2 шт., расчёски — 4 шт.", method: "Химический", mode: "Раствор 3 %, 60 мин", indicator: "Да", sterilizer: "Контейнер для дезинфекции", responsible: "Смирнова О. Н." },
  ],
  medical_waste_b: [
    { date: "2026-04-01", wasteType: "Ватные диски, салфетки, перчатки", amount: "0.8", disinfection: "Дезраствор, 60 мин", packaging: "Жёлтый пакет", handedTo: "ООО «ЭкоВывоз», акт № 14", responsible: "Смирнова О. Н." },
    { date: "2026-04-01", wasteType: "Иглы, лезвия", amount: "0.2", disinfection: "Дезраствор, 60 мин", packaging: "Жёлтый контейнер для острого", handedTo: "ООО «ЭкоВывоз», акт № 14", responsible: "Смирнова О. Н." },
  ],
  batch_release: [
    { date: "2026-04-01", product: "Хлеб пшеничный формовой", batch: "260401-01", quantity: "320 шт.", checks: "Вкус и запах в норме, этикетка верна, упаковка целая", decision: "Допущено", responsible: "Петров С. А." },
    { date: "2026-04-01", product: "Батон нарезной", batch: "260401-02", quantity: "180 шт.", checks: "Неверная дата на этикетке", decision: "Не допущено", responsible: "Петров С. А." },
  ],
};

/**
 * Образец «Мониторинга ККТ»: две точки плана ХАССП через день, одно
 * отклонение с корректирующим действием — видно, как журнал ведут.
 */
function buildCcpMonitoringEntries() {
  const points = [
    { ccpName: "ККТ-1 Тепловая обработка котлет", controlParameter: "Температура в толще изделия", criticalLimit: "не ниже +75 °C", values: ["82 °C", "79 °C", "71 °C", "80 °C", "84 °C"] },
    { ccpName: "ККТ-2 Хранение скоропортящихся продуктов", controlParameter: "Температура в холодильной камере", criticalLimit: "+2…+6 °C", values: ["+4 °C", "+3 °C", "+5 °C", "+4 °C", "+3 °C"] },
  ];
  const dateKeys = sampleDateKeys().filter((_, index) => index % 3 === 0).slice(0, 5);
  const out: ReturnType<typeof sampleEntry>[] = [];
  dateKeys.forEach((dateKey, dayIndex) => {
    for (const point of points) {
      const actualValue = point.values[dayIndex];
      const withinLimit = actualValue !== "71 °C";
      out.push(
        sampleEntry(SAMPLE_USERS[1]?.id ?? SAMPLE_USERS[0].id, dateKey, {
          ccpName: point.ccpName,
          controlParameter: point.controlParameter,
          criticalLimit: point.criticalLimit,
          actualValue,
          withinLimit,
          correctiveAction: withinLimit ? "" : "Партия возвращена на дожарку, повторный замер 81 °C",
        }),
      );
    }
  });
  return out;
}

export function buildJournalSampleInput(
  code: SampleJournalCode
): JournalDocumentPdfInput {
  // Витрина: образцы-фикстуры (стоковые холодильники, приходы дезсредств)
  // здесь нужны, поэтому организация помечена как демо.
  const config = getDefaultConfigForJournal(code, {
    areas: SAMPLE_AREAS,
    equipment: SAMPLE_EQUIPMENT,
    users: SAMPLE_USERS.map((u) => ({ id: u.id, name: u.name, role: u.role })),
    products: SAMPLE_PRODUCTS,
    isDemo: true,
  });

  const title = SAMPLE_TITLES[code] ?? code;
  const registerRows = SAMPLE_REGISTER_ROWS[code];
  if (registerRows) {
    config.rows = registerRows.map((values, index) => ({
      id: `sample-row-${code}-${index + 1}`,
      values,
    }));
  }
  if (code === "cleaning") {
    const dateKeys = sampleDateKeys();
    const matrix: Record<string, Record<string, string>> = {};
    for (const area of SAMPLE_AREAS) {
      const row: Record<string, string> = {};
      for (const dateKey of dateKeys) {
        const dow = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
        const isFriday = dow === 5;
        const isWeekend = dow === 0 || dow === 6;
        if (isFriday) {
          row[dateKey] = "G";
        } else if (isWeekend && area.id === "sample-area-4") {
          row[dateKey] = "/";
        } else {
          row[dateKey] = "T";
        }
      }
      matrix[area.id] = row;
    }
    const cleaningSigRow: Record<string, string> = {};
    const controlSigRow: Record<string, string> = {};
    dateKeys.forEach((dateKey, idx) => {
      cleaningSigRow[dateKey] =
        idx % 2 === 0 ? `uid:${SAMPLE_USERS[4].id}` : `uid:${SAMPLE_USERS[2].id}`;
      controlSigRow[dateKey] = `uid:${SAMPLE_USERS[0].id}`;
    });
    matrix.__cleaning_signature__ = cleaningSigRow;
    matrix.__control_signature__ = controlSigRow;
    config.cleaningMode = "rooms";
    config.selectedRoomIds = SAMPLE_AREAS.map((a) => a.id);
    config.selectedCleanerUserIds = [SAMPLE_USERS[4].id, SAMPLE_USERS[2].id];
    config.controlUserId = SAMPLE_USERS[0].id;
    config.matrix = matrix;
    config.marks = matrix;
  }
  const document = sampleDocument(code, title, config);

  let entries: ReturnType<typeof sampleEntry>[] = [];
  if (code === "hygiene") {
    entries = buildHygieneEntries();
  } else if (code === "health_check") {
    entries = buildHealthEntries();
  } else if (code === "climate_control") {
    entries = buildClimateEntries(config);
  } else if (code === "cold_equipment_control") {
    entries = buildColdEquipmentEntries(config);
  } else if (code === CCP_MONITORING_TEMPLATE_CODE) {
    entries = buildCcpMonitoringEntries();
  }
  // Остальные журналы ведут строки в самом `config`, а не в entries:
  // их бланк заполнен ровно настолько, насколько его заполняет
  // штатный генератор конфигурации при создании документа.

  return {
    document: {
      ...document,
      entries,
    } as unknown as JournalDocumentPdfInput["document"],
    users: SAMPLE_USERS,
    equipment: SAMPLE_EQUIPMENT.map((e) => ({ id: e.id, name: e.name })),
    rooms: SAMPLE_AREAS,
  };
}

/**
 * Незаполненный шаблон журнала для предпросмотра на сайте и скачивания:
 * сохраняет структуру, колонки и помещения, но очищает тестовые отметки
 * и реквизиты «ООО Ромашка». Если передано `company`, подставляет его в
 * шапку организации.
 */
export function buildJournalBlankInput(
  code: SampleJournalCode,
  options: { company?: string | null; extras?: BlankExtras | null } = {},
): JournalDocumentPdfInput {
  const companyName = (options.company ?? "").replace(/\s+/g, " ").trim();
  const base = buildJournalSampleInput(code);
  const blankData = blankExtrasData(code, options.extras ?? null);
  const rawConfig =
    code === "cleaning" && !blankData.customRooms
      ? base.document.config && typeof base.document.config === "object"
        ? { ...(base.document.config as Record<string, unknown>) }
        : {}
      : getDefaultConfigForJournal(code, {
          areas: blankData.areas,
          equipment: blankData.equipment,
          users: [],
          products: [],
          organizationName: companyName || "Организация",
          isDemo: false,
        });
  if (code === "cleaning" && blankData.customRooms) {
    rawConfig.cleaningMode = "rooms";
    rawConfig.selectedRoomIds = blankData.areas.map((area) => area.id);
  }

  if (code === "cleaning") {
    rawConfig.matrix = {};
    rawConfig.marks = {};
    rawConfig.selectedCleanerUserIds = [];
    rawConfig.controlUserId = null;
    rawConfig.cleaningResponsibles = [];
    rawConfig.controlResponsibles = [];
  } else if (Array.isArray(rawConfig.rows)) {
    rawConfig.rows = [];
  }

  return {
    ...base,
    users: blankData.users,
    equipment: blankData.equipment.map((item) => ({ id: item.id, name: item.name })),
    rooms: blankData.areas,
    document: {
      ...base.document,
      config: rawConfig as unknown as never,
      entries: [],
      responsibleUserId: blankData.responsible?.id ?? null,
      responsibleTitle: blankData.responsibleTitle,
      organization: {
        name: companyName || "Организация",
        journalShortName: companyName || null,
        legalProfileJson: null,
        inn: null,
        address: null,
        phone: null,
      },
    } as unknown as JournalDocumentPdfInput["document"],
  };
}

/**
 * «Дополнительно» из окна скачивания → справочники бланка (спека
 * blank-download-extras-2026-11): сотрудники — строки гигиенического и
 * журнала здоровья, помещения — уборка и климат, оборудование —
 * холодильники и техника, ответственный — в шапке. Ничего не вводили —
 * те же справочники, что у пустого шаблона раньше.
 */
function blankExtrasData(code: string, extras: BlankExtras | null) {
  const employees = (extras?.employees ?? []).map((person, index) => ({
    id: `blank-user-${index + 1}`,
    name: person.name,
    role: "cook",
    email: "",
    positionTitle: person.position ?? "",
  }));
  const responsible = extras?.responsible
    ? {
        id: "blank-user-responsible",
        name: extras.responsible.name,
        role: "manager",
        email: "",
        positionTitle: extras.responsible.position ?? "",
      }
    : null;
  const customRooms = Boolean(extras?.rooms?.length);
  const areas = customRooms
    ? (extras?.rooms ?? []).map((name, index) => ({
        id: `blank-area-${index + 1}`,
        name,
        detergent: "",
        currentScope: [] as string[],
        generalScope: [] as string[],
      }))
    : SAMPLE_AREAS;
  const customEquipment = blankExtrasEquipmentRows(extras, code);
  const equipment = customEquipment.length
    ? customEquipment.map((item, index) => ({ id: `blank-eq-${index + 1}`, ...item }))
    : SAMPLE_EQUIPMENT;
  const responsibleTitle = responsible
    ? [responsible.positionTitle, responsible.name].filter(Boolean).join(" ")
    : null;
  return { users: employees, responsible, responsibleTitle, areas, equipment, customRooms };
}
