import { z } from "zod";

import type { DemoScenario } from "@/lib/demo-organization";
import type {
  DemoArea,
  DemoComplaint,
  DemoDuty,
  DemoPerson,
  DemoRegisterContent,
  DemoRole,
  DemoRoom,
} from "@/lib/demo-organization-roster";
import type { OrgSphere } from "@/lib/org-profile";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/platform-profile";

/**
 * Демо-бренды (владелец, 2026-12-14): восемь готовых организаций «под ключ»
 * для показов — «Ваша столовая», «Ваш ресторан» … «Ваш салон красоты».
 * Админ создаёт любую из них в /root/organizations/new/demo: логотип и
 * фирменные цвета, два объекта со своими помещениями, цехами и
 * оборудованием, команда с должностями своей сферы и журналы, заполненные
 * за два прошедших месяца и текущий — прошлые документы закрыты, текущие в
 * работе, всё печатается в PDF с логотипом.
 *
 * Модуль чистый (данные без Prisma) — его проверяет тест. Создание —
 * `demo-brands.server.ts`, логотипы — public/demo-brands/<slug>/.
 */

export type DemoBrandSlug =
  | "stolovaya"
  | "restoran"
  | "kafe-bar"
  | "fabrika-kuhnya"
  | "spa"
  | "park-otel"
  | "medcentr"
  | "salon-krasoty";

export type DemoBrandPosition = {
  name: string;
  category: "management" | "staff";
  /** Пусто у руководства — тогда доступны все журналы бренда. */
  journalCodes: string[];
};

export type DemoBrand = {
  slug: DemoBrandSlug;
  /** Название организации: «Ваша столовая». */
  name: string;
  sphere: OrgSphere;
  /** Одна строка на карточке в админке. */
  tagline: string;
  colors: { primary: string; accent: string; light: string };
  /** Журналы, которые включены и заполнены. */
  codes: string[];
  positions: DemoBrandPosition[];
  people: DemoPerson[];
  buildings: Array<{ name: string; address: string; rooms: DemoRoom[]; areas: DemoArea[] }>;
  /** Блюда для интенсивного охлаждения (общепит). */
  dishes: string[];
  fryerProducts?: [string[], string[]];
  extinguishers: Array<[string, string, string]>;
  complaints?: DemoComplaint[];
  registers?: DemoRegisterContent;
};

const EVERY_DAY = 127;
const WEEKDAYS = 0b0011111;
const MON_SAT = 0b0111111;
const SATURDAY = 1 << 5;
const SUNDAY = 1 << 6;
const FRIDAY = 1 << 4;

function person(
  name: string,
  position: string,
  role: DemoRole,
  phone: string,
  weeklyDaysOff: number[],
  duty?: DemoDuty,
): DemoPerson {
  return duty ? { name, position, role, phone, weeklyDaysOff, duty } : { name, position, role, phone, weeklyDaysOff };
}

function room(
  name: string,
  kind: DemoRoom["kind"],
  currentScope: string[],
  generalScope: string[],
  options: { detergent?: string; currentDays?: number; generalDays?: number } = {},
): DemoRoom {
  return {
    name,
    kind,
    detergent: options.detergent ?? "Ника-2, 0,5 %",
    currentScope,
    generalScope,
    currentDays: options.currentDays ?? EVERY_DAY,
    generalDays: options.generalDays ?? SATURDAY,
  };
}

const CHLOR = "Абактерил-хлор, 0,1 %";
const fridge = (name: string, tempMin = 2, tempMax = 6) => ({ name, type: "refrigerator" as const, tempMin, tempMax });
const freezer = (name: string) => ({ name, type: "freezer" as const, tempMin: -24, tempMax: -18 });

/** Общепит: кухня с цехами — общая основа столовой, ресторана, кафе-бара, отеля. */
function kitchenRooms(prefix = ""): DemoRoom[] {
  return [
    room(`${prefix}Горячий цех`, "kitchen", ["Столы и рабочие поверхности", "Плиты и вытяжка", "Пол"], ["Стены и плитка", "Полки и стеллажи", "Вытяжной зонт изнутри"]),
    room(`${prefix}Холодный цех`, "kitchen", ["Столы и разделочные доски", "Ручки холодильников", "Пол"], ["Стены и плитка", "Холодильники изнутри", "Полки"]),
    room(`${prefix}Моечная кухонной посуды`, "wash", ["Мойки и краны", "Стеллажи для сушки", "Пол и сливы"], ["Стены и плитка", "Посудомоечная машина изнутри"], { detergent: CHLOR }),
    room(`${prefix}Склад сухих продуктов`, "storage", ["Пол", "Полки нижнего яруса"], ["Все стеллажи", "Стены", "Проверка сроков годности"], { currentDays: WEEKDAYS, generalDays: FRIDAY }),
  ];
}

const GUEST_WC = room("Санузел для посетителей", "other", ["Унитазы и раковины", "Пол", "Дозаторы и урны"], ["Стены и плитка", "Вентиляционные решётки"], { detergent: CHLOR });
const STAFF_WC = room("Санузел для персонала", "other", ["Унитаз и раковина", "Пол", "Дозаторы"], ["Стены и плитка"], { detergent: CHLOR });

// Журналы общепита, которые есть почти у всех пищевых брендов.
const FOOD_BASE = [
  "hygiene",
  "cold_equipment_control",
  "climate_control",
  "cleaning",
  "general_cleaning",
  "disinfectant_usage",
  "uv_lamp_runtime",
  "incoming_control",
  "finished_product",
  "perishable_rejection",
  "pest_control",
  "med_books",
  "staff_training",
];
const KITCHEN_STAFF_CODES = ["hygiene", "cold_equipment_control", "cleaning", "finished_product", "fryer_oil", "intensive_cooling"];
const CLEANER_CODES = ["hygiene", "cleaning", "general_cleaning", "disinfectant_usage"];

