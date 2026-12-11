import { COMPANY_PHONES_LINE } from "@/lib/company-contacts";
import { SUMMER_FREEZE_TERM, TIER_NAMES } from "@/lib/plan-catalog";
import { pluralRu } from "@/lib/plural-ru";
import { POINTS_DISCOUNT_STEPS, TRIAL_DAYS, planPointMonthlyRub, type BillingCycle, type PaidTier, type PlanRates } from "@/lib/tariff-plans";

import type { ProposalDesign } from "./design";
import { COMPARE_OBJECTS_DEFAULT, PRICES_NOTE_DEFAULT, individualTierFor, tierDiscountPercent, tierRangeLabel, type ProposalIndividual } from "./individual";
import { formatProposalRub as rub } from "./price";
import type { ProposalSphereCopy } from "./spheres";

/**
 * Тексты КП «Подробная», «Краткое», «Холодная рассылка» (2026-12-10, владелец:
 * КП «СЕТАП — Ваш электронный ХАССП» в стиле «Письма»). Чистые функции: числа —
 * из тарифов (`PlanRates`) и индивидуальных цен окна «КП для …», данные клиента —
 * из карточки (адресат, обращение, название, число объектов).
 *
 * Цены плитками в строку: своя цена крупно, рядом зачёркнутая — прайс за объект
 * при 150 объектах при оплате за год (`SETUP_COMPARE_OBJECTS`), и разница в
 * процентах; с индивидуальными ценами — плашка «Индивидуально согласовано».
 * Без индивидуальных цен — шкала прайса за точку.
 *
 * Шапка и подвал этих листов — телефон и почта отдела продаж, как на сайте
 * (`SETUP_SALES_PHONE`, `SETUP_SALES_EMAIL`); подпись — руководитель из
 * реквизитов ROOT с факсимиле. «**…**» — жирным (PDF и веб-версия).
 */

/** Телефоны компании, как на сайте: 495 и мобильный (2026-12-10). */
export const SETUP_SALES_PHONE = COMPANY_PHONES_LINE;
export const SETUP_SALES_EMAIL = "sales@wesetup.ru";

/**
 * Плашка с золотой печатью «ХАССП / СЕРТИФИЦИРОВАНО» под вступлением — как на
 * главной (владелец, 2026-12-10: «чтобы увеличить значимость КП»).
 */
export const SETUP_TRUST_NOTE = "Разработан при консультации специалистов Роспотребнадзора и ведущих аудиторов ХАССП";

const NBSP = " ";

/** Индивидуальное условие платных тарифов (владелец, 2026-12-10) — третьим пунктом условий каждого КП. */
const FREEZE_TERM = SUMMER_FREEZE_TERM.replace(/^(Возможность «заморозки»)/, "**$1**") + ".";

/**
 * Индивидуальные цены сравниваются с прайсом «Премиум» (правки владельца по скану КП, 2026-12-10):
 * зачёркнута цена «Премиум» со скидкой за количество; у «VIP» — прайс «VIP».
 */
function comparePlan(plan: PaidTier): PaidTier {
  return plan === "vip" ? "vip" : "premium";
}

/**
 * Зачёркнутая цена на всех плитках (решение владельца 2026-12-11): прайс за объект
 * при 150 объектах при оплате за год — «Премиум» 3 990 ₽ со скидкой за количество
 * −25 % = 2 993 ₽; разница на плитке — согласованная скидка от неё.
 */
export const SETUP_COMPARE_OBJECTS = COMPARE_OBJECTS_DEFAULT;

export const SETUP_PRICES_NOTE = PRICES_NOTE_DEFAULT;
const COMPARE_CYCLE: BillingCycle = "year";

/** Иконки пунктов (lucide): веб — компоненты, PDF — `kp-icon-<имя>.png`. */
export type SetupIcon =
  | "clipboard-check"
  | "file-text"
  | "id-card"
  | "flask-conical"
  | "list-checks"
  | "smartphone"
  | "qr-code"
  | "monitor-check"
  | "snowflake";

