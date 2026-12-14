import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import { emptyCustomNames } from "@/lib/custom-names";
import * as disabledJournals from "@/lib/disabled-journals";
import { parseQrPostersRequest, type QrPostersSearch } from "@/lib/qr-posters-request";
import type { QrPostersView } from "@/lib/qr-posters-view";

/**
 * Страница «QR-коды» (2026-12-14, «печать QR-плакатов в стиле каждого
 * объекта»): в «Вся организация» карточка объекта — в стиле своего объекта,
 * на экране объекта — всё в его стиле. Сборка страницы, билдеры плакатов и
 * стили — настоящий код; подменены база, подпись ссылки и чтение настроек.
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

const NO_OWN = {
  logoUrl: null,
  qrIconUrl: null,
  brandColor: null,
  brandColor2: null,
  brandColor3: null,
  website: null,
  qrBrandFrame: null,
  qrCenterLogo: null,
  brandCabinet: null,
};

const ORG = {
  id: "org",
  name: "ООО «Ромашка»",
  journalShortName: null,
  legalProfileJson: null,
  timezone: "Europe/Moscow",
  disabledJournalCodes: [],
  journalPeriods: null,
  customNamesJson: null,
  perLocationJournals: true,
  logoUrl: null,
  qrIconUrl: null,
  brandColor: "#9a3412",
  brandColor2: null,
  brandColor3: null,
  website: "romashka.ru",
  qrBrandFrame: true,
  qrCenterLogo: true,
};

const BUILDINGS = [
  {
    id: "pt-a",
    name: "Кафе на Мира",
    address: "ул. Мира, 1",
    journalName: null,
    kind: "point",
    ...NO_OWN,
    logoUrl: "https://cdn.example/kafe-a.png",
    brandColor: "#0e7c66",
    website: "kafe-a.ru",
  },
  { id: "pt-b", name: "Кафе на Ленина", address: "ул. Ленина, 5", journalName: null, kind: "point", ...NO_OWN },
];

type EquipmentRow = { id: string; name: string; type: string; tempMin: number | null; tempMax: number | null; area: { name: string; buildingId: string | null } };
const EQUIPMENT: EquipmentRow[] = [
  { id: "eq-a", name: "Холодильник кухни", type: "fridge", tempMin: 2, tempMax: 6, area: { name: "Кухня", buildingId: "pt-a" } },
  { id: "eq-b", name: "Морозильник склада", type: "freezer", tempMin: -20, tempMax: -18, area: { name: "Склад", buildingId: "pt-b" } },
  { id: "eq-loose", name: "Витрина", type: "fridge", tempMin: 0, tempMax: 4, area: { name: "Цех без объекта", buildingId: null } },
];

const DAY = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const DOCUMENTS = [
  { id: "doc-a", title: "Уборка — Мира", status: "active", dateFrom: DAY("2026-12-01"), dateTo: DAY("2099-12-31"), buildingId: "pt-a", building: { name: "Кафе на Мира" } },
  { id: "doc-b", title: "Уборка — Ленина", status: "active", dateFrom: DAY("2026-12-01"), dateTo: DAY("2099-12-31"), buildingId: "pt-b", building: { name: "Кафе на Ленина" } },
  { id: "doc-shared", title: "Уборка — общая", status: "active", dateFrom: DAY("2026-12-01"), dateTo: DAY("2099-12-31"), buildingId: null, building: null },
];

/** Оборудование по условию страницы: объект и цеха без объекта (`equipmentBuildingWhere`). */
function equipmentWhere(where: { OR?: Array<{ area: { buildingId: string | null } }>; area?: { buildingId?: string | null } }): EquipmentRow[] {
  if (where.OR) return EQUIPMENT.filter((item) => where.OR!.some((clause) => clause.area.buildingId === item.area.buildingId));
  if (where.area && "buildingId" in where.area) return EQUIPMENT.filter((item) => item.area.buildingId === where.area!.buildingId);
  return EQUIPMENT;
}