export const DEMO_BRANDS: DemoBrand[] = [
  // ─────────────────────────────── 1. Столовая ───────────────────────────────
  {
    slug: "stolovaya",
    name: "Ваша столовая",
    sphere: "canteen",
    tagline: "Комплексные обеды на 400 порций: две точки, суточные пробы, бракераж",
    colors: { primary: "#2B2D42", accent: "#E4572E", light: "#FFF4E0" },
    codes: [...FOOD_BASE, "fryer_oil", "intensive_cooling", "daily_samples", "complaint_register", "equipment_maintenance"],
    positions: [
      { name: "Заведующая производством", category: "management", journalCodes: [] },
      { name: "Шеф-повар", category: "management", journalCodes: [] },
      { name: "Технолог", category: "management", journalCodes: [] },
      { name: "Повар", category: "staff", journalCodes: [...KITCHEN_STAFF_CODES, "daily_samples"] },
      { name: "Кухонный работник", category: "staff", journalCodes: ["hygiene", "cleaning", "incoming_control"] },
      { name: "Кассир", category: "staff", journalCodes: ["hygiene"] },
      { name: "Кладовщик", category: "staff", journalCodes: ["hygiene", "incoming_control", "climate_control", "perishable_rejection"] },
      { name: "Мойщик посуды", category: "staff", journalCodes: ["hygiene", "cleaning", "disinfectant_usage"] },
      { name: "Уборщица", category: "staff", journalCodes: CLEANER_CODES },
    ],
    people: [
      person("Гордеева Людмила Анатольевна", "Заведующая производством", "manager", "+7 916 512-34-07", [5, 6]),
      person("Воронин Сергей Петрович", "Шеф-повар", "head_chef", "+7 903 418-22-90", [6], "chef"),
      person("Котова Марина Юрьевна", "Технолог", "head_chef", "+7 925 377-81-14", [5, 6], "technologist"),
      person("Ершова Галина Ивановна", "Повар", "cook", "+7 915 640-12-58", [6], "cook"),
      person("Мамедов Рустам Эльдарович", "Повар", "cook", "+7 977 203-45-61", [0]),
      person("Тихонова Вера Николаевна", "Повар", "cook", "+7 926 118-74-30", [2]),
      person("Сафонова Ольга Дмитриевна", "Кухонный работник", "cook", "+7 985 334-09-27", [6]),
      person("Лапина Нина Сергеевна", "Кассир", "waiter", "+7 916 755-63-12", [5, 6]),
      person("Рябов Николай Васильевич", "Кладовщик", "cook", "+7 903 962-17-45", [5, 6], "storekeeper"),
      person("Исаева Зарина Магомедовна", "Мойщик посуды", "cook", "+7 925 871-30-66", [0], "dishwasher"),
      person("Кудрявцева Анна Петровна", "Уборщица", "cook", "+7 915 207-48-19", [6], "cleaner"),
    ],
    buildings: [
      {
        name: "Столовая на Заводской",
        address: "г. Подольск, ул. Заводская, 14",
        rooms: [
          ...kitchenRooms(),
          room("Овощной цех", "kitchen", ["Столы и мойки для овощей", "Овощечистка", "Пол"], ["Стены и плитка", "Стеллажи"]),
          room("Обеденный зал на 120 мест", "guest", ["Столы и стулья", "Линия раздачи", "Пол"], ["Окна и подоконники", "Светильники", "Батареи"]),
          room("Моечная столовой посуды", "wash", ["Ванны для посуды", "Конвейер возврата подносов", "Пол"], ["Стены и плитка"], { detergent: CHLOR }),
          GUEST_WC,
        ],
        areas: [
          { name: "Горячий цех", equipment: [fridge("Холодильный шкаф Polair №1 (мясо, птица)", 0, 4), freezer("Морозильный ларь №1")] },
          { name: "Холодный цех", equipment: [fridge("Холодильный шкаф Polair №2 (салаты)"), fridge("Холодильник для суточных проб", 2, 6)] },
          { name: "Овощной цех", equipment: [fridge("Холодильная камера овощей", 2, 8)] },
          { name: "Склад", equipment: [fridge("Холодильная камера молочной продукции"), freezer("Морозильная камера склада")] },
        ],
      },
      {
        name: "Раздаточная в бизнес-центре",
        address: "г. Подольск, ул. Комсомольская, 3, БЦ «Меридиан»",
        rooms: [
          room("Раздаточная", "kitchen", ["Линия раздачи и мармиты", "Столы", "Пол"], ["Стены и плитка", "Мармиты изнутри"]),
          room("Обеденный зал на 60 мест", "guest", ["Столы и стулья", "Пол", "Дверные ручки"], ["Окна", "Светильники"]),
          room("Моечная", "wash", ["Посудомоечная машина", "Мойки", "Пол"], ["Стены и плитка"], { detergent: CHLOR }),
          STAFF_WC,
        ],
        areas: [
          { name: "Раздаточная", equipment: [fridge("Холодильная витрина раздачи"), fridge("Холодильный шкаф для напитков", 2, 8)] },
        ],
      },
    ],
    dishes: ["Суп гороховый", "Котлеты рубленые", "Плов из курицы", "Гуляш из говядины", "Рагу овощное", "Тефтели в соусе"],
    fryerProducts: [["Чебуреки", "Пирожки с картофелем", "Беляши"], ["Картофель фри", "Наггетсы куриные", "Картофель фри"]],
    extinguishers: [
      ["ОП-4 №1", "Порошковый ОП-4(з)", "Горячий цех, у выхода"],
      ["ОП-4 №2", "Порошковый ОП-4(з)", "Обеденный зал, у кассы"],
      ["ОУ-3 №3", "Углекислотный ОУ-3", "Электрощитовая"],
      ["ОП-4 №4", "Порошковый ОП-4(з)", "Раздаточная в БЦ «Меридиан»"],
    ],
    complaints: [
      { applicantName: "Сотрудник БЦ «Меридиан»", form: "в книге отзывов и предложений", details: "офис 412", content: "Второе блюдо на раздаче было чуть тёплым около 14:00.", decision: "Проверена температура мармита — +58 °C при норме не ниже +65 °C. Термостат перенастроен, ввели замер на раздаче каждый час." },
      { applicantName: "Петров А.", form: "устно, администратору", details: "+7 916 ***-**-08", content: "Просьба добавить в меню постные блюда.", decision: "В меню на следующую неделю добавлены два постных первых и гарнир без масла." },
    ],
    registers: {
      meals: [
        { meal: "Завтрак", dishes: ["Каша пшённая молочная", "Омлет натуральный", "Сырники со сметаной", "Каша рисовая молочная"] },
        { meal: "Обед", dishes: ["Суп гороховый", "Щи из свежей капусты", "Котлеты рубленые с пюре", "Плов из курицы", "Гуляш с гречкой"] },
        { meal: "Ужин", dishes: ["Рыба тушёная с овощами", "Запеканка творожная", "Тефтели с рисом"] },
      ],
      responsibles: { daily_samples: "Шеф-повар" },
    },
  },

  // ─────────────────────────────── 2. Ресторан ───────────────────────────────
  {
    slug: "restoran",
    name: "Ваш ресторан",
    sphere: "restaurant",
    tagline: "Ресторан авторской кухни и летняя веранда: бракераж, фритюр, жалобы",
    colors: { primary: "#6D1A36", accent: "#BD9520", light: "#F7EBDD" },
    codes: [...FOOD_BASE, "fryer_oil", "intensive_cooling", "product_writeoff", "complaint_register", "equipment_maintenance", "breakdown_history", "accident_journal"],
    positions: [
      { name: "Управляющий", category: "management", journalCodes: [] },
      { name: "Шеф-повар", category: "management", journalCodes: [] },
      { name: "Су-шеф", category: "management", journalCodes: [] },
      { name: "Технолог", category: "management", journalCodes: [] },
      { name: "Повар горячего цеха", category: "staff", journalCodes: KITCHEN_STAFF_CODES },
      { name: "Повар холодного цеха", category: "staff", journalCodes: KITCHEN_STAFF_CODES },
      { name: "Повар-кондитер", category: "staff", journalCodes: ["hygiene", "cold_equipment_control", "finished_product"] },
      { name: "Сомелье", category: "staff", journalCodes: ["hygiene", "incoming_control"] },
      { name: "Официант", category: "staff", journalCodes: ["hygiene"] },
      { name: "Хостес", category: "staff", journalCodes: ["hygiene"] },
      { name: "Посудомойщик", category: "staff", journalCodes: ["hygiene", "cleaning", "disinfectant_usage"] },
      { name: "Уборщик", category: "staff", journalCodes: CLEANER_CODES },
    ],
    people: [
      person("Белозёрова Ксения Андреевна", "Управляющий", "manager", "+7 916 230-58-41", [0]),
      person("Арсеньев Глеб Викторович", "Шеф-повар", "head_chef", "+7 903 655-19-02", [0], "chef"),
      person("Левченко Павел Сергеевич", "Су-шеф", "head_chef", "+7 926 487-33-15", [1]),
      person("Корнилова Дарья Олеговна", "Технолог", "head_chef", "+7 915 309-27-64", [5, 6], "technologist"),
      person("Самойлов Илья Романович", "Повар горячего цеха", "cook", "+7 977 512-80-39", [2], "cook"),
      person("Жукова Алина Максимовна", "Повар холодного цеха", "cook", "+7 985 146-62-73", [3]),
      person("Миронова Евгения Игоревна", "Повар-кондитер", "cook", "+7 916 873-04-58", [1, 2]),
      person("Дюбуа Анри Мишель", "Сомелье", "waiter", "+7 925 640-71-26", [0]),
      person("Савельева Полина Артёмовна", "Официант", "waiter", "+7 903 281-95-30", [1]),
      person("Голубев Тимур Ренатович", "Официант", "waiter", "+7 926 054-38-87", [3]),
      person("Орлова Вероника Денисовна", "Хостес", "waiter", "+7 915 726-49-03", [0, 1]),
      person("Ахмедов Фарид Рашидович", "Посудомойщик", "cook", "+7 977 398-16-52", [2], "dishwasher"),
      person("Никитина Тамара Васильевна", "Уборщик", "cook", "+7 916 615-27-90", [6], "cleaner"),
    ],
    buildings: [
      {
        name: "Ресторан на Пречистенке",
        address: "Москва, Пречистенская наб., 7",
        rooms: [
          ...kitchenRooms(),
          room("Кондитерский цех", "kitchen", ["Столы и миксеры", "Пол"], ["Стены и плитка", "Шкафы"]),
          room("Основной зал", "guest", ["Столы и стулья", "Пол", "Сервировочные станции"], ["Окна и шторы", "Люстры", "Мебель мыльным раствором"]),
          room("Винная комната", "bar", ["Стойка и полки", "Пол"], ["Стеллажи и климатический шкаф"], { currentDays: WEEKDAYS, generalDays: SATURDAY }),
          GUEST_WC,
        ],
        areas: [
          { name: "Горячий цех", equipment: [fridge("Холодильный стол Hicold (мясо, рыба)", 0, 4), freezer("Шокфризер Irinox")] },
          { name: "Холодный цех", equipment: [fridge("Холодильник Liebherr №1 (молочная)"), fridge("Холодильник Liebherr №2 (зелень, овощи)", 2, 8)] },
          { name: "Кондитерский цех", equipment: [fridge("Кондитерская витрина", 2, 6), freezer("Морозильник для полуфабрикатов")] },
          { name: "Винная комната", equipment: [fridge("Винный шкаф Dunavox", 10, 14)] },
        ],
      },
      {
        name: "Летняя веранда «Сад»",
        address: "Москва, Пречистенская наб., 7, стр. 2",
        rooms: [
          room("Кухня веранды", "kitchen", ["Гриль и рабочие столы", "Пол"], ["Стены и плитка", "Вытяжка"]),
          room("Бар веранды", "bar", ["Барная стойка", "Льдогенератор снаружи", "Пол"], ["Холодильники бара изнутри"]),
          room("Зал веранды", "guest", ["Столы и стулья", "Пол настила"], ["Перила и маркизы"]),
        ],
        areas: [
          { name: "Кухня веранды", equipment: [fridge("Холодильный стол гриль-станции", 0, 4)] },
          { name: "Бар веранды", equipment: [fridge("Барный холодильник", 2, 8)] },
        ],
      },
    ],
    dishes: ["Утиная ножка конфи", "Ризотто с белыми грибами", "Говяжьи щёки томлёные", "Крем-суп из тыквы", "Бефстроганов", "Соус демиглас"],
    extinguishers: [
      ["ОП-4 №1", "Порошковый ОП-4(з)", "Горячий цех, у выхода"],
      ["ОП-4 №2", "Порошковый ОП-4(з)", "Основной зал, у гардероба"],
      ["ОУ-3 №3", "Углекислотный ОУ-3", "Электрощитовая"],
      ["ОП-5 №4", "Порошковый ОП-5(з)", "Летняя веранда, у бара"],
    ],
    registers: {},
  },

  // ─────────────────────────────── 3. Кафе-бар ───────────────────────────────
  {
    slug: "kafe-bar",
    name: "Ваш кафе-бар",
    sphere: "bar",
    tagline: "Кофейня днём, коктейльный бар вечером: стекло, фритюр, бар",
    colors: { primary: "#4E342E", accent: "#F28C28", light: "#FFF3E6" },
    codes: [...FOOD_BASE, "fryer_oil", "glass_items_list", "glass_control", "complaint_register"],
    positions: [
      { name: "Управляющий", category: "management", journalCodes: [] },
      { name: "Шеф-повар", category: "management", journalCodes: [] },
      { name: "Повар", category: "staff", journalCodes: [...KITCHEN_STAFF_CODES, "glass_control"] },
      { name: "Бариста", category: "staff", journalCodes: ["hygiene", "cold_equipment_control", "glass_control", "perishable_rejection"] },
      { name: "Бармен", category: "staff", journalCodes: ["hygiene", "cold_equipment_control", "glass_control", "incoming_control"] },
      { name: "Официант", category: "staff", journalCodes: ["hygiene"] },
      { name: "Уборщик", category: "staff", journalCodes: CLEANER_CODES },
    ],
    people: [
      person("Шубина Алёна Викторовна", "Управляющий", "manager", "+7 916 402-77-18", [6]),
      person("Трофимов Денис Алексеевич", "Шеф-повар", "head_chef", "+7 903 188-46-25", [0], "chef"),
      person("Кравец Ярослав Игоревич", "Повар", "cook", "+7 926 593-12-84", [1], "cook"),
      person("Мельникова Софья Андреевна", "Повар", "cook", "+7 977 760-38-41", [3]),
      person("Зайцева Ева Михайловна", "Бариста", "waiter", "+7 915 247-90-63", [0]),
      person("Комаров Лев Дмитриевич", "Бариста", "waiter", "+7 985 381-55-07", [2]),
      person("Пестов Марк Олегович", "Бармен", "waiter", "+7 916 039-64-72", [1], "storekeeper"),
      person("Ланская Виктория Сергеевна", "Официант", "waiter", "+7 903 714-28-36", [4]),
      person("Юсупова Диляра Ринатовна", "Официант", "waiter", "+7 925 862-07-19", [0, 1]),
      person("Карпова Людмила Ивановна", "Уборщик", "cook", "+7 915 466-81-50", [6], "cleaner"),
    ],
    buildings: [
      {
        name: "Кафе-бар на Покровке",
        address: "Москва, ул. Покровка, 21",
        rooms: [
          room("Кухня", "kitchen", ["Рабочие столы", "Плита и фритюрницы", "Пол"], ["Стены и плитка", "Вытяжка"]),
          room("Барная стойка", "bar", ["Стойка и ковшики", "Кофемашина снаружи", "Пол за стойкой"], ["Холодильники бара изнутри", "Полки с бокалами"]),
          room("Зал", "guest", ["Столы и диваны", "Пол", "Дверные ручки"], ["Окна", "Светильники", "Мягкая мебель"]),
          room("Моечная", "wash", ["Посудомоечная машина", "Мойки", "Пол"], ["Стены и плитка"], { detergent: CHLOR }),
          room("Склад", "storage", ["Пол", "Полки"], ["Стеллажи", "Сроки годности"], { currentDays: WEEKDAYS, generalDays: FRIDAY }),
          GUEST_WC,
        ],
        areas: [
          { name: "Кухня", equipment: [fridge("Холодильный стол кухни", 0, 4), freezer("Морозильный ларь (полуфабрикаты)")] },
          { name: "Бар", equipment: [fridge("Холодильник бара (молоко, сливки)", 2, 4), fridge("Пивной холодильник", 2, 8)] },
          { name: "Склад", equipment: [fridge("Холодильный шкаф склада")] },
        ],
      },
      {
        name: "Кофейня в ТЦ «Галерея»",
        address: "Москва, Ленинградский пр-т, 62, ТЦ «Галерея», 1 этаж",
        rooms: [
          room("Кофейная стойка", "bar", ["Стойка и кофемашина", "Питчеры", "Пол"], ["Холодильник с молоком изнутри", "Витрина"]),
          room("Зал кофейни", "guest", ["Столы", "Пол"], ["Стеклянные перегородки"]),
          room("Подсобное помещение", "storage", ["Пол", "Полки"], ["Стеллажи"], { currentDays: WEEKDAYS, generalDays: FRIDAY }),
        ],
        areas: [
          { name: "Кофейная стойка", equipment: [fridge("Холодильник для молока", 2, 4), fridge("Витрина с десертами")] },
        ],
      },
    ],
    dishes: ["Сэндвич с ростбифом", "Чизкейк", "Суп дня"],
    fryerProducts: [["Куриные крылья баффало", "Креветки темпура", "Луковые кольца"], ["Картофель фри", "Сырные палочки", "Батат фри"]],
    extinguishers: [
      ["ОП-4 №1", "Порошковый ОП-4(з)", "Кухня, у выхода"],
      ["ОП-4 №2", "Порошковый ОП-4(з)", "Зал, у барной стойки"],
      ["ОУ-2 №3", "Углекислотный ОУ-2", "Кофейня в ТЦ, за стойкой"],
    ],
    complaints: [
      { applicantName: "Мария К.", form: "в отзыве на картах", details: "профиль «Мария К.»", content: "Капучино был с горьким привкусом, бариста переделал, но ждала 15 минут.", decision: "Кофемашина почищена от налёта (ежедневная чистка перенесена на открытие), бариста проинструктирован. Гостье ответили и предложили напиток в подарок." },
      { applicantName: "Олег В.", form: "устно, управляющему", details: "постоянный гость", content: "В пятницу вечером громкая музыка, сложно разговаривать.", decision: "" },
    ],
    registers: {},
  },

  // ─────────────────────────────── 4. Фабрика-кухня ───────────────────────────────
  {
    slug: "fabrika-kuhnya",
    name: "Ваша фабрика-кухня",
    sphere: "catering",
    tagline: "Производство готовой еды и доставка: прослеживаемость, транспорт, аудиты ХАССП",
    colors: { primary: "#263238", accent: "#FF6F00", light: "#ECEFF1" },
    codes: [
      "hygiene", "cold_equipment_control", "climate_control", "cleaning", "general_cleaning", "disinfectant_usage", "uv_lamp_runtime",
      "incoming_raw_materials_control", "finished_product", "perishable_rejection", "intensive_cooling", "metal_impurity", "traceability_test",
      "transport_temperature", "equipment_maintenance", "equipment_calibration", "breakdown_history", "product_writeoff", "ppe_issuance",
      "audit_plan", "audit_protocol", "audit_report", "training_plan", "pest_control", "med_books", "staff_training",
    ],
    positions: [
      { name: "Директор производства", category: "management", journalCodes: [] },
      { name: "Технолог", category: "management", journalCodes: [] },
      { name: "Начальник смены", category: "management", journalCodes: [] },
      { name: "Повар-оператор линии", category: "staff", journalCodes: ["hygiene", "cold_equipment_control", "intensive_cooling", "metal_impurity", "finished_product"] },
      { name: "Фасовщик", category: "staff", journalCodes: ["hygiene", "metal_impurity", "traceability_test"] },
      { name: "Кладовщик", category: "staff", journalCodes: ["hygiene", "incoming_raw_materials_control", "climate_control", "product_writeoff"] },
      { name: "Водитель-экспедитор", category: "staff", journalCodes: ["hygiene", "transport_temperature"] },
      { name: "Инженер-механик", category: "staff", journalCodes: ["equipment_maintenance", "equipment_calibration", "breakdown_history"] },
      { name: "Уборщик производственных помещений", category: "staff", journalCodes: CLEANER_CODES },
    ],
    people: [
      person("Баранов Олег Николаевич", "Директор производства", "manager", "+7 916 820-41-36", [5, 6]),
      person("Сорокина Юлия Владимировна", "Технолог", "head_chef", "+7 903 475-62-18", [5, 6], "technologist"),
      person("Фролов Артём Сергеевич", "Начальник смены", "head_chef", "+7 926 190-83-57", [6], "chef"),
      person("Хабибуллин Ринат Айдарович", "Повар-оператор линии", "cook", "+7 977 634-25-09", [6], "cook"),
      person("Дмитриева Екатерина Олеговна", "Повар-оператор линии", "cook", "+7 985 207-96-41", [0]),
      person("Кузьмин Вадим Петрович", "Повар-оператор линии", "cook", "+7 916 358-14-72", [2]),
      person("Носова Ирина Геннадьевна", "Фасовщик", "cook", "+7 903 791-30-64", [6]),
      person("Абдуллаева Гульнара Шавкатовна", "Фасовщик", "cook", "+7 925 543-08-29", [0]),
      person("Медведев Игорь Анатольевич", "Кладовщик", "cook", "+7 915 682-47-15", [6], "storekeeper"),
      person("Попов Станислав Викторович", "Водитель-экспедитор", "waiter", "+7 977 914-52-38", [6]),
      person("Громов Андрей Валерьевич", "Инженер-механик", "cook", "+7 985 471-36-90", [5, 6]),
      person("Яковлева Светлана Борисовна", "Уборщик производственных помещений", "cook", "+7 916 236-70-81", [6], "cleaner"),
    ],
    buildings: [
      {
        name: "Производственный цех",
        address: "Московская обл., г. Мытищи, Олимпийский пр-т, 29, стр. 4",
        rooms: [
          room("Цех первичной обработки", "kitchen", ["Столы и мойки", "Мясорубки снаружи", "Пол и трапы"], ["Стены и плитка", "Стеллажи"]),
          room("Цех тепловой обработки", "kitchen", ["Котлы и пароконвектоматы снаружи", "Столы", "Пол"], ["Вытяжные зонты", "Стены и плитка"]),
          room("Цех фасовки и упаковки", "kitchen", ["Линия фасовки", "Запайщики", "Пол"], ["Стены и плитка", "Металлодетектор снаружи"]),
          room("Моечная тары", "wash", ["Ванны и туннельная мойка", "Пол"], ["Стены и плитка"], { detergent: CHLOR }),
          room("Склад сырья", "storage", ["Пол", "Поддоны"], ["Стеллажи", "Сроки годности"], { currentDays: WEEKDAYS, generalDays: FRIDAY }),
          STAFF_WC,
        ],
        areas: [
          { name: "Цех первичной обработки", equipment: [fridge("Камера охлаждения мяса и птицы", 0, 4), freezer("Камера заморозки сырья")] },
          { name: "Цех тепловой обработки", equipment: [fridge("Шкаф шоковой заморозки (после охлаждения)", 0, 4)] },
          { name: "Цех фасовки и упаковки", equipment: [fridge("Камера готовой продукции №1", 2, 6), fridge("Камера готовой продукции №2", 2, 6)] },
          { name: "Склад сырья", equipment: [fridge("Камера овощей и молочной продукции", 2, 6)] },
        ],
      },
      {
        name: "Экспедиция и склад готовой продукции",
        address: "Московская обл., г. Мытищи, Олимпийский пр-т, 29, стр. 5",
        rooms: [
          room("Зона комплектации заказов", "storage", ["Столы комплектации", "Пол"], ["Стеллажи", "Стены"]),
          room("Холодильный склад", "storage", ["Пол", "Поддоны"], ["Стеллажи", "Испарители снаружи"], { currentDays: WEEKDAYS, generalDays: SATURDAY }),
          room("Погрузочная рампа", "other", ["Пол рампы", "Двери"], ["Ворота и уплотнители"], { currentDays: MON_SAT }),
        ],
        areas: [
          { name: "Холодильный склад", equipment: [fridge("Камера отгрузки №1", 2, 6), fridge("Камера отгрузки №2", 2, 6), freezer("Морозильная камера заготовок")] },
        ],
      },
    ],
    dishes: ["Котлета куриная (полуфабрикат)", "Гуляш из говядины", "Суп-лапша куриная", "Плов с курицей", "Сырники", "Тефтели в томатном соусе"],
    extinguishers: [
      ["ОП-8 №1", "Порошковый ОП-8(з)", "Цех тепловой обработки"],
      ["ОП-8 №2", "Порошковый ОП-8(з)", "Цех фасовки"],
      ["ОУ-5 №3", "Углекислотный ОУ-5", "Электрощитовая"],
      ["ОП-8 №4", "Порошковый ОП-8(з)", "Склад сырья"],
      ["ОП-8 №5", "Порошковый ОП-8(з)", "Экспедиция, погрузочная рампа"],
    ],
    registers: {
      routes: [
        { vehicle: "Газель Next, А 214 МР 750", route: "БЦ «Северный» — комплексные обеды", product: "Обеды в ланч-боксах, 180 шт." },
        { vehicle: "Лада Ларгус (рефрижератор), В 873 ТК 750", route: "Сеть кофеен — салаты и сэндвичи", product: "Салаты, сэндвичи, десерты" },
      ],
      responsibles: { transport_temperature: "Водитель-экспедитор" },
    },
  },

  // ─────────────────────────────── 5. Спа-комплекс ───────────────────────────────
  {
    slug: "spa",
    name: "Ваш Спа комплекс",
    sphere: "fitness",
    tagline: "Бассейн, купель, сауны и спа-бар: вода, дезинфекция, уборки",
    colors: { primary: "#1F5F5B", accent: "#B8935A", light: "#F3EFE6" },
    codes: ["pool_water_control", "hygiene", "cold_equipment_control", "cleaning", "general_cleaning", "disinfectant_usage", "uv_lamp_runtime", "climate_control", "pest_control", "med_books", "staff_training", "complaint_register"],
    positions: [
      { name: "Директор спа-комплекса", category: "management", journalCodes: [] },
      { name: "Главный инженер", category: "management", journalCodes: [] },
      { name: "Администратор", category: "staff", journalCodes: ["complaint_register", "climate_control", "cleaning"] },
      { name: "Оператор водоподготовки", category: "staff", journalCodes: ["pool_water_control", "disinfectant_usage"] },
      { name: "Массажист", category: "staff", journalCodes: ["hygiene", "uv_lamp_runtime"] },
      { name: "Спа-мастер", category: "staff", journalCodes: ["hygiene", "uv_lamp_runtime"] },
      { name: "Бармен спа-бара", category: "staff", journalCodes: ["hygiene", "cold_equipment_control"] },
      { name: "Уборщица", category: "staff", journalCodes: CLEANER_CODES },
    ],
    people: [
      person("Ветрова Ангелина Сергеевна", "Директор спа-комплекса", "manager", "+7 916 604-25-13", [5, 6]),
      person("Широков Максим Евгеньевич", "Главный инженер", "head_chef", "+7 903 512-39-46", [5, 6], "technologist"),
      person("Полякова Кристина Игоревна", "Администратор", "waiter", "+7 926 377-61-08", [1, 2]),
      person("Беляев Роман Андреевич", "Администратор", "waiter", "+7 977 248-90-35", [3, 4]),
      person("Данилов Кирилл Олегович", "Оператор водоподготовки", "cook", "+7 985 610-27-44", [0], "storekeeper"),
      person("Ким Виктория Владимировна", "Массажист", "cook", "+7 916 795-13-62", [0]),
      person("Сергеев Антон Михайлович", "Массажист", "cook", "+7 903 286-47-50", [2]),
      person("Аксёнова Дарина Руслановна", "Спа-мастер", "cook", "+7 925 431-58-17", [1], "cook"),
      person("Лукин Арсений Павлович", "Бармен спа-бара", "waiter", "+7 915 174-62-38", [3], "chef"),
      person("Хасанова Эльмира Фаритовна", "Уборщица", "cook", "+7 977 503-84-21", [6], "cleaner"),
      person("Морозова Галина Алексеевна", "Уборщица", "cook", "+7 985 642-19-07", [2]),
    ],
    buildings: [
      {
        name: "Спа-комплекс «Термы»",
        address: "Москва, ул. Нижняя Масловка, 19",
        rooms: [
          room("Зал бассейна", "other", ["Обходные дорожки", "Поручни и лестницы", "Пол душевых"], ["Чаша бассейна по периметру", "Стены и витражи"], { detergent: CHLOR }),
          room("Финская сауна и хаммам", "other", ["Полки и лежаки", "Пол", "Ручки дверей"], ["Стены и потолок", "Вентиляция"], { detergent: CHLOR }),
          room("Раздевалки и душевые", "other", ["Шкафчики", "Душевые кабины", "Пол"], ["Стены и плитка", "Трапы"], { detergent: CHLOR }),
          room("Кабинеты массажа", "other", ["Массажные столы", "Пол", "Ручки"], ["Стены", "Шкафы с бельём"]),
          room("Спа-бар", "bar", ["Стойка", "Блендеры и соковыжималка", "Пол"], ["Холодильник изнутри", "Полки"]),
          room("Ресепшен и холл", "guest", ["Стойка ресепшен", "Диваны", "Пол"], ["Окна", "Светильники"]),
        ],
        areas: [
          { name: "Спа-бар", equipment: [fridge("Холодильник спа-бара (фреш, молоко)", 2, 6), fridge("Витрина с десертами", 2, 6)] },
          { name: "Кабинеты массажа", equipment: [fridge("Холодильник для косметических средств", 4, 12)] },
        ],
      },
      {
        name: "Загородный спа-клуб «Лесной»",
        address: "Московская обл., Истринский р-н, пос. Снегири, ул. Лесная, 5",
        rooms: [
          room("Банный комплекс", "other", ["Полки парной", "Купель снаружи", "Пол"], ["Стены и потолок", "Печь снаружи"], { detergent: CHLOR }),
          room("Купель и зона отдыха", "other", ["Борта купели", "Лежаки", "Пол"], ["Чаша купели"], { detergent: CHLOR }),
          room("Чайная", "guest", ["Столы", "Пол"], ["Окна", "Посуда"]),
        ],
        areas: [
          { name: "Чайная", equipment: [fridge("Холодильник чайной", 2, 6)] },
        ],
      },
    ],
    dishes: [],
    extinguishers: [
      ["ОП-4 №1", "Порошковый ОП-4(з)", "Ресепшен и холл"],
      ["ОП-4 №2", "Порошковый ОП-4(з)", "Спа-бар"],
      ["ОУ-3 №3", "Углекислотный ОУ-3", "Помещение водоподготовки"],
      ["ОП-4 №4", "Порошковый ОП-4(з)", "Загородный клуб, банный комплекс"],
    ],
    complaints: [
      { applicantName: "Анна Л.", form: "через форму на сайте", details: "anna.l***@yandex.ru", content: "Вода в бассейне показалась прохладной, около 25 градусов.", decision: "По журналу воды в тот день +26,8 °C — в норме, но нижняя граница. Температуру подняли до +28 °C, гостье ответили и подарили посещение хаммама." },
      { applicantName: "Сергей Т.", form: "в книге отзывов и предложений", details: "клубная карта №1184", content: "В мужской раздевалке не работал фен и закончились полотенца к 20:00.", decision: "Фен заменён, добавлен вечерний обход раздевалок в 19:00 с пополнением полотенец." },
      { applicantName: "Наталья Р.", form: "устно, администратору", details: "+7 925 ***-**-71", content: "Массаж начался на 10 минут позже записи.", decision: "" },
    ],
    registers: {
      pools: [
        { name: "Бассейн 25 м", temp: 28 },
        { name: "Гидромассажная ванна", temp: 34 },
      ],
      responsibles: { pool_water_control: "Оператор водоподготовки" },
    },
  },

  // ─────────────────────────────── 6. Парк-отель ───────────────────────────────
  {
    slug: "park-otel",
    name: "Ваш Парк-отель",
    sphere: "hotel",
    tagline: "Загородный отель: ресторан со шведским столом, бассейн, корпуса и номерной фонд",
    colors: { primary: "#1E5631", accent: "#B8962E", light: "#F4F1E4" },
    codes: [...FOOD_BASE, "fryer_oil", "intensive_cooling", "pool_water_control", "complaint_register", "accident_journal", "equipment_maintenance"],
    positions: [
      { name: "Управляющий отелем", category: "management", journalCodes: [] },
      { name: "Шеф-повар", category: "management", journalCodes: [] },
      { name: "Технолог", category: "management", journalCodes: [] },
      { name: "Повар", category: "staff", journalCodes: KITCHEN_STAFF_CODES },
      { name: "Официант", category: "staff", journalCodes: ["hygiene"] },
      { name: "Администратор ресепшен", category: "staff", journalCodes: ["complaint_register"] },
      { name: "Горничная", category: "staff", journalCodes: ["cleaning", "general_cleaning", "disinfectant_usage"] },
      { name: "Техник бассейна", category: "staff", journalCodes: ["pool_water_control", "equipment_maintenance"] },
      { name: "Кладовщик", category: "staff", journalCodes: ["hygiene", "incoming_control", "climate_control", "perishable_rejection"] },
      { name: "Посудомойщик", category: "staff", journalCodes: ["hygiene", "cleaning", "disinfectant_usage"] },
    ],
    people: [
      person("Кириллова Маргарита Евгеньевна", "Управляющий отелем", "manager", "+7 916 318-07-52", [6]),
      person("Осипов Владимир Константинович", "Шеф-повар", "head_chef", "+7 903 744-61-29", [0], "chef"),
      person("Назарова Елизавета Павловна", "Технолог", "head_chef", "+7 926 205-38-94", [5, 6], "technologist"),
      person("Чернов Григорий Алексеевич", "Повар", "cook", "+7 977 881-26-15", [1], "cook"),
      person("Степанова Алла Викторовна", "Повар", "cook", "+7 985 093-47-60", [3]),
      person("Рахимов Тимур Бахтиярович", "Повар", "cook", "+7 916 470-15-83", [2]),
      person("Козлова Дарья Сергеевна", "Официант", "waiter", "+7 903 362-90-47", [0]),
      person("Егоров Никита Андреевич", "Официант", "waiter", "+7 925 618-74-02", [4]),
      person("Смирнова Ульяна Олеговна", "Администратор ресепшен", "waiter", "+7 915 527-83-16", [1, 2]),
      person("Иванова Любовь Николаевна", "Горничная", "cook", "+7 977 136-59-28", [6], "cleaner"),
      person("Павлова Оксана Ивановна", "Горничная", "cook", "+7 985 749-21-63", [0]),
      person("Зуев Евгений Викторович", "Техник бассейна", "cook", "+7 916 852-40-37", [5]),
      person("Афанасьев Пётр Семёнович", "Кладовщик", "cook", "+7 903 205-67-81", [5, 6], "storekeeper"),
      person("Сулейманов Руслан Магомедович", "Посудомойщик", "cook", "+7 926 731-48-09", [3], "dishwasher"),
    ],
    buildings: [
      {
        name: "Главный корпус с рестораном",
        address: "Московская обл., Рузский г. о., д. Сосновка, Парковая ул., 1",
        rooms: [
          ...kitchenRooms(),
          room("Ресторан (шведский стол)", "guest", ["Линия шведского стола", "Столы и стулья", "Пол"], ["Окна", "Люстры", "Мебель"]),
          room("Лобби-бар", "bar", ["Барная стойка", "Пол"], ["Холодильники бара изнутри"]),
          room("Зал бассейна", "other", ["Обходные дорожки", "Лежаки", "Душевые"], ["Чаша по периметру", "Витражи"], { detergent: CHLOR }),
          room("Номерной фонд, этажи 2–3", "other", ["Санузлы номеров", "Полы в номерах", "Ручки и выключатели"], ["Окна и шторы", "Матрасы и ковры"], { detergent: CHLOR }),
        ],
        areas: [
          { name: "Горячий цех", equipment: [fridge("Холодильный шкаф горячего цеха", 0, 4), freezer("Морозильный ларь №1")] },
          { name: "Холодный цех", equipment: [fridge("Холодильник холодного цеха (салаты)"), fridge("Холодильник молочной продукции")] },
          { name: "Шведский стол", equipment: [fridge("Холодильная витрина шведского стола", 2, 6)] },
          { name: "Лобби-бар", equipment: [fridge("Барный холодильник", 2, 8)] },
        ],
      },
      {
        name: "Коттеджи и банкетный шатёр",
        address: "Московская обл., Рузский г. о., д. Сосновка, Парковая ул., 1, корп. 2",
        rooms: [
          room("Банкетный шатёр", "guest", ["Столы", "Пол", "Сцена"], ["Тент и окна", "Освещение"], { currentDays: SATURDAY | SUNDAY | FRIDAY }),
          room("Кухня банкетной зоны", "kitchen", ["Столы", "Мармиты", "Пол"], ["Стены и плитка"]),
          room("Коттеджи 1–8", "other", ["Санузлы", "Полы", "Кухонные зоны"], ["Окна", "Текстиль"], { detergent: CHLOR }),
        ],
        areas: [
          { name: "Кухня банкетной зоны", equipment: [fridge("Холодильный шкаф банкетной кухни", 0, 4), freezer("Морозильный ларь банкетной кухни")] },
        ],
      },
    ],
    dishes: ["Сырники", "Каша овсяная", "Гуляш из говядины", "Котлета по-киевски", "Суп куриный", "Рагу овощное"],
    extinguishers: [
      ["ОП-4 №1", "Порошковый ОП-4(з)", "Горячий цех, у выхода"],
      ["ОП-4 №2", "Порошковый ОП-4(з)", "Лобби, у ресепшен"],
      ["ОП-4 №3", "Порошковый ОП-4(з)", "Коридор 2 этажа"],
      ["ОУ-3 №4", "Углекислотный ОУ-3", "Электрощитовая"],
      ["ОП-5 №5", "Порошковый ОП-5(з)", "Банкетный шатёр"],
    ],
    complaints: [
      { applicantName: "Семья Захаровых", form: "в анкете гостя при выезде", details: "номер 214", content: "На завтраке к 10:00 закончились сырники и свежие фрукты.", decision: "Шеф-повар увеличил закладку сырников по выходным на 30 %, введено пополнение линии до 10:30." },
      { applicantName: "Игорь Н.", form: "на сайте бронирования", details: "бронь №58213", content: "В коттедже №5 слабо работал кондиционер.", decision: "Кондиционер обслужен (чистка фильтров, дозаправка), запись в журнале ТО. Гостю предложена скидка на следующий заезд." },
      { applicantName: "Ольга Д.", form: "устно, администратору", details: "номер 305", content: "В бассейне было много людей вечером, не хватало лежаков.", decision: "" },
    ],
    registers: {
      pools: [{ name: "Крытый бассейн", temp: 28 }],
      responsibles: { pool_water_control: "Техник бассейна" },
    },
  },

  // ─────────────────────────────── 7. Медицинский центр ───────────────────────────────
  {
    slug: "medcentr",
    name: "Ваш медицинский центр",
    sphere: "medical",
    tagline: "Поликлиника и дневной стационар с пищеблоком: стерилизация, отходы класса Б, пробы",
    colors: { primary: "#0D47A1", accent: "#14A88C", light: "#FFFFFF" },
    codes: [
      "hygiene", "cold_equipment_control", "climate_control", "cleaning", "general_cleaning", "disinfectant_usage", "uv_lamp_runtime",
      "incoming_control", "finished_product", "perishable_rejection", "daily_samples", "vitaminization",
      "instrument_sterilization", "medical_waste_b", "pest_control", "med_books", "staff_training", "complaint_register",
    ],
    positions: [
      { name: "Главный врач", category: "management", journalCodes: [] },
      { name: "Старшая медицинская сестра", category: "management", journalCodes: [] },
      { name: "Врач-терапевт", category: "staff", journalCodes: ["hygiene", "finished_product"] },
      { name: "Медицинская сестра процедурного кабинета", category: "staff", journalCodes: ["instrument_sterilization", "medical_waste_b", "uv_lamp_runtime", "disinfectant_usage"] },
      { name: "Диетсестра", category: "staff", journalCodes: ["hygiene", "daily_samples", "vitaminization", "finished_product", "perishable_rejection", "incoming_control"] },
      { name: "Повар", category: "staff", journalCodes: ["hygiene", "cold_equipment_control", "cleaning", "daily_samples"] },
      { name: "Администратор", category: "staff", journalCodes: ["complaint_register"] },
      { name: "Санитарка", category: "staff", journalCodes: CLEANER_CODES },
    ],
    people: [
      person("Лебедева Ольга Константиновна", "Главный врач", "manager", "+7 916 247-58-30", [5, 6]),
      person("Комарова Татьяна Викторовна", "Старшая медицинская сестра", "head_chef", "+7 903 531-74-62", [6], "technologist"),
      person("Гусев Михаил Андреевич", "Врач-терапевт", "waiter", "+7 926 418-03-95", [5, 6]),
      person("Валиева Алия Ринатовна", "Врач-терапевт", "waiter", "+7 977 652-39-18", [0, 6]),
      person("Сидорова Наталья Петровна", "Медицинская сестра процедурного кабинета", "cook", "+7 985 307-61-24", [6], "storekeeper"),
      person("Карпенко Юлия Олеговна", "Медицинская сестра процедурного кабинета", "cook", "+7 916 594-28-37", [0]),
      person("Тарасова Елена Михайловна", "Диетсестра", "head_chef", "+7 903 846-15-70", [5, 6], "chef"),
      person("Белов Константин Игоревич", "Повар", "cook", "+7 925 279-40-53", [6], "cook"),
      person("Фомина Людмила Сергеевна", "Повар", "cook", "+7 915 731-86-02", [0]),
      person("Новикова Анастасия Дмитриевна", "Администратор", "waiter", "+7 977 160-93-47", [1, 2]),
      person("Голованова Мария Ивановна", "Санитарка", "cook", "+7 985 425-67-19", [6], "cleaner"),
      person("Шарипова Гульшат Ильдаровна", "Санитарка", "cook", "+7 916 683-02-51", [2], "dishwasher"),
    ],
    buildings: [
      {
        name: "Поликлиника",
        address: "Москва, ул. Профсоюзная, 56",
        rooms: [
          room("Процедурный кабинет", "other", ["Кушетка и столик", "Пол", "Раковина"], ["Стены и потолок", "Шкафы", "Облучатель"], { detergent: "Ника-Хлор, 0,2 %", generalDays: FRIDAY }),
          room("Кабинеты врачей (5)", "other", ["Столы и кушетки", "Пол", "Ручки"], ["Стены", "Окна"], { detergent: "Ника-Хлор, 0,2 %" }),
          room("Стерилизационная", "other", ["Столы", "Пол", "Автоклав снаружи"], ["Стены и потолок", "Шкафы"], { detergent: "Ника-Хлор, 0,2 %", generalDays: FRIDAY }),
          room("Регистратура и холл", "guest", ["Стойка", "Кресла", "Пол"], ["Окна", "Светильники"]),
          room("Комната временного хранения отходов", "other", ["Пол", "Контейнеры"], ["Стены"], { detergent: "Ника-Хлор, 0,2 %" }),
        ],
        areas: [
          { name: "Процедурный кабинет", equipment: [fridge("Холодильник для вакцин и препаратов", 2, 8)] },
          { name: "Лаборатория", equipment: [fridge("Холодильник для биоматериала", 2, 8)] },
        ],
      },
      {
        name: "Дневной стационар с пищеблоком",
        address: "Москва, ул. Профсоюзная, 56, корп. 2",
        rooms: [
          room("Пищеблок — горячий цех", "kitchen", ["Плиты", "Столы", "Пол"], ["Стены и плитка", "Вытяжка"]),
          room("Пищеблок — холодный цех", "kitchen", ["Столы", "Ручки холодильников", "Пол"], ["Стены и плитка"]),
          room("Моечная посуды", "wash", ["Ванны", "Пол"], ["Стены и плитка"], { detergent: CHLOR }),
          room("Буфетная отделения", "kitchen", ["Столы раздачи", "Тележки", "Пол"], ["Стены"], { detergent: CHLOR }),
          room("Палаты (12)", "other", ["Тумбочки и кровати", "Пол", "Санузлы"], ["Стены и окна", "Матрасы"], { detergent: "Ника-Хлор, 0,2 %" }),
        ],
        areas: [
          { name: "Пищеблок", equipment: [fridge("Холодильник пищеблока (мясо, рыба)", 0, 4), fridge("Холодильник для суточных проб", 2, 6), freezer("Морозильный ларь пищеблока")] },
          { name: "Буфетная", equipment: [fridge("Холодильник буфетной", 2, 6)] },
        ],
      },
    ],
    dishes: ["Суп овощной протёртый", "Котлеты паровые", "Каша гречневая", "Рыба отварная"],
    extinguishers: [
      ["ОП-4 №1", "Порошковый ОП-4(з)", "Регистратура"],
      ["ОП-4 №2", "Порошковый ОП-4(з)", "Коридор 2 этажа поликлиники"],
      ["ОУ-3 №3", "Углекислотный ОУ-3", "Стерилизационная"],
      ["ОП-4 №4", "Порошковый ОП-4(з)", "Пищеблок стационара"],
    ],
    complaints: [
      { applicantName: "Пациент Кравченко В. А.", form: "письменное обращение", details: "карта №20417", content: "Долгое ожидание у процедурного кабинета — около 40 минут при записи на время.", decision: "Запись в процедурный разведена по 15-минутным слотам, утром добавлена вторая медсестра. Пациенту дан письменный ответ." },
      { applicantName: "Родственник пациента палаты 7", form: "устно, старшей медсестре", details: "+7 916 ***-**-33", content: "Ужин в стационаре подали остывшим.", decision: "Проверены термосы буфетной, один заменён; раздача ужина перенесена ближе к готовности." },
    ],
    registers: {
      meals: [
        { meal: "Завтрак", dishes: ["Каша овсяная молочная", "Омлет паровой", "Каша манная"] },
        { meal: "Обед", dishes: ["Суп овощной протёртый", "Котлеты паровые с пюре", "Рыба отварная с рисом"] },
        { meal: "Полдник", dishes: ["Запеканка творожная", "Кисель ягодный"] },
        { meal: "Ужин", dishes: ["Каша гречневая", "Тефтели паровые", "Рагу овощное"] },
      ],
      vitaminDishes: ["Компот из сухофруктов", "Кисель ягодный", "Напиток из шиповника"],
      portions: 48,
      instruments: [
        { set: "Пинцеты анатомические — 6 шт., зажимы — 4 шт., ножницы — 2 шт.", method: "Паровой (автоклав)", mode: "132 °C, 20 мин", sterilizer: "Автоклав ГК-25" },
        { set: "Шпатели, лотки почкообразные — 10 шт.", method: "Воздушный (сухожар)", mode: "180 °C, 60 мин", sterilizer: "Сухожаровой шкаф ГП-40" },
      ],
      waste: [
        { type: "Использованные иглы и скарификаторы", kg: 0.35 },
        { type: "Перевязочный материал, ватные шарики, перчатки", kg: 1.6 },
      ],
      wasteContractor: "ООО «ЭкоМедТранс»",
      responsibles: {
        daily_samples: "Диетсестра",
        vitaminization: "Диетсестра",
        instrument_sterilization: "Медицинская сестра процедурного кабинета",
        medical_waste_b: "Медицинская сестра процедурного кабинета",
      },
    },
  },

  // ─────────────────────────────── 8. Салон красоты ───────────────────────────────
  {
    slug: "salon-krasoty",
    name: "Ваш салон красоты",
    sphere: "beauty",
    tagline: "Маникюр, парикмахерский зал и косметология: стерилизация, отходы класса Б",
    colors: { primary: "#7A1F4B", accent: "#DD5F95", light: "#FFF0F5" },
    codes: ["instrument_sterilization", "general_cleaning", "disinfectant_usage", "medical_waste_b", "cleaning", "uv_lamp_runtime", "climate_control", "pest_control", "med_books", "staff_training", "complaint_register"],
    positions: [
      { name: "Управляющая салоном", category: "management", journalCodes: [] },
      { name: "Администратор", category: "staff", journalCodes: ["complaint_register", "climate_control", "cleaning", "general_cleaning"] },
      { name: "Мастер маникюра и педикюра", category: "staff", journalCodes: ["instrument_sterilization", "disinfectant_usage", "uv_lamp_runtime"] },
      { name: "Парикмахер-стилист", category: "staff", journalCodes: ["instrument_sterilization", "disinfectant_usage"] },
      { name: "Врач-косметолог", category: "staff", journalCodes: ["instrument_sterilization", "medical_waste_b", "disinfectant_usage", "uv_lamp_runtime"] },
      { name: "Уборщица", category: "staff", journalCodes: ["cleaning", "general_cleaning", "disinfectant_usage"] },
    ],
    people: [
      person("Романова Карина Александровна", "Управляющая салоном", "manager", "+7 916 503-81-26", [6]),
      person("Еремеева Валерия Олеговна", "Администратор", "waiter", "+7 903 627-14-89", [0, 1], "technologist"),
      person("Тимофеева Снежана Игоревна", "Администратор", "waiter", "+7 926 182-57-30", [2, 3]),
      person("Гаврилова Оксана Петровна", "Мастер маникюра и педикюра", "cook", "+7 977 340-96-15", [0], "cook"),
      person("Луговая Мадина Арсеновна", "Мастер маникюра и педикюра", "cook", "+7 985 816-23-47", [2]),
      person("Соловьёва Инна Викторовна", "Мастер маникюра и педикюра", "cook", "+7 916 279-40-61", [4]),
      person("Вишневский Артур Олегович", "Парикмахер-стилист", "cook", "+7 903 954-62-08", [0]),
      person("Кондратьева Яна Сергеевна", "Парикмахер-стилист", "cook", "+7 925 437-18-93", [1]),
      person("Литвинова Эвелина Маратовна", "Врач-косметолог", "head_chef", "+7 915 648-35-72", [0, 6], "chef"),
      person("Макарова Зинаида Фёдоровна", "Уборщица", "cook", "+7 977 291-07-54", [6], "cleaner"),
    ],
    buildings: [
      {
        name: "Салон на Тверской",
        address: "Москва, ул. Тверская, 18, 2 этаж",
        rooms: [
          room("Зал маникюра и педикюра", "other", ["Маникюрные столы", "Педикюрные кресла и ванночки", "Пол"], ["Стены", "Вытяжки над столами", "Шкафы с материалами"], { detergent: "Ника-Хлор, 0,2 %" }),
          room("Парикмахерский зал", "other", ["Кресла и мойки для головы", "Зеркала", "Пол"], ["Стены", "Полки с косметикой"], { detergent: "Ника-Хлор, 0,2 %" }),
          room("Кабинет косметолога", "other", ["Кушетка", "Столик для инструментов", "Пол"], ["Стены и потолок", "Шкафы", "Облучатель"], { detergent: "Ника-Хлор, 0,2 %", generalDays: FRIDAY }),
          room("Стерилизационная", "other", ["Столы", "Сухожар снаружи", "Пол"], ["Стены", "Шкафы"], { detergent: "Ника-Хлор, 0,2 %", generalDays: FRIDAY }),
          room("Ресепшен и зона ожидания", "guest", ["Стойка", "Диван", "Пол"], ["Окна", "Светильники"]),
          room("Санузел", "other", ["Унитаз и раковина", "Пол"], ["Стены и плитка"], { detergent: CHLOR }),
        ],
        areas: [
          { name: "Кабинет косметолога", equipment: [fridge("Холодильник для препаратов (филлеры, ботулотоксин)", 2, 8)] },
        ],
      },
      {
        name: "Студия маникюра в ЖК «Светлый»",
        address: "Москва, Мичуринский пр-т, 34, ЖК «Светлый», корп. 1",
        rooms: [
          room("Зал маникюра", "other", ["Маникюрные столы", "Пол"], ["Стены", "Вытяжки"], { detergent: "Ника-Хлор, 0,2 %" }),
          room("Стерилизационная студии", "other", ["Стол", "Пол"], ["Стены"], { detergent: "Ника-Хлор, 0,2 %", generalDays: FRIDAY }),
          room("Ресепшен студии", "guest", ["Стойка", "Пол"], ["Окна"]),
        ],
        areas: [],
      },
    ],
    dishes: [],
    extinguishers: [
      ["ОП-4 №1", "Порошковый ОП-4(з)", "Ресепшен"],
      ["ОУ-2 №2", "Углекислотный ОУ-2", "Стерилизационная"],
      ["ОП-4 №3", "Порошковый ОП-4(з)", "Студия в ЖК «Светлый», ресепшен"],
    ],
    complaints: [
      { applicantName: "Екатерина С.", form: "в отзыве на картах", details: "профиль «Екатерина С.»", content: "Покрытие гель-лаком начало отслаиваться через 5 дней.", decision: "Клиентке бесплатно переделали покрытие; мастеру проведена повторная отработка подготовки ногтевой пластины." },
      { applicantName: "Алина М.", form: "в мессенджере салона", details: "+7 926 ***-**-15", content: "Попросила показать крафт-пакет с инструментами — мастер вскрыла его до прихода.", decision: "Повторный инструктаж мастеров: крафт-пакет вскрывается только при клиенте. Клиентке принесены извинения." },
      { applicantName: "Ирина П.", form: "устно, администратору", details: "постоянный клиент", content: "Перенесли запись к косметологу за час до визита.", decision: "" },
    ],
    registers: {
      instruments: [
        { set: "Кусачки маникюрные — 4 шт., пушеры — 4 шт., ножницы — 2 шт.", method: "Воздушный (сухожар)", mode: "180 °C, 60 мин", sterilizer: "Сухожаровой шкаф ГП-20" },
        { set: "Пинцеты, петли Видаля, ложки Уно — 6 шт.", method: "Паровой (автоклав)", mode: "134 °C, 5 мин", sterilizer: "Автоклав Euronda E8" },
        { set: "Расчёски, зажимы, ножницы парикмахерские — 8 шт.", method: "Химический", mode: "Бриллиант 3 %, 60 мин", sterilizer: "Ёмкость-контейнер ЕДПО-3" },
      ],
      waste: [
        { type: "Использованные иглы и шприцы (косметология)", kg: 0.12 },
        { type: "Ватные диски и салфетки с биологическими жидкостями", kg: 0.4 },
      ],
      wasteContractor: "ООО «МедЭкоСервис»",
      responsibles: {
        instrument_sterilization: "Мастер маникюра и педикюра",
        medical_waste_b: "Врач-косметолог",
      },
    },
  },
];