export const SETUP_ICONS: readonly SetupIcon[] = [
  "clipboard-check",
  "file-text",
  "id-card",
  "flask-conical",
  "list-checks",
  "smartphone",
  "qr-code",
  "monitor-check",
  "snowflake",
];

/** Пункт с иконкой: «**Журналы и чек-листы** — …». */
export type SetupIconItem = { icon: SetupIcon; text: string };

/** Плитка цены: «1–49 объектов», зачёркнутая цена прайса и разница или null, своя цена. */
export type SetupTile = {
  label: string;
  old: string | null;
  percent: string | null;
  price: string;
  current: boolean;
};

export type SetupPrices = {
  title: string;
  /** Пояснение серым у заголовка: «цена за объект в месяц»; null — без пояснения. */
  note: string | null;
  tiles: SetupTile[];
  /** «Индивидуально согласовано для …» — только с индивидуальными ценами (в окне можно выключить). */
  agreed: string | null;
  /** Комментарий рядом с плашкой: на каких условиях согласовано (окно «КП для …»). */
  agreedNote: string | null;
  /** Что зачёркнуто: тариф, период, стандартная скидка за количество. */
  footnote: string | null;
  /** «**Ваши 18 объектов — 41 382 ₽ в месяц** (18 × 2 299 ₽). По прайсу …» или null. */
  network: string | null;
  /** Условия — нумерованные пункты («плюшки»): оплата, что входит, «заморозка» на лето; «**…**» — жирным. */
  terms: string[];
  validUntil: string | null;
  /** Самая низкая цена за объект (точку) — «от … ₽» в «Холодной рассылке». */
  lowest: string;
};

/** Подпись листа: руководитель из реквизитов (с факсимиле) или отправитель. */
export type SetupSigner = {
  regards: string;
  name: string;
  position: string;
  /** «Д. В. Волков» — под линией факсимиле; null — без линии. */
  signature: string | null;
  phone: string;
  email: string;
  /** Буквы для кружка, если фото нет. */
  initials: string;
};

export type ProposalFullSheet = {
  kind: "full";
  date: string;
  kicker: string;
  addressBlock: string[];
  greeting: string;
  title: string;
  /** Вступление абзацами: «Направляем предложение для …:», затем «**СЕТАП — …**». */
  intro: string[];
  about: string;
  how: [{ who: string; text: string }, { who: string; text: string }];
  control: SetupIconItem[];
  inspection: { text: string; items: string[] };
  gains: Array<{ title: string; text: string }>;
  prices: SetupPrices;
  extras: { title: string; note: string; items: string[] };
  closing: string;
  signer: SetupSigner;
};

export type ProposalBriefSheet = {
  kind: "brief";
  date: string;
  kicker: string;
  addressBlock: string[];
  greeting: string;
  title: string;
  lead: string;
  cards: Array<{ title: string; text: string; icon: SetupIcon }>;
  inspection: string;
  prices: SetupPrices;
  signer: SetupSigner;
};

export type ProposalColdSheet = {
  kind: "cold";
  date: string;
  kicker: string;
  greeting: string;
  headline: [string, string];
  lead: string;
  bullets: SetupIconItem[];
  offer: { title: string; text: string; badge: string };
  closing: { pdf: string; web: string };
  signer: SetupSigner;
};

export type ProposalSetupSheet = ProposalFullSheet | ProposalBriefSheet | ProposalColdSheet;

export type SetupSheetInput = {
  layout: "full" | "brief" | "cold";
  design: ProposalDesign;
  date: string;
  companyName: string | null;
  addressBlock: string[];
  copy: ProposalSphereCopy;
  individual: ProposalIndividual | null;
  rates: PlanRates;
  /** Пункт и бонус «заморозка» на лето (окно «КП для …», 2026-12-11); false — без них. */
  freeze?: boolean;
};

