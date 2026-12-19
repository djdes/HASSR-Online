import { test } from "node:test";
import assert from "node:assert/strict";
import { NORM_CATALOG } from "./norm-catalog";
import { PPK_RECORD_SCHEMAS, type ControlPointData, type HazardData } from "./records";
import { emptyScanExtraction, SCAN_SECTION_KEYS, type ScanExtraction } from "./scan-import";
import {
  SCAN_NORM_CODES,
  SCAN_SECTION_BLOCK,
  SCAN_SECTION_ITEM,
  buildScanPreview,
  buildScanRows,
  flowchartFromSteps,
  linkScanHazards,
  matchNormIds,
  matchStaffName,
  remapHazardRefs,
  type ScanApplyContext,
} from "./scan-import-apply";

const staff = [
  { id: "u1", name: "Иванов Иван Иванович" },
  { id: "u2", name: "Петрова Анна Сергеевна" },
  { id: "u3", name: "Петров Олег" },
  { id: "u4", name: "Сидорова Алёна" },
];
const ctx: ScanApplyContext = { staff, existingHazards: [] };

function extraction(fill: (s: ScanExtraction["sections"]) => void): ScanExtraction {
  const out = emptyScanExtraction();
  fill(out.sections);
  return out;
}

const hazard = (step: string, name: string): HazardData => ({ step, hazard: name, type: "bio", probability: 3, severity: 3, measures: "" });

test("каждому разделу ответа соответствует блок записи", () => {
  for (const key of SCAN_SECTION_KEYS) {
    assert.ok(PPK_RECORD_SCHEMAS[SCAN_SECTION_BLOCK[key]], key);
    assert.ok(key in SCAN_SECTION_ITEM, key);
  }
  assert.equal(SCAN_SECTION_BLOCK.flowcharts, "flowchart");
  assert.equal(SCAN_SECTION_ITEM.contracts, "1-3");
  assert.equal(SCAN_SECTION_ITEM.flowSchedule, "app-3");
  assert.equal(SCAN_SECTION_ITEM.pest, null);
});

test("нормативы: по коду документа — каталог, остальное — свои", () => {
  const result = matchNormIds([
    "СанПиН 3.3686-21 «Санитарно-эпидемиологические требования по профилактике инфекционных болезней»",
    "Федеральный закон от 30.03.1999 N 52 - ФЗ",
    "Федеральный закон № 152-ФЗ «О персональных данных»",
    "Свой стандарт предприятия",
  ]);
  assert.deepEqual(result.selected, ["sanpin-3686", "fz-52"]);
  assert.deepEqual(result.custom, [{ title: "Федеральный закон № 152-ФЗ «О персональных данных»" }, { title: "Свой стандарт предприятия" }]);
});

test("нормативы: у каждого документа каталога есть код, и код находит сам документ", () => {
  for (const doc of NORM_CATALOG) {
    assert.ok(SCAN_NORM_CODES[doc.id], doc.id);
    assert.deepEqual(matchNormIds([doc.title]).selected, [doc.id], doc.id);
  }
});

test("сотрудники: полное Ф. И. О., фамилия с инициалами, «ё» = «е»; неоднозначное — null", () => {
  assert.equal(matchStaffName("Иванов И.И.", staff), "u1");
  assert.equal(matchStaffName("И. И. Иванов", staff), "u1");
  assert.equal(matchStaffName("ИВАНОВ Иван Иванович", staff), "u1");
  assert.equal(matchStaffName("Сидорова Алена", staff), "u4");
  assert.equal(matchStaffName("Петрова А.С.", staff), "u2");
  assert.equal(matchStaffName("Смирнов С.С.", staff), null);
  assert.equal(matchStaffName("Петров", [...staff, { id: "u5", name: "Петров Пётр" }]), null);
  assert.equal(matchStaffName("Петров", staff), "u3");
});

test("группа ХАССП: второй руководитель — член группы, ненайденные — в unmatched, повтор человека — один раз", () => {
  const rows = buildScanRows(
    extraction((s) => {
      s.team = [
        { name: "Иванов И.И.", position: "Директор", role: "leader", duties: "" },
        { name: "Петрова А.С.", position: "Технолог", role: "leader", duties: "Контроль" },
        { name: "Иванов Иван Иванович", position: "", role: "member", duties: "" },
        { name: "Смирнов С.С.", position: "Повар", role: "member", duties: "" },
      ];
    }),
    ctx,
  ).team;
  assert.deepEqual(rows.rows, [
    { userId: "u1", role: "leader", duties: "" },
    { userId: "u2", role: "member", duties: "Контроль" },
  ]);
  assert.deepEqual(rows.unmatched, ["Смирнов С.С."]);
});

