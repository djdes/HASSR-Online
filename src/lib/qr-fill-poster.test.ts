import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import type { BrandQrOptions } from "@/lib/brand-qr";
import type { QrPoster } from "@/lib/qr-fill-types";

/**
 * Код каждой карточки — в стиле объекта своего кода (2026-12-14): билдеры
 * плакатов спрашивают стиль по объекту кода и кладут объект в плакат. База,
 * подпись ссылки и справочник помещений подменены, QR рисует настоящий код.
 */

const require = createRequire(import.meta.url);

function load(path: string, mocks: Record<string, unknown>): Record<string, unknown> {
  const output = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const cjs = { exports: {} as Record<string, unknown> };
  const run = vm.runInThisContext(`(function (exports, require, module) {${output}\n})`) as (
    exports: Record<string, unknown>,
    require: (id: string) => unknown,
    module: { exports: Record<string, unknown> },
  ) => void;
  run(cjs.exports, (id) => mocks[id] ?? require(id), cjs);
  return cjs.exports;
}

/** Цвет рамки кода по объекту: у каждого свой, у «нет объекта» — общий. */
const FRAME: Record<string, string> = { "pt-a": "#0e7c66", "pt-b": "#7c3aed", none: "#9a3412" };
const ALL_FRAMES = Object.values(FRAME);

function styleByObject() {
  const asked: Array<string | null> = [];
  const qr = async (buildingId: string | null): Promise<BrandQrOptions> => {
    asked.push(buildingId);
    return { frameColor: FRAME[buildingId ?? "none"] };
  };
  return { qr, asked };
}

/** В коде — рамка своего цвета и ни одной чужой. */
function assertFrame(poster: QrPoster, color: string) {
  assert.ok(poster.svg.includes(color), `${poster.id}: нет ${color}`);
  for (const other of ALL_FRAMES.filter((value) => value !== color)) {
    assert.ok(!poster.svg.includes(other), `${poster.id}: чужой цвет ${other}`);
  }
}

const EQUIPMENT = [
  { id: "eq-a", name: "Холодильник кухни", type: "fridge", tempMin: 2, tempMax: 6, area: { name: "Кухня", buildingId: "pt-a" } },
  { id: "eq-b", name: "Морозильник склада", type: "freezer", tempMin: -20, tempMax: -18, area: { name: "Склад", buildingId: "pt-b" } },
  { id: "eq-loose", name: "Витрина", type: "fridge", tempMin: 0, tempMax: 4, area: { name: "Цех без объекта", buildingId: null } },
];

const CLIMATE = { temperature: { enabled: true, min: 18, max: 25 }, humidity: { enabled: true, min: 40, max: 60 } };

function harness() {
  const db = {
    organization: {
      findUnique: async () => ({ name: "ООО «Ромашка»", journalShortName: null, legalProfileJson: null }),
    },
    building: {
      findMany: async () => [
        { id: "pt-a", name: "Кафе на Мира", address: "ул. Мира, 1", journalName: null, kind: "point" },
        { id: "pt-b", name: "Кафе на Ленина", address: "ул. Ленина, 5", journalName: null, kind: "point" },
      ],
    },
    equipment: {
      findMany: async () => EQUIPMENT,
      findFirst: async ({ where }: { where: { id: string } }) => EQUIPMENT.find((item) => item.id === where.id) ?? null,
    },
    room: {
      findFirst: async ({ where }: { where: { id: string } }) =>
        where.id === "room-b" ? { id: "room-b", name: "Склад сухих продуктов", climateNorms: CLIMATE, buildingId: "pt-b" } : null,
    },
    journalTemplate: {
      findFirst: async ({ where }: { where: { code: string } }) => (where.code === "cleaning" ? { name: "Журнал уборки" } : null),
    },
    journalDocument: {
      findFirst: async ({ where }: { where: { id: string } }) =>
        where.id === "doc-a"
          ? {
              title: "Уборка — декабрь",
              status: "active",
              dateFrom: new Date("2026-12-01T00:00:00.000Z"),
              dateTo: new Date("2026-12-31T00:00:00.000Z"),
              buildingId: "pt-a",
            }
          : null,
    },
  };
  const directory = [
    { id: "pt-a", name: "Кафе на Мира", rooms: [{ id: "room-a", name: "Зал", climateNorms: CLIMATE }] },
    { id: "pt-b", name: "Кафе на Ленина", rooms: [{ id: "room-b", name: "Склад сухих продуктов", climateNorms: CLIMATE }] },
  ];
  return load("src/lib/qr-fill-poster.ts", {
    "@/lib/db": { db },
    "@/lib/qr-fill-token": { mintQrFillToken: (kind: string, id: string) => `token-${kind}-${id}` },
    "@/lib/room-directory": { loadDirectoryBuildings: async () => directory },
    "@/lib/building-targets": { buildingTargets: async () => ["pt-a", "pt-b"] },
  });
}

