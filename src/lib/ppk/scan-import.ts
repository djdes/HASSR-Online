/**
 * Импорт готовой «Программы производственного контроля» из сканов
 * (2026-12-05, spec `docs/superpowers/specs/2026-12-05-ppk-scan-import-design.md`).
 *
 * Контракт с воркером ИИ-диспетчера: задание `wesetup_ppk_import` — ссылки на
 * 1–6 страниц скана и короткая инструкция пачки; системный промпт со схемой
 * ответа лежит у воркера в `dispatcher/prompts/ppk-import-system.md` (тест
 * сверяет, что каждый ключ разбора в нём упомянут).
 *
 * Здесь — разбор ответа модели (устойчивый: обёртки, мусор, неверные типы,
 * длины), слияние пачек страниц и текст задания пачки. Чистый модуль: без БД,
 * Node и React.
 */
import { extractJsonValue, normalizeVisionDate } from "@/lib/ai-vision/parse";
import { PRP_TABLES, PRP_TABLE_LIMIT, type PrpTableBlock } from "./prp-tables";
import { PPK_PRODUCT_CATEGORIES, type ProductCategory, type ProductionInfoData } from "./records";

export const SCAN_IMPORT_JOB_TYPE = "wesetup_ppk_import";
/** Больше страниц за один импорт не берём: 15 заданий по 4 страницы. */
export const SCAN_MAX_PAGES = 60;
/** Uploads a minute per person: one request per photo, so above the page limit. */
export const SCAN_UPLOADS_PER_MINUTE = SCAN_MAX_PAGES + 20;
/** Страниц в одном задании воркеру (воркер принимает до 6). */
export const SCAN_BATCH_PAGES = 4;

/** Разделы ответа модели в порядке структуры ППК. */
export const SCAN_SECTION_KEYS = [
  "contracts",
  "productionInfo",
  "products",
  "norms",
  "haccpPrinciples",
  "terms",
  "policy",
  "teamRegulation",
  "teamLeader",
  "team",
  "flowcharts",
  "hazards",
  "ccpMethod",
  "controlPoints",
  "prpInfections",
  "prpDisinfection",
  "prpEmergencies",
  "prpMedical",
  "lab",
  "pest",
  "flowSchedule",
] as const;
export type ScanSectionKey = (typeof SCAN_SECTION_KEYS)[number];

export function isScanSectionKey(value: unknown): value is ScanSectionKey {
  return typeof value === "string" && (SCAN_SECTION_KEYS as readonly string[]).includes(value);
}

/** Текстовые разделы: строка, которая склеивается из фрагментов страниц. */
export const SCAN_TEXT_KEYS = ["haccpPrinciples", "terms", "policy", "teamRegulation", "teamLeader", "ccpMethod", "flowSchedule"] as const;
export type ScanTextKey = (typeof SCAN_TEXT_KEYS)[number];

/** Таблицы ПОПМ: ключ ответа → блок записи. */
export const SCAN_PRP_KEYS = {
  prpInfections: "prp-infections",
  prpDisinfection: "prp-disinfection",
  prpEmergencies: "prp-emergencies",
  prpMedical: "prp-medical",
} as const satisfies Record<string, PrpTableBlock>;
export type ScanPrpKey = keyof typeof SCAN_PRP_KEYS;

