/**
 * Импорт ППК из сканов (2026-12-05): распознанное → записи блоков ППК и
 * предпросмотр для окна импорта. Привязки: нормативы — к каталогу по коду
 * документа, люди — к сотрудникам области по Ф. И. О., ККТ — к опасным
 * факторам по этапу и названию. Все строки проходят схемы `records.ts`.
 *
 * Чистый модуль: без БД, Node и React.
 */
import { edgeAnchors } from "./diagram";
import { nextControlNumber } from "./haccp";
import { NORM_CATALOG } from "./norm-catalog";
import {
  PPK_RECORD_SCHEMAS,
  type ControlPointData,
  type DiagramData,
  type DiagramEdge,
  type DiagramNode,
  type HazardData,
  type PpkRecordBlock,
} from "./records";
import {
  SCAN_PRP_KEYS,
  SCAN_SECTION_KEYS,
  SCAN_TEXT_KEYS,
  scanKey,
  type ScanExtraction,
  type ScanPrpKey,
  type ScanSectionKey,
  type ScanTextKey,
} from "./scan-import";
import type { PpkItemId } from "./structure";

export const SCAN_SECTION_BLOCK: Record<ScanSectionKey, PpkRecordBlock> = {
  contracts: "contracts",
  productionInfo: "production-info",
  products: "products",
  norms: "norms",
  haccpPrinciples: "text-haccp-principles",
  terms: "text-terms",
  policy: "policy",
  teamRegulation: "text-team-regulation",
  teamLeader: "text-team-leader",
  team: "team",
  flowcharts: "flowchart",
  hazards: "hazards",
  ccpMethod: "text-ccp-method",
  controlPoints: "control-points",
  prpInfections: "prp-infections",
  prpDisinfection: "prp-disinfection",
  prpEmergencies: "prp-emergencies",
  prpMedical: "prp-medical",
  lab: "lab-plan",
  pest: "pest-plan",
  flowSchedule: "text-flow-schedule",
};

/** Пункт структуры ППК раздела; план дезинсекции — блок без своего пункта. */
export const SCAN_SECTION_ITEM: Record<ScanSectionKey, PpkItemId | null> = {
  contracts: "1-3",
  productionInfo: "1-4",
  products: "1-5",
  norms: "1-7",
  haccpPrinciples: "1-8",
  terms: "1-9",
  policy: "2-1",
  teamRegulation: "2-2",
  teamLeader: "2-3",
  team: "2-4",
  flowcharts: "2-5",
  hazards: "2-6",
  ccpMethod: "2-9",
  controlPoints: "2-10",
  prpInfections: "3-1",
  prpDisinfection: "3-2",
  prpEmergencies: "3-3",
  prpMedical: "3-4",
  lab: "3-6",
  pest: null,
  flowSchedule: "app-3",
};

/**
 * Код документа каталога: по нему узнаём документ в перечне скана, как бы
 * ни было записано название. Без кода документ не найдётся (тест сверяет каталог).
 */
export const SCAN_NORM_CODES: Record<string, string> = {
  "fz-52": "52-фз",
  "fz-29": "29-фз",
  "trts-021": "021/2011",
  "trts-022": "022/2011",
  "trts-033": "033/2013",
  "trts-034": "034/2013",
  "trts-040": "040/2016",
  "trts-024": "024/2011",
  "sanpin-4282": "4282-26",
  "sp-1058": "1058-01",
  "sanpin-3686": "3686-21",
  "sanpin-3685": "3685-21",
  "gost-51705": "51705.1",
  "order-29n": "29н",
  "sanpin-3678": "3678-20",
  "sanpin-3684": "3684-21",
  "sp-3648": "3648-20",
};

/** Для сравнения кодов: без регистра и пробелов, «ё» = «е». */
function compact(text: string): string {
  return text.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, "");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

const NORM_MATCHERS = Object.entries(SCAN_NORM_CODES).map(([id, code]) => ({
  id,
  // Код не должен быть хвостом другого номера: «52-ФЗ» не найдётся в «152-ФЗ».
  re: new RegExp(`(?<!\\d)${escapeRegExp(code)}(?!\\d)`, "u"),
}));

/** Названия документов из скана → id каталога (по коду) и свои документы. */
export function matchNormIds(titles: string[]): { selected: string[]; custom: { title: string }[] } {
  const selected: string[] = [];
  const custom: { title: string }[] = [];
  for (const title of titles) {
    const text = compact(title);
    const found = NORM_MATCHERS.find((matcher) => matcher.re.test(text));
    if (found) {
      if (!selected.includes(found.id)) selected.push(found.id);
    } else if (!custom.some((item) => compact(item.title) === text)) {
      custom.push({ title });
    }
  }
  return { selected: selected.slice(0, 50), custom: custom.slice(0, 50) };
}