export const DEMO_BRAND_SLUGS = DEMO_BRANDS.map((brand) => brand.slug) as [DemoBrandSlug, ...DemoBrandSlug[]];

export function getDemoBrand(slug: string): DemoBrand | null {
  return DEMO_BRANDS.find((brand) => brand.slug === slug) ?? null;
}

/** Логотипы бренда в public/: горизонтальный — в кабинет и PDF, знак — в центр QR. */
export function demoBrandAssetPaths(slug: DemoBrandSlug) {
  return {
    logo: `/demo-brands/${slug}/logo.svg`,
    mark: `/demo-brands/${slug}/znak.svg`,
  };
}

/**
 * Первый день истории: 1-е число позапрошлого месяца. Сегодня 14 декабря —
 * заполнены октябрь и ноябрь целиком (закрытые документы) и декабрь по
 * сегодня (документы в работе).
 */
export function demoBrandHistoryFrom(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1));
}

/** Сценарий заселения для `seedDemoOrganizationData`. */
export function demoBrandScenario(brand: DemoBrand, now: Date): DemoScenario {
  const allCodes = brand.codes;
  return {
    roster: {
      people: brand.people,
      areas: brand.buildings.flatMap((building) => building.areas),
      rooms: brand.buildings.flatMap((building) => building.rooms),
      dishes: brand.dishes.length > 0 ? brand.dishes : ["—"],
      extinguishers: brand.extinguishers,
      complaints: brand.complaints,
      fryerProducts: brand.fryerProducts,
      registers: brand.registers,
    },
    positions: brand.positions.map((position) => ({
      name: position.name,
      category: position.category,
      journalCodes: position.journalCodes.length > 0 ? position.journalCodes.filter((code) => allCodes.includes(code)) : allCodes,
    })),
    buildings: brand.buildings,
    codes: allCodes,
    historyFrom: demoBrandHistoryFrom(now),
  };
}