function loadView() {
  const db = {
    organization: { findUnique: async () => ORG },
    building: { findMany: async () => BUILDINGS },
    equipment: {
      findMany: async ({ where }: { where: Parameters<typeof equipmentWhere>[0] }) => equipmentWhere(where),
      count: async ({ where }: { where: Parameters<typeof equipmentWhere>[0] }) => equipmentWhere(where).length,
    },
    room: { findMany: async () => [] },
    journalTemplate: {
      findFirst: async ({ where }: { where: { code: string } }) => (where.code === "cleaning" ? { id: "tpl-cleaning", name: "Журнал уборки" } : null),
      findMany: async () => [],
    },
    journalDocument: {
      findMany: async ({ where }: { where: { templateId?: unknown; status?: string; dateTo?: unknown } }) =>
        where.templateId === "tpl-cleaning" && where.status === "active" && where.dateTo ? DOCUMENTS : [],
      findFirst: async () => null,
      groupBy: async () => [],
    },
  };
  const posters = load("src/lib/qr-fill-poster.ts", {
    "@/lib/db": { db },
    "@/lib/qr-fill-token": { mintQrFillToken: (kind: string, id: string) => `token-${kind}-${id}` },
    "@/lib/building-targets": { buildingTargets: async () => ["pt-a", "pt-b"] },
    "@/lib/room-directory": { loadDirectoryBuildings: async () => [] },
  });
  const styles = load("src/lib/qr-poster-style.server.ts", { "@/lib/db": { db } });
  const view = load("src/lib/qr-posters-view.ts", {
    "@/lib/db": { db },
    "@/lib/qr-fill-poster": posters,
    "@/lib/qr-poster-style.server": styles,
    "@/lib/org-custom-names": { getOrgCustomNames: async () => emptyCustomNames() },
    "@/lib/disabled-journals": { ...disabledJournals, getDisabledJournalCodes: async () => new Set<string>() },
    "@/lib/journal-responsible-person": { journalResponsibleLabel: async () => "" },
    "@/lib/qr-journal-scope": { resolveJournalObjectScope: async () => null },
  });
  return view.loadQrPostersView as (params: {
    organizationId: string;
    request: ReturnType<typeof parseQrPostersRequest>;
    origin: string;
    activeBuildingId: string | null;
    mono?: boolean;
    visibleDocumentWhere?: Record<string, unknown>;
  }) => Promise<QrPostersView>;
}

async function open(search: QrPostersSearch, options: { point?: string | null; mono?: boolean } = {}) {
  const loadQrPostersView = loadView();
  const view = await loadQrPostersView({
    organizationId: "org",
    request: parseQrPostersRequest(search),
    origin: "https://wesetup.ru",
    activeBuildingId: options.point ?? null,
    mono: options.mono,
  });
  const card = (key: string) => {
    const item = view.items.find((entry) => entry.key === key);
    assert.ok(item, `нет карточки ${key}`);
    return item;
  };
  return { view, card };
}

test("«Вся организация»: наклейка объекта со своим стилем — в его стиле, остальные — в общем", async () => {
  const { view, card } = await open({ kind: "equipment" });
  assert.equal(view.brand.site, "romashka.ru");

  assert.equal(card("eq-a").brandKey, "pt-a");
  assert.equal(view.brands["pt-a"].site, "kafe-a.ru");
  assert.equal(view.brands["pt-a"].logoUrl, "https://cdn.example/kafe-a.png");
  assert.equal(view.brands["pt-a"].colors.primary, "#0e7c66");
  assert.ok(card("eq-a").poster.svg.includes("#0e7c66"));

  for (const key of ["eq-b", "eq-loose"]) {
    assert.equal(card(key).brandKey, "", key);
    assert.ok(card(key).poster.svg.includes("#9a3412"), key);
    assert.ok(!card(key).poster.svg.includes("#0e7c66"), key);
  }
  assert.equal(view.brands[""].site, "romashka.ru");
  assert.equal(view.brands[""].logoUrl, null);
});

test("экран объекта: всё в его стиле, и оборудование цеха без объекта тоже", async () => {
  const { view, card } = await open({ kind: "equipment" }, { point: "pt-a" });
  assert.deepEqual(view.items.map((item) => item.key).sort(), ["eq-a", "eq-loose"]);
  assert.equal(view.brand.site, "kafe-a.ru");
  for (const key of ["eq-a", "eq-loose"]) {
    assert.equal(card(key).brandKey, "pt-a", key);
    assert.ok(card(key).poster.svg.includes("#0e7c66"), key);
  }
  assert.deepEqual(Object.keys(view.brands), ["pt-a"]);
});

test("журнал в «Вся организация»: документ объекта — в его стиле, основной QR и общий документ — в общем", async () => {
  const { card } = await open({ journal: "cleaning" });
  assert.equal(card("cleaning").brandKey, "");
  assert.equal(card("cleaning:doc-a").brandKey, "pt-a");
  assert.ok(card("cleaning:doc-a").poster.svg.includes("#0e7c66"));
  for (const key of ["cleaning:doc-b", "cleaning:doc-shared"]) {
    assert.equal(card(key).brandKey, "", key);
    assert.ok(card(key).poster.svg.includes("#9a3412"), key);
  }
});

test("«Ч/б»: и карточки объектов чёрные", async () => {
  const { view, card } = await open({ kind: "equipment" }, { mono: true });
  assert.equal(card("eq-a").brandKey, "pt-a");
  assert.equal(view.brands["pt-a"].mono, true);
  assert.equal(view.brands["pt-a"].colors.primary, "#000000");
  assert.ok(!card("eq-a").poster.svg.includes("#0e7c66"));
  assert.ok(!card("eq-b").poster.svg.includes("#9a3412"));
});