function nameParts(name: string): { words: string[]; initials: string[] } {
  const tokens = name
    .toLowerCase()
    .replace(/ё/g, "е")
    .split(/[^\p{L}]+/u)
    .filter(Boolean);
  return { words: tokens.filter((token) => token.length > 1), initials: tokens.filter((token) => token.length === 1) };
}

function sameName(scan: { words: string[]; initials: string[] }, person: string): boolean {
  const rest = [...nameParts(person).words];
  for (const word of scan.words) {
    const index = rest.indexOf(word);
    if (index < 0) return false;
    rest.splice(index, 1);
  }
  for (const initial of scan.initials) {
    const index = rest.findIndex((word) => word.startsWith(initial));
    if (index < 0) return false;
    rest.splice(index, 1);
  }
  return true;
}

/**
 * Ф. И. О. из скана → id сотрудника: полное имя, «Фамилия И. О.» или
 * «И. О. Фамилия». Нужна хотя бы фамилия; совпало несколько — null.
 */
export function matchStaffName(name: string, staff: { id: string; name: string }[]): string | null {
  const scan = nameParts(name);
  if (scan.words.length === 0) return null;
  const found = staff.filter((person) => sameName(scan, person.name));
  return found.length === 1 ? found[0].id : null;
}

const STEP_GAP = 96;
const STEPS_PER_COLUMN = 40;

/** Этапы → блок-схема как у типовой: сверху вниз, связи по порядку; после 40 этапов — новый столбец. */
export function flowchartFromSteps(title: string, steps: { label: string; ccp: string | null }[]): DiagramData {
  const nodes: DiagramNode[] = steps.slice(0, 150).map((step, i) => ({
    id: `s${i + 1}`,
    x: 360 + Math.floor(i / STEPS_PER_COLUMN) * 320,
    y: 40 + (i % STEPS_PER_COLUMN) * STEP_GAP,
    w: 240,
    h: 56,
    label: step.label,
    kind: "step",
    ccp: step.ccp,
    areaId: null,
  }));
  const edges: DiagramEdge[] = [];
  for (let i = 0; i + 1 < nodes.length; i++) {
    const [a, b] = edgeAnchors(nodes[i], nodes[i + 1]);
    edges.push({ id: `e${i + 1}`, from: nodes[i].id, to: nodes[i + 1].id, points: [a, b], flow: null, label: "" });
  }
  return { title, nodes, edges };
}

type HazardRow = { id: string; data: Pick<HazardData, "step" | "hazard"> };

/** Опасный фактор по этапу и названию, иначе — по одному названию (если такой один). */
function findHazard(rows: HazardRow[], step: string, name: string): string | null {
  if (!name) return null;
  const exact = rows.find((row) => scanKey(row.data.step, row.data.hazard) === scanKey(step, name));
  if (exact) return exact.id;
  const byName = rows.filter((row) => scanKey(row.data.hazard) === scanKey(name));
  return byName.length === 1 ? byName[0].id : null;
}

/**
 * Опасные факторы заменили — ссылки оставшихся ККТ переносятся на новый
 * фактор с тем же этапом и названием; без совпадения — null.
 */
export function remapHazardRefs<T extends Pick<ControlPointData, "hazardId">>(points: T[], oldHazards: HazardRow[], newHazards: HazardRow[]): T[] {
  const old = new Map(oldHazards.map((row) => [row.id, row.data]));
  return points.map((point) => {
    const was = point.hazardId ? old.get(point.hazardId) : undefined;
    if (!was) return point;
    return { ...point, hazardId: findHazard(newHazards, was.step, was.hazard) };
  });
}

const SCAN_HAZARD_REF = /^scan-hazard-(\d+)$/;

/**
 * Hazard links of control points at write time. `created` — the hazards were
 * replaced by the import: temporary refs (`scanHazardRef(i)`) become the id of
 * the i-th created hazard, links to the deleted hazards move by text
 * (`remapHazardRefs`). `null` — hazards stay: temporary refs are dropped.
 */
export function linkScanHazards<T extends Pick<ControlPointData, "hazardId">>(
  points: T[],
  created: { ids: string[]; oldHazards: HazardRow[]; newHazards: HazardRow[] } | null,
): T[] {
  const mapped = points.map((point) => {
    const ref = SCAN_HAZARD_REF.exec(point.hazardId ?? "");
    if (!ref) return point;
    return { ...point, hazardId: created ? (created.ids[Number(ref[1])] ?? null) : null };
  });
  return created ? remapHazardRefs(mapped, created.oldHazards, created.newHazards) : mapped;
}