export type ScanContract = { title: string; counterparty: string; number: string; date: string | null; validUntil: string | null };
export type ScanProduct = {
  name: string;
  category: ProductCategory;
  composition: string;
  storage: string;
  shelfLife: string;
  usage: string;
  packaging: string;
  indicators: { name: string; norm: string }[];
};
export type ScanTeamRole = "leader" | "deputy" | "member" | "secretary";
export type ScanTeamMember = { name: string; position: string; role: ScanTeamRole; duties: string };
export type ScanFlowchart = { title: string; steps: { label: string; ccp: string | null }[] };
export type ScanScore = 1 | 2 | 3 | 4;
export type ScanHazard = {
  step: string;
  hazard: string;
  type: "bio" | "chem" | "phys" | "allergen";
  probability: ScanScore | null;
  severity: ScanScore | null;
  measures: string;
};
export type ScanControlPoint = {
  number: string;
  kind: "ccp" | "oprp" | "prp";
  step: string;
  hazard: string;
  limits: string;
  monitoring: string;
  frequency: string;
  responsible: string;
  corrective: string;
  limitMin: number | null;
  limitMax: number | null;
  unit: string;
};
export type ScanLabItem = {
  object: "product" | "swabs" | "water" | "air" | "other";
  subject: string;
  indicator: string;
  everyMonths: number | null;
  laboratory: string;
  lastDate: string | null;
};
export type ScanPestItem = {
  kind: "disinsection" | "deratization" | "disinfection";
  object: string;
  frequency: string;
  contractor: string;
  lastDate: string | null;
  nextDate: string | null;
};
export type ScanPrpRow = Record<string, string>;

export type ScanSections = {
  contracts: ScanContract[];
  productionInfo: ProductionInfoData;
  products: ScanProduct[];
  norms: string[];
  team: ScanTeamMember[];
  flowcharts: ScanFlowchart[];
  hazards: ScanHazard[];
  controlPoints: ScanControlPoint[];
  lab: ScanLabItem[];
  pest: ScanPestItem[];
} & Record<ScanTextKey, string> &
  Record<ScanPrpKey, ScanPrpRow[]>;

export type ScanExtraction = {
  /** Раздел, которым заканчивается последняя страница пачки (для следующей пачки). */
  lastSection: ScanSectionKey | null;
  sections: ScanSections;
};

const PRODUCTION_INFO_LIMITS: Record<keyof ProductionInfoData, number> = {
  activity: 300,
  workingHours: 200,
  seats: 100,
  capacity: 200,
  area: 100,
  waterSupply: 300,
  sewage: 300,
  ventilation: 300,
  heating: 300,
  serviceForm: 300,
  extra: 4000,
};
const TEXT_LIMITS: Record<ScanTextKey, number> = {
  haccpPrinciples: 30000,
  terms: 30000,
  policy: 12000,
  teamRegulation: 30000,
  teamLeader: 30000,
  ccpMethod: 30000,
  flowSchedule: 30000,
};
const LIST_LIMITS = {
  contracts: 200,
  products: 300,
  norms: 100,
  team: 30,
  flowcharts: 50,
  hazards: 300,
  controlPoints: 200,
  lab: 100,
  pest: 100,
} as const;
const FLOWCHART_STEPS_MAX = 150;

/** Все ключи ответа, которые читает разбор (сверяются с системным промптом воркера). */
export const SCAN_FIELD_KEYS: string[] = [
  "lastSection",
  "sections",
  ...SCAN_SECTION_KEYS,
  "title", "counterparty", "number", "date", "validUntil",
  ...Object.keys(PRODUCTION_INFO_LIMITS),
  "name", "category", "composition", "storage", "shelfLife", "usage", "packaging", "indicators", "norm",
  "position", "role", "duties",
  "steps", "label", "ccp",
  "step", "hazard", "type", "probability", "severity", "measures",
  "kind", "limits", "monitoring", "frequency", "responsible", "corrective", "limitMin", "limitMax", "unit",
  ...new Set(Object.values(PRP_TABLES).flatMap((columns) => columns.map((column) => column.key))),
  "object", "subject", "indicator", "everyMonths", "laboratory", "lastDate", "nextDate",
  "contractor",
].filter((key, index, all) => all.indexOf(key) === index);

const PLACEHOLDERS = new Set(["null", "undefined", "none", "n/a", "-", "—", "–", "...", "…"]);

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

