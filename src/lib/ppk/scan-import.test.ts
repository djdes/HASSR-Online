import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  SCAN_BATCH_PAGES,
  SCAN_FIELD_KEYS,
  SCAN_IMPORT_JOB_TYPE,
  SCAN_MAX_PAGES,
  SCAN_SECTION_KEYS,
  buildScanJobText,
  emptyScanExtraction,
  mergeScanExtractions,
  parseScanReply,
  planScanBatches,
} from "./scan-import";

test("константы импорта: тип задания, 60 страниц, 4 страницы на задание", () => {
  assert.equal(SCAN_IMPORT_JOB_TYPE, "wesetup_ppk_import");
  assert.equal(SCAN_MAX_PAGES, 60);
  assert.equal(SCAN_BATCH_PAGES, 4);
  assert.equal(SCAN_SECTION_KEYS[0], "contracts");
  assert.equal(SCAN_SECTION_KEYS.length, 21);
});

test("разбор: снимает ```json и текст вокруг", () => {
  const reply = 'Вот результат:\n```json\n{"lastSection":"hazards","sections":{"products":[{"name":"Борщ","category":"ready-meals"}]}}\n```\nГотово.';
  const parsed = parseScanReply(reply);
  assert.equal(parsed.lastSection, "hazards");
  assert.equal(parsed.sections.products.length, 1);
  assert.equal(parsed.sections.products[0].name, "Борщ");
  assert.equal(parsed.sections.products[0].category, "ready-meals");
  assert.deepEqual(parsed.sections.hazards, []);
  assert.equal(parsed.sections.policy, "");
});

test("разбор: ответ без JSON-объекта — ошибка scan_reply_invalid", () => {
  assert.throws(() => parseScanReply("не могу прочитать"), /scan_reply_invalid/);
  assert.throws(() => parseScanReply('{"foo":1}'), /scan_reply_invalid/);
});

test("разбор: неверные перечисления получают значения по умолчанию, оценки вне 1..4 — null", () => {
  const parsed = parseScanReply(
    JSON.stringify({
      lastSection: "nonsense",
      sections: {
        products: [{ name: "Пирог", category: "pastry" }],
        hazards: [
          { step: "Приёмка", hazard: "Сальмонелла", type: "virus", probability: 7, severity: "3", measures: "" },
          { step: "Хранение", hazard: "Рост бактерий", type: "bio", probability: 2, severity: 0 },
        ],
        controlPoints: [{ number: "", kind: "critical", step: "Варка", hazard: "Выживание бактерий", limitMin: "75", limitMax: "abc" }],
        lab: [{ object: "smear", subject: "Смывы", everyMonths: "3" }, { object: "water", subject: "Вода", everyMonths: 40 }],
        pest: [{ kind: "fumigation", object: "Склад" }],
        team: [{ name: "Иванов И.И.", role: "boss" }],
      },
    }),
  );
  assert.equal(parsed.lastSection, null);
  assert.equal(parsed.sections.products[0].category, "ready-meals");
  assert.equal(parsed.sections.hazards[0].type, "bio");
  assert.equal(parsed.sections.hazards[0].probability, null);
  assert.equal(parsed.sections.hazards[0].severity, 3);
  assert.equal(parsed.sections.hazards[1].severity, null);
  assert.equal(parsed.sections.controlPoints[0].kind, "ccp");
  assert.equal(parsed.sections.controlPoints[0].limitMin, 75);
  assert.equal(parsed.sections.controlPoints[0].limitMax, null);
  assert.equal(parsed.sections.lab[0].object, "other");
  assert.equal(parsed.sections.lab[0].everyMonths, 3);
  assert.equal(parsed.sections.lab[1].everyMonths, null);
  assert.equal(parsed.sections.pest[0].kind, "disinfection");
  assert.equal(parsed.sections.team[0].role, "member");
});