export type ScanApplyContext = {
  /** Сотрудники области ППК (для группы ХАССП и ответственных ККТ). */
  staff: { id: string; name: string }[];
  /** Опасные факторы, уже записанные в области. */
  existingHazards: { id: string; data: HazardData }[];
};

export type ScanSectionRows = {
  /** Данные записей блока, прошедшие схему. */
  rows: Record<string, unknown>[];
  /** Люди из скана, не найденные среди сотрудников. */
  unmatched: string[];
  /** Строк, где пустое в скане поле заполнено значением по умолчанию (оценка риска, периодичность). */
  estimated: number;
};

/** Временный id опасного фактора импорта: при записи заменяется id созданной записи. */
export function scanHazardRef(index: number): string {
  return `scan-hazard-${index}`;
}

const DEFAULT_SCORE = 2;
const DEFAULT_LAB_MONTHS = 12;
const NO_ANSWERS = { q1: null, q2: null, q3: null, q4: null };

/**
 * Распознанное → записи блоков по разделам. `hazardsFromScan` — опасные
 * факторы импорта тоже записываются: ККТ ссылаются на них временными id
 * (`scanHazardRef`), иначе — только на уже существующие факторы.
 */
export function buildScanRows(
  extraction: ScanExtraction,
  ctx: ScanApplyContext,
  options: { hazardsFromScan?: boolean } = {},
): Record<ScanSectionKey, ScanSectionRows> {
  const s = extraction.sections;
  const out = Object.fromEntries(SCAN_SECTION_KEYS.map((key) => [key, { rows: [], unmatched: [], estimated: 0 }])) as unknown as Record<
    ScanSectionKey,
    ScanSectionRows
  >;
  const put = (key: ScanSectionKey, row: Record<string, unknown>) => {
    if (PPK_RECORD_SCHEMAS[SCAN_SECTION_BLOCK[key]].safeParse(row).success) out[key].rows.push(row);
  };

  for (const c of s.contracts) put("contracts", { ...c, visibleToInspector: false });
  if (Object.values(s.productionInfo).some(Boolean)) put("productionInfo", { ...s.productionInfo });
  for (const p of s.products) put("products", { ...p, indicators: p.indicators.map((i) => ({ ...i })) });
  if (s.norms.length > 0) put("norms", matchNormIds(s.norms));
  for (const key of SCAN_TEXT_KEYS as readonly ScanTextKey[]) {
    if (!s[key]) continue;
    put(key, key === "policy" ? { text: s[key], approvedById: null, approvedAt: null } : { text: s[key] });
  }

  let leader = false;
  const inTeam = new Set<string>();
  for (const member of s.team) {
    const userId = matchStaffName(member.name, ctx.staff);
    if (!userId) {
      out.team.unmatched.push(member.name);
      continue;
    }
    if (inTeam.has(userId)) continue;
    inTeam.add(userId);
    // Руководитель группы — один: следующие «руководители» становятся членами группы.
    const role = member.role === "leader" && leader ? "member" : member.role;
    if (role === "leader") leader = true;
    put("team", { userId, role, duties: member.duties });
  }

  for (const chart of s.flowcharts) put("flowcharts", flowchartFromSteps(chart.title, chart.steps));

  const scanHazards: HazardRow[] = [];
  s.hazards.forEach((h) => {
    if (h.probability === null || h.severity === null) out.hazards.estimated += 1;
    const row = {
      // Этап в скане не указан — фактор общий для всех этапов (поле обязательное).
      step: h.step || "Все этапы",
      hazard: h.hazard,
      type: h.type,
      probability: h.probability ?? DEFAULT_SCORE,
      severity: h.severity ?? DEFAULT_SCORE,
      measures: h.measures,
    };
    const before = out.hazards.rows.length;
    put("hazards", row);
    if (out.hazards.rows.length > before) scanHazards.push({ id: scanHazardRef(before), data: row });
  });

  const numbers = s.controlPoints.map((point) => point.number).filter(Boolean);
  for (const point of s.controlPoints) {
    let number = point.number;
    if (!number && point.kind !== "prp") {
      number = nextControlNumber(numbers, point.kind);
      numbers.push(number);
    }
    const hazardId =
      (options.hazardsFromScan !== false ? findHazard(scanHazards, point.step, point.hazard) : null) ??
      findHazard(ctx.existingHazards, point.step, point.hazard);
    const responsibleId = point.responsible ? matchStaffName(point.responsible, ctx.staff) : null;
    // Ответственного нет среди сотрудников — не теряем его: пишем в мониторинг.
    const monitoring =
      point.responsible && !responsibleId
        ? [point.monitoring, `Ответственный: ${point.responsible}`].filter(Boolean).join("\n").slice(0, 4000)
        : point.monitoring;
    put("controlPoints", {
      hazardId,
      kind: point.kind,
      answers: { ...NO_ANSWERS },
      number,
      limits: point.limits,
      monitoring,
      frequency: point.frequency,
      responsibleId,
      corrective: point.corrective,
      journalCode: null,
      limitMin: point.limitMin,
      limitMax: point.limitMax,
      unit: point.unit,
    });
  }

  for (const key of Object.keys(SCAN_PRP_KEYS) as ScanPrpKey[]) for (const row of s[key]) put(key, { ...row });

  for (const item of s.lab) {
    if (item.everyMonths === null) out.lab.estimated += 1;
    put("lab", { ...item, everyMonths: item.everyMonths ?? DEFAULT_LAB_MONTHS });
  }
  for (const item of s.pest) put("pest", { ...item });
  return out;
}