/** Однострочное поле: пробелы схлопнуты, заглушки — пусто, обрезано до max. */
function line(value: unknown, max: number): string {
  const text = asText(value).replace(/\s+/g, " ").trim();
  if (!text || PLACEHOLDERS.has(text.toLowerCase())) return "";
  return text.slice(0, max).trim();
}

/** Многострочное поле: переводы строк сохранены, лишние пустые строки убраны. */
function block(value: unknown, max: number): string {
  const text = asText(value)
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((row) => row.replace(/[ \t]+/g, " ").trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!text || PLACEHOLDERS.has(text.toLowerCase())) return "";
  return text.slice(0, max).trim();
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  const text = asText(value).trim().toLowerCase();
  return (allowed as readonly string[]).includes(text) ? (text as T) : fallback;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = asText(value).replace(",", ".").trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return null;
  return Number(text);
}

function score(value: unknown): ScanScore | null {
  const n = toNumber(value);
  return n === 1 || n === 2 || n === 3 || n === 4 ? n : null;
}

function date(value: unknown): string | null {
  return normalizeVisionDate(value) || null;
}

function records(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item));
}

function parseContract(raw: Record<string, unknown>): ScanContract | null {
  const title = line(raw.title, 300);
  if (!title) return null;
  return { title, counterparty: line(raw.counterparty, 300), number: line(raw.number, 100), date: date(raw.date), validUntil: date(raw.validUntil) };
}

function parseProduct(raw: Record<string, unknown>): ScanProduct | null {
  const name = line(raw.name, 200);
  if (!name) return null;
  return {
    name,
    category: oneOf(raw.category, PPK_PRODUCT_CATEGORIES, "ready-meals"),
    composition: block(raw.composition, 4000),
    storage: line(raw.storage, 200),
    shelfLife: line(raw.shelfLife, 200),
    usage: line(raw.usage, 200),
    packaging: line(raw.packaging, 200),
    indicators: records(raw.indicators)
      .map((item) => ({ name: line(item.name, 200), norm: line(item.norm, 200) }))
      .filter((item) => item.name)
      .slice(0, 30),
  };
}

function parseTeamMember(raw: Record<string, unknown>): ScanTeamMember | null {
  const name = line(raw.name, 200);
  if (!name) return null;
  return { name, position: line(raw.position, 200), role: oneOf(raw.role, ["leader", "deputy", "member", "secretary"] as const, "member"), duties: block(raw.duties, 4000) };
}

function parseFlowchart(raw: Record<string, unknown>): ScanFlowchart | null {
  const steps = records(raw.steps)
    .map((step) => ({ label: line(step.label, 120), ccp: line(step.ccp, 20) || null }))
    .filter((step) => step.label)
    .slice(0, FLOWCHART_STEPS_MAX);
  if (steps.length === 0) return null;
  return { title: line(raw.title, 120), steps };
}

function parseHazard(raw: Record<string, unknown>): ScanHazard | null {
  const hazard = line(raw.hazard, 200);
  if (!hazard) return null;
  return {
    step: line(raw.step, 200),
    hazard,
    type: oneOf(raw.type, ["bio", "chem", "phys", "allergen"] as const, "bio"),
    probability: score(raw.probability),
    severity: score(raw.severity),
    measures: block(raw.measures, 4000),
  };
}

function parseControlPoint(raw: Record<string, unknown>): ScanControlPoint | null {
  const point: ScanControlPoint = {
    number: line(raw.number, 20),
    kind: oneOf(raw.kind, ["ccp", "oprp", "prp"] as const, "ccp"),
    step: line(raw.step, 200),
    hazard: line(raw.hazard, 200),
    limits: block(raw.limits, 4000),
    monitoring: block(raw.monitoring, 4000),
    frequency: line(raw.frequency, 200),
    responsible: line(raw.responsible, 200),
    corrective: block(raw.corrective, 4000),
    limitMin: toNumber(raw.limitMin),
    limitMax: toNumber(raw.limitMax),
    unit: line(raw.unit, 16),
  };
  if (!point.number && !point.step && !point.hazard && !point.limits) return null;
  if (point.limitMin !== null && point.limitMax !== null && point.limitMin > point.limitMax) {
    point.limitMin = null;
    point.limitMax = null;
  }
  return point;
}