type LoadQrPosters = (params: Record<string, unknown>) => Promise<{ posters: QrPoster[] }>;
type LoadQrPoster = (params: Record<string, unknown>) => Promise<QrPoster | null>;
type BuildJournalPoster = (params: Record<string, unknown>) => Promise<QrPoster>;

test("наклейки оборудования: код каждой — в стиле объекта своего цеха, цех без объекта — общий", async () => {
  const builders = harness();
  const { qr, asked } = styleByObject();
  const { posters } = await (builders.loadQrPosters as LoadQrPosters)({ organizationId: "org", kind: "equipment", origin: "https://wesetup.ru", qr });
  const byId = new Map(posters.map((poster) => [poster.id, poster]));
  assert.equal(byId.get("eq-a")?.buildingId, "pt-a");
  assert.equal(byId.get("eq-b")?.buildingId, "pt-b");
  assert.equal(byId.get("eq-loose")?.buildingId, null);
  assertFrame(byId.get("eq-a")!, "#0e7c66");
  assertFrame(byId.get("eq-b")!, "#7c3aed");
  assertFrame(byId.get("eq-loose")!, "#9a3412");
  assert.deepEqual([...asked].sort(), ["pt-a", "pt-b", null].sort());
});

test("один стиль на все карточки (отдельный QR объекта, /api/qr-fill) — как раньше", async () => {
  const builders = harness();
  const { posters } = await (builders.loadQrPosters as LoadQrPosters)({
    organizationId: "org",
    kind: "equipment",
    origin: "https://wesetup.ru",
    qr: { frameColor: "#7c3aed" },
  });
  assert.equal(posters.length, 3);
  for (const poster of posters) assertFrame(poster, "#7c3aed");
});

test("плакаты помещений — в стиле здания помещения", async () => {
  const builders = harness();
  const { qr } = styleByObject();
  const { posters } = await (builders.loadQrPosters as LoadQrPosters)({ organizationId: "org", kind: "room", origin: "https://wesetup.ru", qr });
  const byId = new Map(posters.map((poster) => [poster.id, poster]));
  assert.equal(byId.get("room-a")?.buildingId, "pt-a");
  assert.equal(byId.get("room-b")?.buildingId, "pt-b");
  assertFrame(byId.get("room-a")!, "#0e7c66");
  assertFrame(byId.get("room-b")!, "#7c3aed");
});

test("отдельная карточка помещения и оборудования — объект кода и его стиль", async () => {
  const builders = harness();
  const { qr } = styleByObject();
  const room = await (builders.loadQrPoster as LoadQrPoster)({ organizationId: "org", kind: "room", id: "room-b", origin: "https://wesetup.ru", qr });
  assert.equal(room?.buildingId, "pt-b");
  assertFrame(room!, "#7c3aed");
  const equipment = await (builders.loadQrPoster as LoadQrPoster)({ organizationId: "org", kind: "equipment", id: "eq-a", origin: "https://wesetup.ru", qr });
  assert.equal(equipment?.buildingId, "pt-a");
  assertFrame(equipment!, "#0e7c66");
});

test("документ журнала — в стиле объекта документа, основной QR — объекта экрана, общий — общий", async () => {
  const builders = harness();
  const build = builders.buildJournalPoster as BuildJournalPoster;
  const { qr } = styleByObject();
  const common = { organizationId: "org", code: "cleaning", name: "Журнал уборки", subtitle: "", orgName: "ООО «Ромашка»", origin: "https://wesetup.ru", qr };

  // Объект экрана документу не указ: у документа свой объект.
  const document = await build({ ...common, documentId: "doc-a", documentBuildingId: "pt-a", validUntil: "2026-12-31", buildingId: "pt-b" });
  assert.equal(document.buildingId, "pt-a");
  assertFrame(document, "#0e7c66");

  const shared = await build({ ...common, documentId: "doc-shared", documentBuildingId: null, validUntil: "2026-12-31" });
  assert.equal(shared.buildingId, null);
  assertFrame(shared, "#9a3412");

  const main = await build({ ...common, buildingId: "pt-b" });
  assert.equal(main.buildingId, "pt-b");
  assertFrame(main, "#7c3aed");

  const orgWide = await build(common);
  assert.equal(orgWide.buildingId, null);
  assertFrame(orgWide, "#9a3412");
});

test("QR документа по старой ссылке (ids=код:документ) — в стиле объекта документа", async () => {
  const builders = harness();
  const { qr } = styleByObject();
  const poster = await (builders.loadQrPoster as LoadQrPoster)({ organizationId: "org", kind: "journal", id: "cleaning:doc-a", origin: "https://wesetup.ru", qr });
  assert.equal(poster?.documentId, "doc-a");
  assert.equal(poster?.buildingId, "pt-a");
  assertFrame(poster!, "#0e7c66");
});