/** «МАУ "КП "ДК"" → «МАУ «КП «ДК»»»: прямые кавычки ЕГРЮЛ — ёлочками (кавычка после пробела или в начале — открывающая). */
export function guillemets(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch !== '"') {
      out += ch;
      continue;
    }
    const prev = i === 0 ? " " : text[i - 1];
    out += /[\s(«]/.test(prev) ? "«" : "»";
  }
  // ЕГРЮЛ часто теряет закрывающие кавычки («МАУ "КП "ДК"») — дописываем недостающие.
  const missing = (out.match(/«/g)?.length ?? 0) - (out.match(/»/g)?.length ?? 0);
  return missing > 0 ? out + "»".repeat(missing) : out;
}

function objectsWord(count: number, unit: "object" | "point"): string {
  return unit === "object" ? pluralRu(count, "объект", "объекта", "объектов") : pluralRu(count, "точка", "точки", "точек");
}

/** «1–49 объектов», «150 и более объектов»: слово — по последнему числу диапазона. */
function rangeLabel(range: string, unit: "object" | "point"): string {
  if (range.endsWith("и более")) return `${range} ${unit === "object" ? "объектов" : "точек"}`;
  const last = Number(range.split("–").pop());
  return `${range} ${objectsWord(last, unit)}`;
}

function percentLabel(percent: number | null, upto: boolean): string | null {
  if (percent === null) return null;
  return `${upto ? `до${NBSP}` : ""}−${percent}${NBSP}%`;
}

/**
 * Цены листа. С индивидуальными ценами — строки окна; без них — шкала скидки
 * за количество точек по прайсу (1–4 — по прайсу, дальше −5 %, −10 % …).
 */