export type ScanPreviewItem = {
  key: ScanSectionKey;
  block: PpkRecordBlock;
  item: PpkItemId | null;
  /** Сколько записей будет (у нормативов — документов, у текста — 1). */
  found: number;
  /** Длина текста у текстовых разделов, иначе 0. */
  chars: number;
  /** Записей этого блока уже в области. */
  existing: number;
  /** Галочка по умолчанию: есть что записать, и пункт пуст. */
  checked: boolean;
  /** До трёх примеров распознанного. */
  samples: string[];
  unmatched: string[];
  estimated: number;
};

function sampleOf(key: ScanSectionKey, row: Record<string, unknown>): string {
  const pick = (field: string) => (typeof row[field] === "string" ? (row[field] as string) : "");
  switch (key) {
    case "contracts":
      return pick("title");
    case "products":
      return pick("name");
    case "hazards":
      return `${pick("step")}: ${pick("hazard")}`;
    case "controlPoints":
      return [pick("number"), pick("limits")].filter(Boolean).join(" — ");
    case "flowcharts": {
      const chart = row as unknown as DiagramData;
      return chart.title || chart.nodes.map((node) => node.label).slice(0, 3).join(" → ");
    }
    case "lab":
      return pick("subject");
    case "pest":
      return pick("object");
    case "productionInfo":
      return Object.values(row).find((value) => typeof value === "string" && value) as string;
    default: {
      const prp = (SCAN_PRP_KEYS as Record<string, string>)[key];
      if (prp) return String(Object.values(row)[0] ?? "");
      return pick("text").slice(0, 160);
    }
  }
}

/**
 * Предпросмотр по пунктам в порядке структуры: только разделы, где что-то
 * нашлось. `existingCounts` — записей блока в области (у одиночек — 1, если
 * пункт заполнен).
 */
export function buildScanPreview(
  extraction: ScanExtraction,
  ctx: ScanApplyContext,
  existingCounts: Partial<Record<PpkRecordBlock, number>>,
): ScanPreviewItem[] {
  const rows = buildScanRows(extraction, ctx);
  const out: ScanPreviewItem[] = [];
  for (const key of SCAN_SECTION_KEYS) {
    const section = rows[key];
    if (section.rows.length === 0 && section.unmatched.length === 0) continue;
    const block = SCAN_SECTION_BLOCK[key];
    const existing = existingCounts[block] ?? 0;
    let found = section.rows.length;
    let samples: string[];
    if (key === "norms") {
      const norms = section.rows[0] as { selected: string[]; custom: { title: string }[] } | undefined;
      const titles = [
        ...(norms?.selected ?? []).map((id) => NORM_CATALOG.find((doc) => doc.id === id)?.title ?? id),
        ...(norms?.custom ?? []).map((doc) => doc.title),
      ];
      found = titles.length;
      samples = titles.slice(0, 3);
    } else if (key === "team") {
      samples = section.rows.map((row) => ctx.staff.find((person) => person.id === row.userId)?.name ?? "").filter(Boolean).slice(0, 3);
    } else {
      samples = section.rows.slice(0, 3).map((row) => sampleOf(key, row)).filter(Boolean);
    }
    const text = (SCAN_TEXT_KEYS as readonly string[]).includes(key) ? String(section.rows[0]?.text ?? "") : "";
    out.push({
      key,
      block,
      item: SCAN_SECTION_ITEM[key],
      found,
      chars: text.length,
      existing,
      checked: found > 0 && existing === 0,
      samples,
      unmatched: section.unmatched,
      estimated: section.estimated,
    });
  }
  return out;
}