function parseLab(raw: Record<string, unknown>): ScanLabItem | null {
  const subject = line(raw.subject, 200);
  if (!subject) return null;
  const months = toNumber(raw.everyMonths);
  return {
    object: oneOf(raw.object, ["product", "swabs", "water", "air", "other"] as const, "other"),
    subject,
    indicator: line(raw.indicator, 300),
    everyMonths: months !== null && Number.isInteger(months) && months >= 1 && months <= 24 ? months : null,
    laboratory: line(raw.laboratory, 200),
    lastDate: date(raw.lastDate),
  };
}

function parsePest(raw: Record<string, unknown>): ScanPestItem | null {
  const object = line(raw.object, 200);
  if (!object) return null;
  return {
    kind: oneOf(raw.kind, ["disinsection", "deratization", "disinfection"] as const, "disinfection"),
    object,
    frequency: line(raw.frequency, 100),
    contractor: line(raw.contractor, 200),
    lastDate: date(raw.lastDate),
    nextDate: date(raw.nextDate),
  };
}

function parsePrpRow(key: ScanPrpKey, raw: Record<string, unknown>): ScanPrpRow | null {
  const columns = PRP_TABLES[SCAN_PRP_KEYS[key]];
  const row = Object.fromEntries(columns.map((column) => [column.key, column.multiline ? block(raw[column.key], column.max) : line(raw[column.key], column.max)]));
  return row[columns[0].key] ? row : null;
}

function parseList<T>(value: unknown, parse: (raw: Record<string, unknown>) => T | null, max: number): T[] {
  return records(value)
    .map(parse)
    .filter((item): item is T => item !== null)
    .slice(0, max);
}

function emptyProductionInfo(): ProductionInfoData {
  return Object.fromEntries(Object.keys(PRODUCTION_INFO_LIMITS).map((key) => [key, ""])) as ProductionInfoData;
}

/** Пустой результат: все списки пустые, тексты и сведения — пустые строки. */
export function emptyScanExtraction(): ScanExtraction {
  return {
    lastSection: null,
    sections: {
      contracts: [],
      productionInfo: emptyProductionInfo(),
      products: [],
      norms: [],
      team: [],
      flowcharts: [],
      hazards: [],
      controlPoints: [],
      lab: [],
      pest: [],
      ...(Object.fromEntries(SCAN_TEXT_KEYS.map((key) => [key, ""])) as Record<ScanTextKey, string>),
      ...(Object.fromEntries(Object.keys(SCAN_PRP_KEYS).map((key) => [key, []])) as unknown as Record<ScanPrpKey, ScanPrpRow[]>),
    },
  };
}

function sectionsOf(value: unknown): { lastSection: unknown; sections: Record<string, unknown> } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const sections = (value as { sections?: unknown }).sections;
  if (!sections || typeof sections !== "object" || Array.isArray(sections)) return null;
  return { lastSection: (value as { lastSection?: unknown }).lastSection, sections: sections as Record<string, unknown> };
}

/**
 * Ответ воркера → проверенный результат пачки. Нет JSON-объекта с `sections` —
 * `Error("scan_reply_invalid")`: пачку стоит распознать ещё раз.
 */