export function setupPrices(
  design: ProposalDesign,
  individual: ProposalIndividual | null,
  rates: PlanRates,
  companyName: string | null,
  freeze = true,
): SetupPrices {
  if (individual && individual.tiers.length > 0) {
    const plan = comparePlan(design.plan);
    const planName = TIER_NAMES[plan];
    const { tiers, cycle } = individual;
    const current = individual.objects ? individualTierFor(tiers, individual.objects) : null;
    // Зачёркнутая цена (окно «КП для …», 2026-12-11): прайс при N объектах (по умолчанию 150), своя или без неё.
    const mode = individual.compare ?? { kind: "price", objects: SETUP_COMPARE_OBJECTS };
    const compare =
      mode.kind === "price" ? planPointMonthlyRub(rates, plan, COMPARE_CYCLE, mode.objects) : mode.kind === "custom" ? mode.rub : null;
    const tiles = tiers.map((tier, index): SetupTile => {
      // Разница без «до» (владелец, 2026-12-10: «до −54 %» читалось как обещание). Цена не ниже прайса — без зачёркнутой.
      const percent = compare === null ? null : tierDiscountPercent(tier.priceRub, compare);
      return {
        label: rangeLabel(tierRangeLabel(tiers, index, individual.to), "object"),
        old: percent === null || compare === null ? null : rub(compare),
        percent: percentLabel(percent, false),
        price: rub(tier.priceRub),
        current: current?.from === tier.from,
      };
    });
    const objects = individual.objects ?? null;
    let network: string | null = null;
    if (objects) {
      const point = individualTierFor(tiers, objects).priceRub;
      const ours = point * objects;
      const std = planPointMonthlyRub(rates, plan, cycle, objects) * objects;
      const full = rates[plan][cycle] * objects;
      network = `**Ваши ${objects}${NBSP}${objectsWord(objects, "object")} — ${rub(ours)} в месяц** (${objects}${NBSP}×${NBSP}${rub(point)}).`;
      if (std > ours) network += ` По прайсу «${planName}» со скидкой за количество — ${rub(std)}${full > std ? `, без скидки — ${rub(full)}` : ""}.`;
    }
    const company = companyName ? guillemets(companyName) : null;
    const struck = tiles.some((tile) => tile.old);
    const note = individual.note ?? SETUP_PRICES_NOTE;
    return {
      title: company ? `Индивидуальные условия для ${company}` : "Индивидуальные условия для вашей сети",
      note: note || null,
      tiles,
      agreed: individual.agreed === false ? null : company ? `Индивидуально согласовано для ${company}` : "Индивидуально согласовано для вашей сети",
      agreedNote: individual.agreedNote ?? null,
      footnote: !struck
        ? null
        : mode.kind === "price"
          ? `Зачёркнуто — прайс wesetup.ru за объект при ${mode.objects} ${pluralRu(mode.objects, "объекте", "объектах", "объектах")}: «${planName}», оплата за год.`
          : "Зачёркнуто — цена за объект без индивидуальной скидки.",
      network,
      // Пункты «Постоплата» и «заморозка» — галочками окна (2026-12-11).
      terms: [
        individual.postpay === false
          ? null
          : cycle === "month"
            ? "**Постоплата.** Оплата за истекший календарный месяц по количеству подключённых объектов, соразмерно отработанным дням."
            : "**Оплата за год** по количеству подключённых объектов.",
        "**В стоимость входят** техническая поддержка, инструкции и обучающие видео для сотрудников, содействие при масштабировании.",
        freeze ? FREEZE_TERM : null,
      ].filter((term): term is string => term !== null),
      validUntil: design.price.validUntil,
      lowest: rub(Math.min(...tiers.map((tier) => tier.priceRub))),
    };
  }

  // Без индивидуальных цен — шкала прайса выбранного тарифа: 1–4 точки по прайсу, дальше скидка на все точки.
  const plan: PaidTier = design.plan;
  const planName = TIER_NAMES[plan];
  const cycle: BillingCycle = "year";
  const base = rates[plan][cycle];
  const starts = [1, ...POINTS_DISCOUNT_STEPS.map((step) => step.from)];
  const tiles = starts.map((from, index): SetupTile => {
    const next = starts[index + 1];
    const price = planPointMonthlyRub(rates, plan, cycle, from);
    const range = next ? (next - 1 === from ? String(from) : `${from}–${next - 1}`) : `${from} и более`;
    return {
      label: rangeLabel(range, "point"),
      old: price < base ? rub(base) : null,
      percent: percentLabel(tierDiscountPercent(price, base), false),
      price: rub(price),
      current: false,
    };
  });
  return {
    title: `Тариф «${planName}»`,
    note: "цена за точку в месяц при оплате за год",
    tiles,
    agreed: null,
    agreedNote: null,
    footnote: null,
    network: null,
    terms: [
      `**Скидка за количество** — на все точки сети. Помесячно — ${rub(rates[plan].month)} за точку.`,
      "**В стоимость входят** техническая поддержка, инструкции и обучающие видео для сотрудников, содействие при масштабировании.",
      ...(freeze ? [FREEZE_TERM] : []),
    ],
    validUntil: design.price.validUntil,
    lowest: rub(Math.min(...tiles.map((_, index) => planPointMonthlyRub(rates, plan, cycle, starts[index])))),
  };
}

/** «Волков Денис Владимирович» → «Д. В. Волков»; не ФИО из трёх слов — null. */
export function facsimileCaption(name: string): string | null {
  const parts = name.trim().split(/\s+/);
  if (parts.length !== 3) return null;
  return `${parts[1].charAt(0)}.${NBSP}${parts[2].charAt(0)}.${NBSP}${parts[0]}`;
}

/** Подпись: руководитель из реквизитов ROOT; их нет — отправитель КП. */
export function setupSigner(design: ProposalDesign): SetupSigner {
  const head = design.seller.head;
  const company = (design.seller.nameShort || "").trim();
  const name = head?.name?.trim();
  if (name) {
    const post = head.post?.trim() || "Руководитель";
    return {
      regards: "С уважением,",
      name,
      position: [post, company].filter(Boolean).join(" "),
      signature: facsimileCaption(name),
      phone: design.contact.phone?.trim() || SETUP_SALES_PHONE,
      email: SETUP_SALES_EMAIL,
      initials: name
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part.charAt(0))
        .reverse()
        .join(""),
    };
  }
  return {
    regards: "С уважением,",
    name: design.sender.displayName,
    position: design.sender.position,
    signature: null,
    phone: design.contact.phone?.trim() || SETUP_SALES_PHONE,
    email: SETUP_SALES_EMAIL,
    initials: design.sender.initials,
  };
}

