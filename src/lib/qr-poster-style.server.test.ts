import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import * as qrCenter from "@/lib/brand-qr-center.server";
import type { PrintBrand } from "@/lib/print-brand";
import type { QrPosterStyles } from "@/lib/qr-poster-style.server";

/**
 * Стили карточек страницы «QR-коды» (2026-12-14, «печать QR-плакатов в стиле
 * каждого объекта»): база подменена фикстурами, наложение стилей и центр QR —
 * настоящий код.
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

const ORG = {
  name: "ООО «Ромашка»",
  logoUrl: null,
  qrIconUrl: null,
  brandColor: "#9a3412",
  brandColor2: null,
  brandColor3: null,
  website: "romashka.ru",
  qrBrandFrame: true,
  qrCenterLogo: true,
};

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

const BUILDINGS = [
  // Свой стиль: логотип, цвет и сайт.
  { id: "pt-a", kind: "point", ...NO_OWN, logoUrl: "https://cdn.example/kafe-a.png", brandColor: "#0e7c66", website: "kafe-a.ru" },
  // Объект без своего стиля.
  { id: "pt-b", kind: "point", ...NO_OWN },
  // Офис — не объект: даже с полями стиля печатается в общем.
  { id: "office", kind: "office", ...NO_OWN, brandColor: "#1d4ed8", website: "office.example" },
];

function harness() {
  const queries: string[] = [];
  const centers: string[] = [];
  const db = {
    organization: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        queries.push(`organization:${where.id}`);
        return ORG;
      },
    },
    building: {
      findMany: async ({ where }: { where: { organizationId: string } }) => {
        queries.push(`building:${where.organizationId}`);
        return BUILDINGS;
      },
    },
  };
  const center = {
    ...qrCenter,
    brandQrOptionsFor: async (organizationId: string, brand: PrintBrand) => {
      centers.push(brand.site);
      return qrCenter.brandQrOptionsFor(organizationId, brand);
    },
  };
  const loaded = load("src/lib/qr-poster-style.server.ts", { "@/lib/db": { db }, "@/lib/brand-qr-center.server": center });
  const loadQrPosterStyles = loaded.loadQrPosterStyles as (
    organizationId: string,
    options?: { pointId?: string | null; mono?: boolean },
  ) => Promise<QrPosterStyles>;
  return { loadQrPosterStyles, queries, centers };
}

test("«Вся организация»: карточка объекта со своим стилем — в его стиле, остальные — в общем", async () => {
  const { loadQrPosterStyles } = harness();
  const styles = await loadQrPosterStyles("org", { pointId: null });

  assert.equal(styles.page.key, null);
  assert.equal(styles.page.brand.site, "romashka.ru");
  assert.equal(styles.page.brand.logoUrl, null);
  assert.equal(styles.page.brand.colors.primary, "#9a3412");
  assert.equal(styles.page.qr.frameColor, "#9a3412");

  const own = await styles.of("pt-a");
  assert.equal(own.key, "pt-a");
  assert.equal(own.brand.logoUrl, "https://cdn.example/kafe-a.png");
  assert.equal(own.brand.site, "kafe-a.ru");
  assert.equal(own.brand.colors.primary, "#0e7c66");
  assert.equal(own.brand.orgName, "ООО «Ромашка»");
  assert.equal(own.qr.frameColor, "#0e7c66");
  // Свой логотип без квадратного значка — в центре QR буква названия в цвете объекта.
  assert.equal(own.qr.center?.kind, "letter");
  assert.equal(own.qr.center?.kind === "letter" ? own.qr.center.color : null, "#0e7c66");

  for (const buildingId of ["pt-b", "office", null, undefined]) {
    const style = await styles.of(buildingId);
    assert.equal(style.key, null, String(buildingId));
    assert.equal(style.brand.site, "romashka.ru", String(buildingId));
    assert.equal(style.brand.colors.primary, "#9a3412", String(buildingId));
    assert.equal(style.qr.frameColor, "#9a3412", String(buildingId));
  }
});

test("экран объекта: карточка без своего объекта — в стиле объекта экрана", async () => {
  const { loadQrPosterStyles } = harness();
  const styles = await loadQrPosterStyles("org", { pointId: "pt-a" });
  assert.equal(styles.page.key, "pt-a");
  assert.equal(styles.page.brand.site, "kafe-a.ru");
  for (const buildingId of [null, undefined, "pt-a"]) {
    const style = await styles.of(buildingId);
    assert.equal(style.key, "pt-a", String(buildingId));
    assert.equal(style.qr.frameColor, "#0e7c66", String(buildingId));
  }
});

test("экран объекта без своего стиля — общий стиль, как раньше", async () => {
  const { loadQrPosterStyles } = harness();
  const styles = await loadQrPosterStyles("org", { pointId: "pt-b" });
  assert.equal(styles.page.key, null);
  assert.equal(styles.page.brand.site, "romashka.ru");
  assert.equal((await styles.of(null)).key, null);
});

test("стили объектов — одним запросом, центр QR — один раз на каждый стиль", async () => {
  const { loadQrPosterStyles, queries, centers } = harness();
  const styles = await loadQrPosterStyles("org");
  const cards = ["pt-a", "pt-b", null, "pt-a", "office", "pt-a", null, "pt-b", "pt-a", "unknown-building"];
  await Promise.all(cards.map((buildingId) => styles.of(buildingId)));
  assert.deepEqual(queries.sort(), ["building:org", "organization:org"]);
  assert.deepEqual(centers.sort(), ["kafe-a.ru", "romashka.ru"]);
});

test("«Ч/б»: карточки всех объектов чёрные, логотип и сайт — объекта", async () => {
  const { loadQrPosterStyles } = harness();
  const styles = await loadQrPosterStyles("org", { mono: true });
  const own = await styles.of("pt-a");
  assert.equal(own.brand.mono, true);
  assert.equal(own.brand.colors.primary, "#000000");
  assert.equal(own.qr.frameColor, "#000000");
  assert.equal(own.brand.site, "kafe-a.ru");
  assert.equal(own.brand.logoUrl, "https://cdn.example/kafe-a.png");
  assert.equal(styles.page.brand.colors.primary, "#000000");
});