export function parseScanReply(text: string): ScanExtraction {
  const found = extractJsonValue(text, sectionsOf);
  if (!found) throw new Error("scan_reply_invalid");
  const raw = found.sections;
  const out = emptyScanExtraction();
  const s = out.sections;
  out.lastSection = isScanSectionKey(found.lastSection) ? found.lastSection : null;

  s.contracts = parseList(raw.contracts, parseContract, LIST_LIMITS.contracts);
  const info = raw.productionInfo && typeof raw.productionInfo === "object" ? (raw.productionInfo as Record<string, unknown>) : {};
  for (const [key, max] of Object.entries(PRODUCTION_INFO_LIMITS) as [keyof ProductionInfoData, number][]) {
    s.productionInfo[key] = key === "extra" ? block(info[key], max) : line(info[key], max);
  }
  s.products = parseList(raw.products, parseProduct, LIST_LIMITS.products);
  s.norms = (Array.isArray(raw.norms) ? raw.norms : [])
    .map((item) => line(typeof item === "object" && item ? (item as { title?: unknown }).title : item, 300))
    // Название документа без единой буквы — мусор распознавания («5», «—»).
    .filter((title) => /\p{L}/u.test(title))
    .slice(0, LIST_LIMITS.norms);
  for (const key of SCAN_TEXT_KEYS) s[key] = block(raw[key], TEXT_LIMITS[key]);
  s.team = parseList(raw.team, parseTeamMember, LIST_LIMITS.team);
  s.flowcharts = parseList(raw.flowcharts, parseFlowchart, LIST_LIMITS.flowcharts);
  s.hazards = parseList(raw.hazards, parseHazard, LIST_LIMITS.hazards);
  s.controlPoints = parseList(raw.controlPoints, parseControlPoint, LIST_LIMITS.controlPoints);
  for (const key of Object.keys(SCAN_PRP_KEYS) as ScanPrpKey[]) {
    s[key] = parseList(raw[key], (row) => parsePrpRow(key, row), PRP_TABLE_LIMIT);
  }
  s.lab = parseList(raw.lab, parseLab, LIST_LIMITS.lab);
  s.pest = parseList(raw.pest, parsePest, LIST_LIMITS.pest);
  return out;
}

/** Ключ сравнения строк: без регистра, «ё» = «е», пробелы схлопнуты. */
export function scanKey(...parts: string[]): string {
  return parts
    .join(" | ")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\s+/g, " ")
    .trim();
}

/** Rows repeated where a table crosses into the next batch (a split row, a repeated header row). */
const BOUNDARY_OVERLAP_MAX = 3;

/** Whole row as a comparison key: two rows are the same only if every column matches. */
function rowKey(row: unknown): string {
  return scanKey(JSON.stringify(row));
}

/**
 * Table rows of the next batch appended in order. Only the rows that repeat
 * the end of the previous batch at the start of this one are dropped;
 * different rows with the same first column (two lab indicators for the same
 * swabs, a step repeated in a flowchart) stay.
 */
function appendRows<T>(target: T[], items: T[], max: number): T[] {
  const limit = Math.min(BOUNDARY_OVERLAP_MAX, target.length, items.length);
  let overlap = 0;
  for (let k = limit; k > 0; k -= 1) {
    const tail = target.slice(target.length - k).map(rowKey);
    const head = items.slice(0, k).map(rowKey);
    if (tail.every((key, index) => key === head[index])) {
      overlap = k;
      break;
    }
  }
  return [...target, ...items.slice(overlap)].slice(0, max);
}