function trialDays(): string {
  return `${TRIAL_DAYS}${NBSP}${pluralRu(TRIAL_DAYS, "день", "дня", "дней")}`;
}

const CONTROL: SetupIconItem[] = [
  { icon: "clipboard-check", text: "**Журналы и чек-листы** — заполнение по программе производственного контроля, без просрочек и пропусков." },
  {
    icon: "file-text",
    text: "**Документацию ХАССП** — рабочие инструкции, документированные процедуры, блок-схемы и анализ рисков всегда в актуальном состоянии.",
  },
  { icon: "id-card", text: "**Личные медицинские книжки** — сроки, допуски, контроль без ручных таблиц." },
  { icon: "flask-conical", text: "**План лабораторных исследований** — своевременность и полнота исполнения." },
  {
    icon: "list-checks",
    text: "**Задачи и исполнение** — сотрудники отмечают сделанное с телефона или планшета, руководитель видит, что и где выполнено.",
  },
];

const INSPECTION_ITEMS = [
  "Все журналы производства",
  "Графики и планы",
  "ППК и документацию ХАССП",
  "Договоры и акты выполненных работ подрядчиков",
  "Протоколы лабораторных исследований",
];

function buildFull(input: SetupSheetInput): ProposalFullSheet {
  const { design, individual } = input;
  const company = input.companyName ? guillemets(input.companyName) : null;
  // Без числа объектов: у клиента их будет больше, цены — шкалой наперёд (правки владельца, 2026-12-10).
  // Обращение к компании — своим абзацем, «СЕТАП — …» — следующим (2026-12-11: красная строка у первой строки смотрелась странно).
  const intro = company
    ? [
        `Направляем предложение для ${company}:`,
        "**СЕТАП — Ваш электронный ХАССП.** Полный контроль документации, журналов и проверок — без бумаг, без разрозненных файлов и без риска пропустить срок.",
      ]
    : ["**СЕТАП — Ваш электронный ХАССП.** Полный контроль документации, журналов и проверок — в одной платформе. Без бумаг, без разрозненных файлов, без риска пропустить срок."];
  return {
    kind: "full",
    date: input.date,
    kicker: "Коммерческое предложение",
    addressBlock: input.addressBlock,
    greeting: design.greeting,
    title: "СЕТАП — Ваш электронный ХАССП",
    intro,
    about:
      "Полностью электронная платформа, которая собирает в одном месте всю документацию пищевого производства по **программе производственного контроля** в соответствии с требованиями **ТР ТС, СанПиН и принципами ХАССП**. Это рабочее место, где контроль производства и пищевой безопасности ведётся из одного окна.",
    how: [
      {
        who: "Сотрудник пищеблока",
        text: "Сканирует QR и заполняет нужный журнал с телефона или планшета. Система заносит показатели в журнал с **ФИО ответственного сотрудника и датой**.",
      },
      {
        who: "Технолог, специалист по пищевой безопасности",
        text: "Загружает или разрабатывает на платформе документацию ХАССП. Сотрудники производства получают доступ к необходимым документам, планам и графикам **по QR-коду** с телефона или планшета.",
      },
    ],
    control: CONTROL,
    inspection: {
      text: "Доступ для инспектора открывается **по QR-коду** на каждом объекте. Проверяющий сразу видит:",
      items: INSPECTION_ITEMS,
    },
    gains: [
      {
        title: "Одно место для всей системы пищевой безопасности",
        text: "ППК, журналы, чек-листы и документы ХАССП.",
      },
      {
        title: "Прозрачность",
        text: "Руководитель видит исполнение по каждому объекту в реальном времени.",
      },
      {
        title: "Готовность к проверке",
        text: "Каждый день.",
      },
      {
        title: "Соответствие требованиям",
        text: "ТР ТС, СанПиН и принципы ХАССП заложены в логику платформы.",
      },
    ],
    prices: setupPrices(design, individual, input.rates, input.companyName, input.freeze !== false),
    extras: {
      title: "Дополнительные услуги",
      note: "стоимость по запросу — рассчитаем под ваши объекты",
      items: [
        "Индивидуальные решения для работы с платформой.",
        "Интеграция с 1С, iiko, R-Keeper и другими программами.",
        "Автоматизация: датчики температуры и влажности, датчики включения и выключения, планшеты с установленным ПО.",
      ],
    },
    closing: "**Будем рады сотрудничеству с Вами!**",
    signer: setupSigner(design),
  };
}