test("ККТ: номер по порядку, связь с опасностью скана, ответственный по имени или в тексте мониторинга", () => {
  const rows = buildScanRows(
    extraction((s) => {
      s.hazards = [
        { step: "Приёмка", hazard: "Сальмонелла", type: "bio", probability: null, severity: 4, measures: "" },
        { step: "Варка", hazard: "Выживание бактерий", type: "bio", probability: 3, severity: 4, measures: "" },
      ];
      s.controlPoints = [
        { number: "", kind: "ccp", step: "варка", hazard: "выживание  бактерий", limits: "не ниже 75 °C", monitoring: "Термометр", frequency: "каждая партия", responsible: "Иванов И.И.", corrective: "Довести", limitMin: 75, limitMax: null, unit: "°C" },
        { number: "ККТ-5", kind: "ccp", step: "Охлаждение", hazard: "Рост", limits: "", monitoring: "", frequency: "", responsible: "Повар", corrective: "", limitMin: null, limitMax: null, unit: "" },
        { number: "", kind: "oprp", step: "Мойка", hazard: "", limits: "", monitoring: "", frequency: "", responsible: "", corrective: "", limitMin: null, limitMax: null, unit: "" },
      ];
    }),
    ctx,
  );
  const hazards = rows.hazards.rows as HazardData[];
  assert.equal(hazards[0].probability, 2);
  assert.equal(rows.hazards.estimated, 1);
  const points = rows.controlPoints.rows as ControlPointData[];
  assert.equal(points[0].number, "ККТ-6");
  assert.equal(points[0].hazardId, "scan-hazard-1");
  assert.equal(points[0].responsibleId, "u1");
  assert.equal(points[0].monitoring, "Термометр");
  assert.equal(points[1].number, "ККТ-5");
  assert.equal(points[1].hazardId, null);
  assert.equal(points[1].responsibleId, null);
  assert.match(points[1].monitoring, /Ответственный: Повар/);
  assert.equal(points[2].number, "ОПП-1");
  for (const point of points) assert.ok(PPK_RECORD_SCHEMAS["control-points"].safeParse(point).success);
});

test("ККТ без опасностей в импорте связываются с существующими опасными факторами области", () => {
  const rows = buildScanRows(
    extraction((s) => {
      s.controlPoints = [{ number: "ККТ-1", kind: "ccp", step: "Варка", hazard: "Выживание бактерий", limits: "", monitoring: "", frequency: "", responsible: "", corrective: "", limitMin: null, limitMax: null, unit: "" }];
    }),
    { staff, existingHazards: [{ id: "h-old", data: hazard("Варка", "Выживание бактерий") }] },
    { hazardsFromScan: false },
  );
  assert.equal((rows.controlPoints.rows[0] as ControlPointData).hazardId, "h-old");
});

test("лаборатория без периодичности — раз в год с пометкой; строки проходят схемы блоков", () => {
  const rows = buildScanRows(
    extraction((s) => {
      s.lab = [{ object: "water", subject: "Питьевая вода", indicator: "", everyMonths: null, laboratory: "", lastDate: null }];
      s.contracts = [{ title: "Вывоз ТКО", counterparty: "ООО «Эко»", number: "12", date: "2026-01-10", validUntil: null }];
      s.policy = "Мы обязуемся…";
      s.terms = "ХАССП — система";
      s.productionInfo.seats = "40";
      s.norms = ["ТР ТС 021/2011", "СТО 1"];
      s.prpEmergencies = [{ situation: "Отключение воды", actions: "Прекратить работу" }];
      s.pest = [{ kind: "deratization", object: "Склад", frequency: "Ежемесячно", contractor: "", lastDate: null, nextDate: null }];
    }),
    ctx,
  );
  assert.deepEqual(rows.lab.rows, [{ object: "water", subject: "Питьевая вода", indicator: "", everyMonths: 12, laboratory: "", lastDate: null }]);
  assert.equal(rows.lab.estimated, 1);
  assert.deepEqual(rows.contracts.rows[0], { title: "Вывоз ТКО", counterparty: "ООО «Эко»", number: "12", date: "2026-01-10", validUntil: null, visibleToInspector: false });
  assert.deepEqual(rows.policy.rows, [{ text: "Мы обязуемся…", approvedById: null, approvedAt: null }]);
  assert.deepEqual(rows.terms.rows, [{ text: "ХАССП — система" }]);
  assert.equal((rows.productionInfo.rows[0] as { seats: string }).seats, "40");
  assert.deepEqual(rows.norms.rows, [{ selected: ["trts-021"], custom: [{ title: "СТО 1" }] }]);
  assert.equal(rows.haccpPrinciples.rows.length, 0);
  for (const key of SCAN_SECTION_KEYS) {
    for (const row of rows[key].rows) assert.ok(PPK_RECORD_SCHEMAS[SCAN_SECTION_BLOCK[key]].safeParse(row).success, key);
  }
});