/**
 * Запрос на создание одного бренда. Админ создаёт сразу несколько: первый —
 * новым аккаунтом (`new`), следующие — в тот же аккаунт (`existing`, id
 * владельца из ответа на первый). `email` — добавить в аккаунт владельца,
 * который уже есть на платформе.
 */
export const demoBrandRequestSchema = z.object({
  slug: z.enum(DEMO_BRAND_SLUGS),
  owner: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("new"),
      email: z.email().max(200),
      ownerName: z.string().trim().min(2).max(120),
      password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX),
    }),
    z.object({ kind: z.literal("existing"), ownerUserId: z.string().min(1).max(64) }),
    z.object({ kind: z.literal("email"), email: z.email().max(200) }),
  ]),
});
export type DemoBrandRequest = z.infer<typeof demoBrandRequestSchema>;

/** Карточка бренда в админке — без людей и помещений целиком. */
export type DemoBrandCard = {
  slug: DemoBrandSlug;
  name: string;
  tagline: string;
  colors: DemoBrand["colors"];
  logo: string;
  journals: number;
  staff: number;
  buildings: string[];
  areas: number;
  equipment: number;
};

export function demoBrandCards(): DemoBrandCard[] {
  return DEMO_BRANDS.map((brand) => ({
    slug: brand.slug,
    name: brand.name,
    tagline: brand.tagline,
    colors: brand.colors,
    logo: demoBrandAssetPaths(brand.slug).logo,
    journals: brand.codes.length,
    staff: brand.people.length,
    buildings: brand.buildings.map((building) => building.name),
    areas: brand.buildings.reduce((sum, building) => sum + building.areas.length, 0),
    equipment: brand.buildings.reduce((sum, building) => sum + building.areas.reduce((n, area) => n + area.equipment.length, 0), 0),
  }));
}