function buildBrief(input: SetupSheetInput): ProposalBriefSheet {
  const { design, individual } = input;
  return {
    kind: "brief",
    date: input.date,
    kicker: "Коммерческое предложение",
    addressBlock: input.addressBlock,
    greeting: design.greeting,
    title: "СЕТАП — Ваш электронный ХАССП",
    lead: "Вся документация пищевого производства по программе производственного контроля — в одной платформе, по требованиям **ТР ТС, СанПиН и принципам ХАССП**. Без бумаг и без риска пропустить срок.",
    cards: [
      {
        title: "Журналы и чек-листы",
        text: "Заполнение по QR с телефона — с ФИО ответственного сотрудника и датой.",
        icon: "clipboard-check",
      },
      {
        title: "Документы ХАССП",
        text: "Инструкции, процедуры, блок-схемы, анализ рисков — всегда актуальны.",
        icon: "file-text",
      },
      {
        title: "Медкнижки и лаборатория",
        text: "Сроки ЛМК и план исследований — без ручных таблиц.",
        icon: "id-card",
      },
    ],
    inspection:
      "Инспектор открывает **по QR-коду** журналы, ППК, документацию ХАССП, договоры подрядчиков и протоколы исследований. Руководитель видит исполнение в реальном времени — объекты готовы к проверке каждый день.",
    prices: setupPrices(design, individual, input.rates, input.companyName, input.freeze !== false),
    signer: setupSigner(design),
  };
}

function buildCold(input: SetupSheetInput): ProposalColdSheet {
  const { design, individual } = input;
  const prices = setupPrices(design, individual, input.rates, input.companyName, input.freeze !== false);
  const unit = individual ? "объект" : "точку";
  return {
    kind: "cold",
    date: input.date,
    kicker: "Коммерческое предложение",
    greeting: design.greeting,
    headline: ["Журналы ХАССП и СанПиН —", "без бумаги, во всей сети"],
    lead: "СЕТАП — электронная платформа производственного контроля: журналы, документы ХАССП, медкнижки и проверки в одном окне.",
    bullets: [
      { icon: "smartphone", text: "Сотрудники заполняют журналы **по QR с телефона** — с ФИО и датой." },
      { icon: "qr-code", text: "Инспектор видит всё **по одному QR-коду** — проверка без стресса." },
      { icon: "monitor-check", text: "Руководитель видит исполнение **по каждому объекту** в реальном времени." },
    ],
    offer: {
      title: `${individual ? "Для вашей сети" : "Для сетей"} — от ${prices.lowest} за ${unit} в месяц`,
      text: `Поддержка, инструкции и обучение сотрудников включены.${input.freeze === false ? "" : ` ${SUMMER_FREEZE_TERM}.`}`,
      badge: `${trialDays()} бесплатно`,
    },
    closing: {
      pdf: "Ответьте на письмо или отсканируйте QR — покажем платформу и поможем подключить первый объект.",
      web: "Ответьте на письмо или нажмите кнопку — покажем платформу и поможем подключить первый объект.",
    },
    signer: setupSigner(design),
  };
}

export function buildSetupSheet(input: SetupSheetInput): ProposalSetupSheet {
  if (input.layout === "full") return buildFull(input);
  if (input.layout === "brief") return buildBrief(input);
  return buildCold(input);
}