test("разбор: длинные строки обрезаются до пределов полей, пустые строки списков выбрасываются", () => {
  const parsed = parseScanReply(
    JSON.stringify({
      sections: {
        products: [{ name: "Я".repeat(500) }, { name: "   " }],
        norms: ["  СанПиН 3.3686-21  ", "", 5],
        policy: "П".repeat(20000),
        terms: "Т".repeat(40000),
        contracts: [{ title: "Договор на вывоз ТКО", date: "25.09.2026", validUntil: "2026-13-40" }],
      },
    }),
  );
  assert.equal(parsed.sections.products.length, 1);
  assert.equal(parsed.sections.products[0].name.length, 200);
  assert.deepEqual(parsed.sections.norms, ["СанПиН 3.3686-21"]);
  assert.equal(parsed.sections.policy.length, 12000);
  assert.equal(parsed.sections.terms.length, 30000);
  assert.equal(parsed.sections.contracts[0].date, "2026-09-25");
  assert.equal(parsed.sections.contracts[0].validUntil, null);
});

test("слияние: тексты склеиваются по порядку, списки — без повторов, сведения — первое непустое", () => {
  const a = emptyScanExtraction();
  a.sections.teamRegulation = "1. Общие положения";
  a.sections.productionInfo.activity = "Общественное питание";
  a.sections.flowcharts = [{ title: "Горячий цех", steps: [{ label: "Приёмка", ccp: null }] }];
  a.lastSection = "teamRegulation";
  const b = emptyScanExtraction();
  b.sections.teamRegulation = "2. Состав группы";
  b.sections.productionInfo.activity = "Кафе";
  b.sections.productionInfo.seats = "40";
  b.sections.flowcharts = [{ title: "горячий  цех", steps: [{ label: "Приёмка", ccp: null }, { label: "Варка", ccp: "ККТ-1" }] }];
  b.lastSection = "products";
  const parsedA = parseScanReply(JSON.stringify({ sections: { products: [{ name: "Борщ" }] } }));
  const parsedB = parseScanReply(JSON.stringify({ sections: { products: [{ name: " борщ " }, { name: "Салат" }] } }));
  a.sections.products = parsedA.sections.products;
  b.sections.products = parsedB.sections.products;

  const merged = mergeScanExtractions([a, b]);
  assert.equal(merged.sections.teamRegulation, "1. Общие положения\n\n2. Состав группы");
  assert.deepEqual(merged.sections.products.map((p) => p.name), ["Борщ", "Салат"]);
  assert.equal(merged.sections.productionInfo.activity, "Общественное питание");
  assert.equal(merged.sections.productionInfo.seats, "40");
  assert.equal(merged.sections.flowcharts.length, 1);
  assert.deepEqual(merged.sections.flowcharts[0].steps.map((s) => s.label), ["Приёмка", "Варка"]);
  assert.equal(merged.lastSection, "products");
});

test("пачки страниц: по 4, последняя — остаток", () => {
  assert.deepEqual(planScanBatches(9), [
    { from: 0, to: 3 },
    { from: 4, to: 7 },
    { from: 8, to: 8 },
  ]);
  assert.deepEqual(planScanBatches(0), []);
  assert.equal(planScanBatches(60).length, 15);
});

test("текст задания: тип, ссылки, номера страниц и раздел предыдущей пачки", () => {
  const text = buildScanJobText({
    imageUrls: ["https://wesetup.ru/api/ai/vision-image/a?exp=1&sig=x", "https://wesetup.ru/api/ai/vision-image/b?exp=1&sig=y"],
    pageFrom: 4,
    pageTo: 7,
    totalPages: 9,
    previousSection: "hazards",
  });
  const lines = text.split("\n");
  assert.equal(lines[0], "type: wesetup_ppk_import");
  assert.equal(lines.filter((line) => line.startsWith("image_url: ")).length, 2);
  assert.ok(lines.indexOf("---") > 2);
  assert.match(text, /страницы 5–8 из 9/);
  assert.match(text, /previousSection: hazards/);
  const first = buildScanJobText({ imageUrls: ["u"], pageFrom: 0, pageTo: 0, totalPages: 1, previousSection: null });
  assert.match(first, /страница 1 из 1/);
  assert.match(first, /previousSection: none/);
});

test("системный промпт воркера упоминает каждый ключ, который читает разбор", () => {
  const prompt = readFileSync(path.join(process.cwd(), "dispatcher", "prompts", "ppk-import-system.md"), "utf8");
  const missing = SCAN_FIELD_KEYS.filter((key) => !prompt.includes(`"${key}"`));
  assert.deepEqual(missing, []);
  for (const key of SCAN_SECTION_KEYS) assert.ok(SCAN_FIELD_KEYS.includes(key), key);
});