test("блок-схема из этапов: этапы сверху вниз, связи по порядку, номер ККТ у этапа, проходит схему", () => {
  const chart = flowchartFromSteps("Горячий цех", [
    { label: "Приёмка", ccp: null },
    { label: "Варка", ccp: "ККТ-1" },
    { label: "Раздача", ccp: null },
  ]);
  assert.equal(chart.title, "Горячий цех");
  assert.deepEqual(chart.nodes.map((n) => n.label), ["Приёмка", "Варка", "Раздача"]);
  assert.equal(chart.nodes[1].ccp, "ККТ-1");
  assert.equal(chart.edges.length, 2);
  assert.ok(chart.nodes[1].y > chart.nodes[0].y);
  assert.ok(PPK_RECORD_SCHEMAS.flowchart.safeParse(chart).success);
  const long = flowchartFromSteps("", Array.from({ length: 150 }, (_, i) => ({ label: `Этап ${i + 1}`, ccp: null })));
  assert.ok(PPK_RECORD_SCHEMAS.flowchart.safeParse(long).success);
});

test("перепривязка ККТ при замене опасных факторов: по тексту, без совпадения — null", () => {
  const base: ControlPointData = { hazardId: null, kind: "ccp", answers: { q1: null, q2: null, q3: null, q4: null }, number: "ККТ-1", limits: "", monitoring: "", frequency: "", responsibleId: null, corrective: "", journalCode: null, limitMin: null, limitMax: null, unit: "" };
  const result = remapHazardRefs(
    [{ ...base, hazardId: "old1" }, { ...base, hazardId: "old2" }, { ...base, hazardId: null }],
    [{ id: "old1", data: hazard("Варка", "Выживание бактерий") }, { id: "old2", data: hazard("Хранение", "Плесень") }],
    [{ id: "new1", data: hazard("варка", "Выживание  бактерий") }],
  );
  assert.deepEqual(result.map((p) => p.hazardId), ["new1", null, null]);
});

test("предпросмотр: только найденные разделы, пустой — с галочкой, занятый — без", () => {
  const preview = buildScanPreview(
    extraction((s) => {
      s.products = [{ name: "Борщ", category: "ready-meals", composition: "", storage: "", shelfLife: "", usage: "", packaging: "", indicators: [] }];
      s.terms = "ХАССП — система управления";
      s.team = [{ name: "Смирнов С.С.", position: "", role: "member", duties: "" }];
    }),
    ctx,
    { products: 3 },
  );
  assert.deepEqual(preview.map((item) => item.key), ["products", "terms", "team"]);
  const products = preview[0];
  assert.equal(products.found, 1);
  assert.equal(products.existing, 3);
  assert.equal(products.checked, false);
  assert.deepEqual(products.samples, ["Борщ"]);
  assert.equal(preview[1].checked, true);
  assert.equal(preview[1].item, "1-9");
  // Никого не нашли среди сотрудников: строк для записи нет, галочки нет, имя — в unmatched.
  assert.equal(preview[2].found, 0);
  assert.equal(preview[2].checked, false);
  assert.deepEqual(preview[2].unmatched, ["Смирнов С.С."]);
});

test("связь ККТ при записи: временные id — id созданных факторов, старые — по тексту, без замены опасностей временные id сбрасываются", () => {
  const oldHazards = [{ id: "old1", data: { step: "Варка", hazard: "Выживание бактерий" } }];
  const newHazards = [
    { id: "new0", data: { step: "Приёмка", hazard: "Сальмонеллы" } },
    { id: "new1", data: { step: "Варка", hazard: "Выживание бактерий" } },
  ];
  const points = [{ hazardId: "scan-hazard-0" }, { hazardId: "old1" }, { hazardId: "scan-hazard-7" }, { hazardId: null }, { hazardId: "other" }];
  const linked = linkScanHazards(points, { ids: ["new0", "new1"], oldHazards, newHazards });
  assert.deepEqual(linked.map((p) => p.hazardId), ["new0", "new1", null, null, "other"]);
  const kept = linkScanHazards(points, null);
  assert.deepEqual(kept.map((p) => p.hazardId), [null, "old1", null, null, "other"]);
});