/** Entity lists (dishes, people, documents): one entry per name across the whole program. */
function mergeList<T>(target: T[], items: T[], key: (item: T) => string, max: number): T[] {
  const seen = new Set(target.map(key));
  const out = [...target];
  for (const item of items) {
    const k = key(item);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out.slice(0, max);
}

/**
 * Пачки страниц (по порядку) → один результат: тексты склеиваются через
 * пустую строку; продукция, состав группы и документы — без повторов по
 * названию; строки таблиц — подряд, без строк, повторённых на стыке пачек;
 * сведения о производстве — первое непустое значение каждого поля;
 * блок-схема с тем же названием продолжается этапами следующей пачки.
 */
export function mergeScanExtractions(parts: ScanExtraction[]): ScanExtraction {
  const out = emptyScanExtraction();
  const s = out.sections;
  for (const part of parts) {
    const p = part.sections;
    s.contracts = appendRows(s.contracts, p.contracts, LIST_LIMITS.contracts);
    for (const key of Object.keys(PRODUCTION_INFO_LIMITS) as (keyof ProductionInfoData)[]) {
      if (!s.productionInfo[key] && p.productionInfo[key]) s.productionInfo[key] = p.productionInfo[key];
    }
    s.products = mergeList(s.products, p.products, (item) => scanKey(item.name), LIST_LIMITS.products);
    s.norms = mergeList(s.norms, p.norms, (title) => scanKey(title), LIST_LIMITS.norms);
    for (const key of SCAN_TEXT_KEYS) {
      if (p[key]) s[key] = (s[key] ? `${s[key]}\n\n${p[key]}` : p[key]).slice(0, TEXT_LIMITS[key]);
    }
    s.team = mergeList(s.team, p.team, (member) => scanKey(member.name), LIST_LIMITS.team);
    for (const chart of p.flowcharts) {
      const same = s.flowcharts.find((existing) => scanKey(existing.title) === scanKey(chart.title));
      if (same) same.steps = appendRows(same.steps, chart.steps, FLOWCHART_STEPS_MAX);
      else if (s.flowcharts.length < LIST_LIMITS.flowcharts) s.flowcharts.push({ title: chart.title, steps: [...chart.steps] });
    }
    s.hazards = appendRows(s.hazards, p.hazards, LIST_LIMITS.hazards);
    s.controlPoints = appendRows(s.controlPoints, p.controlPoints, LIST_LIMITS.controlPoints);
    for (const key of Object.keys(SCAN_PRP_KEYS) as ScanPrpKey[]) {
      s[key] = appendRows(s[key], p[key], PRP_TABLE_LIMIT);
    }
    s.lab = appendRows(s.lab, p.lab, LIST_LIMITS.lab);
    s.pest = appendRows(s.pest, p.pest, LIST_LIMITS.pest);
    if (part.lastSection) out.lastSection = part.lastSection;
  }
  return out;
}

/** Пачки страниц по SCAN_BATCH_PAGES: индексы с 0, `to` включительно. */
export function planScanBatches(pageCount: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (let from = 0; from < pageCount; from += SCAN_BATCH_PAGES) {
    out.push({ from, to: Math.min(pageCount, from + SCAN_BATCH_PAGES) - 1 });
  }
  return out;
}

/**
 * Текст задания пачки: заголовок как у `wesetup_vision_extract` (строки
 * `image_url:` до `---`), после — короткая инструкция с номерами страниц и
 * разделом, которым закончилась предыдущая пачка. Схема ответа — в
 * системном промпте воркера.
 */
export function buildScanJobText(input: {
  imageUrls: string[];
  pageFrom: number;
  pageTo: number;
  totalPages: number;
  previousSection: ScanSectionKey | null;
}): string {
  const pages =
    input.pageFrom === input.pageTo
      ? `страница ${input.pageFrom + 1} из ${input.totalPages}`
      : `страницы ${input.pageFrom + 1}–${input.pageTo + 1} из ${input.totalPages}`;
  return [
    `type: ${SCAN_IMPORT_JOB_TYPE}`,
    ...input.imageUrls.map((url) => `image_url: ${url}`),
    "---",
    "Распознай страницы скана готовой «Программы производственного контроля» и разложи их содержимое по разделам.",
    `На снимках — ${pages} скана, по порядку.`,
    `previousSection: ${input.previousSection ?? "none"}`,
    "Если первая страница начинается без заголовка раздела, это продолжение раздела previousSection с предыдущих страниц.",
    "Ответь строго одним JSON по схеме из системных инструкций, без пояснений.",
  ].join("\n");
}
