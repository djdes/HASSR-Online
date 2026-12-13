import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  BRAND_FILE_VERSION_EPOCH_MS,
  EMPTY_POINT_BRAND,
  brandFileStartVersion,
  hasOwnPointBrand,
  inheritedPointBrand,
  mergePointBrand,
  parsePointBrandPatch,
  pointBrandCopyFields,
  pointBrandParts,
  readPointBrand,
  withPointBrand,
  type OrgBrandFields,
} from "./point-brand";
import { isOwnUploadedLogo } from "./pdf-logo";
import {
  isUploadedLogoPath,
  parseBrandAssetUrl,
  pointLogoUrl,
  pointQrIconUrl,
} from "./org-logo-file";
import { normalizeWebsite } from "./print-brand";

/*
 * Own brand style of an object (2026-12-13): the organization's style is the
 * style of every object; the object overrides parts of it. These are the rules
 * of the table in .agent/tasks/object-brand-style-2026-12-13/spec.md.
 */

const ORG: OrgBrandFields = {
  logoUrl: "/api/org-assets/org1/logo?v=3",
  qrIconUrl: "/api/org-assets/org1/icon?v=2",
  brandColor: "#1f9d3a",
  brandColor2: "#f59e0b",
  brandColor3: "#eefbf1",
  website: "kafe.ru",
  qrBrandFrame: true,
  qrCenterLogo: true,
  brandCabinet: false,
};

test("без своего стиля объект выглядит как организация (тот же объект)", () => {
  assert.equal(mergePointBrand(ORG, null), ORG);
  assert.equal(mergePointBrand(ORG, EMPTY_POINT_BRAND), ORG);
  assert.equal(mergePointBrand(ORG, { logoUrl: "  ", website: "" }), ORG);
});

test("свой логотип: общий значок QR не берётся, остальное — как у организации", () => {
  const logo = pointLogoUrl("org1", "b1", 1);
  const merged = mergePointBrand(ORG, { logoUrl: logo });
  assert.equal(merged.logoUrl, logo);
  assert.equal(merged.qrIconUrl, null, "значок чужого бренда в центр QR не идёт");
  assert.equal(merged.brandColor, ORG.brandColor);
  assert.equal(merged.brandColor2, ORG.brandColor2);
  assert.equal(merged.website, ORG.website);
});

test("свой значок QR без своего логотипа: логотип общий, значок свой", () => {
  const icon = pointQrIconUrl("org1", "b1", 4);
  const merged = mergePointBrand(ORG, { qrIconUrl: icon });
  assert.equal(merged.logoUrl, ORG.logoUrl);
  assert.equal(merged.qrIconUrl, icon);
});

test("свой основной цвет: дополнительный и фон организации не подмешиваются", () => {
  const merged = mergePointBrand(ORG, { brandColor: "#c2185b" });
  assert.equal(merged.brandColor, "#c2185b");
  assert.equal(merged.brandColor2, null, "подберётся из основного объекта");
  assert.equal(merged.brandColor3, null);
  const withOwnSecondary = mergePointBrand(ORG, { brandColor: "#c2185b", brandColor2: "#222222" });
  assert.equal(withOwnSecondary.brandColor2, "#222222");
  assert.equal(withOwnSecondary.brandColor3, null);
});

test("свой дополнительный без своего основного: основной и фон — организации", () => {
  const merged = mergePointBrand(ORG, { brandColor2: "#222222" });
  assert.equal(merged.brandColor, ORG.brandColor);
  assert.equal(merged.brandColor2, "#222222");
  assert.equal(merged.brandColor3, ORG.brandColor3);
});

test("сайт и переключатели — поле за полем; false у объекта сильнее true организации", () => {
  const merged = mergePointBrand(ORG, { website: "pizza.ru", qrBrandFrame: false, brandCabinet: true });
  assert.equal(merged.website, "pizza.ru");
  assert.equal(merged.qrBrandFrame, false);
  assert.equal(merged.qrCenterLogo, true);
  assert.equal(merged.brandCabinet, true);
  assert.equal(merged.logoUrl, ORG.logoUrl);
});

test("форма записи сохраняется: лишние поля строки (название) не теряются", () => {
  const row = { name: "Кафе", ...ORG };
  const merged = mergePointBrand(row, { brandColor: "#123456" });
  assert.equal(merged.name, "Кафе");
  assert.equal(merged.brandColor, "#123456");
  // Неполная строка (только логотип и цвет, как в шапке кабинета).
  const partial = mergePointBrand({ logoUrl: null, brandColor: "#000000", brandCabinet: true }, { logoUrl: "https://x.ru/l.png" });
  assert.equal(partial.logoUrl, "https://x.ru/l.png");
  assert.equal(partial.brandColor, "#000000");
  assert.equal(partial.brandCabinet, true);
});

test("части своего стиля — для сводки «свой: логотип, цвета…»", () => {
  assert.deepEqual(pointBrandParts(null), []);
  assert.deepEqual(pointBrandParts({ qrIconUrl: "/api/org-assets/o/point-icon/b?v=1" }), ["logo"]);
  assert.deepEqual(pointBrandParts({ brandColor3: "#ffffff", website: "a.ru", qrCenterLogo: false }), ["colors", "site", "qr"]);
  assert.deepEqual(pointBrandParts({ brandCabinet: false }), ["cabinet"]);
  assert.equal(hasOwnPointBrand({ brandCabinet: false }), true);
  assert.equal(hasOwnPointBrand({ website: " " }), false);
});

test("строка здания → свой стиль: пустые строки и не-булевы значения — null", () => {
  assert.deepEqual(readPointBrand({ logoUrl: "", brandColor: " #abc ", qrBrandFrame: "yes", brandCabinet: false }), {
    ...EMPTY_POINT_BRAND,
    brandColor: "#abc",
    brandCabinet: false,
  });
});

test("подсказки «как у всех объектов» следуют тем же правилам", () => {
  assert.deepEqual(inheritedPointBrand(ORG, null), ORG);
  const withLogo = inheritedPointBrand(ORG, { logoUrl: "https://x.ru/l.png" });
  assert.equal(withLogo.qrIconUrl, null);
  const withColor = inheritedPointBrand(ORG, { brandColor: "#000000" });
  assert.equal(withColor.brandColor2, null);
  assert.equal(withColor.brandColor3, null);
  assert.equal(withColor.brandColor, ORG.brandColor, "основной — подсказкой общего");
});

test("PATCH стиля объекта: пусто — как у всех, формат цвета и сайта, только своя ссылка на файл", () => {
  const options = { normalizeWebsite, ownFiles: { logoUrl: pointLogoUrl("org1", "b1", 2) } };
  assert.deepEqual(parsePointBrandPatch({ brandColor: "", website: null, qrBrandFrame: null }, options), {
    ok: true,
    data: { brandColor: null, website: null, qrBrandFrame: null },
  });
  assert.deepEqual(parsePointBrandPatch({ brandColor: "#ABCDEF", website: "https://www.Pizza.ru/", brandCabinet: true }, options), {
    ok: true,
    data: { brandColor: "#ABCDEF", website: "pizza.ru", brandCabinet: true },
  });
  assert.deepEqual(parsePointBrandPatch({ brandColor: "red" }, options), { ok: false, errors: ["invalidBrandColor"] });
  assert.deepEqual(parsePointBrandPatch({ website: "нет" }, options), { ok: false, errors: ["invalidWebsite"] });
  // Своя загруженная картинка — можно прислать обратно; чужая (организации, другого объекта) — нет.
  assert.equal(parsePointBrandPatch({ logoUrl: pointLogoUrl("org1", "b1", 2) }, options).ok, true);
  assert.deepEqual(parsePointBrandPatch({ logoUrl: pointLogoUrl("org1", "b2", 1) }, options), { ok: false, errors: ["invalidLogoUrl"] });
  assert.deepEqual(parsePointBrandPatch({ logoUrl: "/api/org-assets/org1/logo?v=3" }, options), { ok: false, errors: ["invalidLogoUrl"] });
  assert.deepEqual(parsePointBrandPatch({ logoUrl: "javascript:alert(1)" }, options), { ok: false, errors: ["invalidLogoUrl"] });
  assert.equal(parsePointBrandPatch({ logoUrl: "https://cdn.example.ru/logo.png" }, options).ok, true);
  // Значок QR — только файлом через свой адрес; ключи вне стиля и пустое тело — «нечего сохранять».
  assert.deepEqual(parsePointBrandPatch({ qrIconUrl: "https://x.ru/i.png", name: "x" }, options), { ok: false, errors: ["noFields"] });
  assert.deepEqual(parsePointBrandPatch(null, options), { ok: false, errors: ["noFields"] });
});

test("копия стиля на другие объекты — все поля, кроме адресов файлов (их копируют файлом)", () => {
  const source = { ...EMPTY_POINT_BRAND, logoUrl: "x", qrIconUrl: "y", brandColor: "#111111", qrCenterLogo: false };
  assert.deepEqual(pointBrandCopyFields(source), {
    brandColor: "#111111",
    brandColor2: null,
    brandColor3: null,
    website: null,
    qrBrandFrame: null,
    qrCenterLogo: false,
    brandCabinet: null,
  });
});

test("адреса файлов: организация и объект, логотип и значок; внешние ссылки — не файлы", () => {
  assert.deepEqual(parseBrandAssetUrl("/api/org-assets/org1/logo?v=3"), { owner: "organization", kind: "logo", organizationId: "org1" });
  assert.deepEqual(parseBrandAssetUrl("/api/org-assets/org1/icon"), { owner: "organization", kind: "icon", organizationId: "org1" });
  assert.deepEqual(parseBrandAssetUrl(pointLogoUrl("org1", "b-7", 2)), {
    owner: "point",
    kind: "logo",
    organizationId: "org1",
    buildingId: "b-7",
  });
  assert.deepEqual(parseBrandAssetUrl(pointQrIconUrl("org1", "b-7", 1)), {
    owner: "point",
    kind: "icon",
    organizationId: "org1",
    buildingId: "b-7",
  });
  for (const other of ["https://x.ru/logo.png", "/api/org-assets/org1/building-icon/b1?v=1", "/api/org-assets/../logo", "", null]) {
    assert.equal(parseBrandAssetUrl(other), null, String(other));
  }
  assert.equal(isUploadedLogoPath(pointLogoUrl("o", "b", 1)), true);
  assert.equal(isUploadedLogoPath("/api/org-assets/o/logo?v=1"), true);
  assert.equal(isUploadedLogoPath(pointQrIconUrl("o", "b", 1)), false);
});

test("страница объекта (QR, проверяющий): свой стиль объекта; без объекта и у офиса — организации", () => {
  const org = { name: "Сеть", logoUrl: "/api/org-assets/o/logo?v=1", brandColor: "#111111" };
  assert.equal(withPointBrand(org, null), org);
  assert.equal(withPointBrand(org, { kind: "office", logoUrl: pointLogoUrl("o", "office", 1) }), org);
  assert.equal(withPointBrand(org, { kind: "point", logoUrl: null, brandColor: null }), org);
  const own = withPointBrand(org, { kind: "point", logoUrl: pointLogoUrl("o", "b", 1), brandColor: null });
  assert.equal(own.logoUrl, pointLogoUrl("o", "b", 1));
  assert.equal(own.brandColor, "#111111");
  assert.equal(own.name, "Сеть");
});

test("PDF читает загруженный логотип объекта только своей организации", () => {
  assert.equal(isOwnUploadedLogo("o1", pointLogoUrl("o1", "b1", 2)), true);
  assert.equal(isOwnUploadedLogo("o1", pointLogoUrl("o2", "b1", 2)), false);
  assert.equal(isOwnUploadedLogo("o1", pointQrIconUrl("o1", "b1", 2)), false);
  assert.equal(isOwnUploadedLogo("o1", "https://cdn.example.com/logo.png"), false);
});

test("a new file of an object never reuses an address served before a reset", () => {
  // Seconds since 2026-01-01: a file uploaded again after «Сделать как у всех» gets a new ?v=.
  const december = Date.UTC(2026, 11, 13, 12, 0, 0);
  assert.equal(brandFileStartVersion(december), Math.floor((december - BRAND_FILE_VERSION_EPOCH_MS) / 1000));
  assert.ok(brandFileStartVersion(december + 1000) > brandFileStartVersion(december));
  assert.ok(brandFileStartVersion(december) > 1);
  assert.equal(brandFileStartVersion(Date.UTC(2020, 0, 1)), 1);
  // Postgres integer.
  assert.ok(brandFileStartVersion(Date.UTC(2090, 0, 1)) < 2 ** 31 - 1);
  const server = readFileSync("src/lib/point-brand.server.ts", "utf8");
  assert.match(server, /create: \{ buildingId, kind, bytes, mime: file\.mime, version: brandFileStartVersion\(\) \}/);
  assert.match(server, /update: \{ bytes, mime: file\.mime, version: \{ increment: 1 \} \}/);
});

test("printed HACCP policy of an object: QR in the object's style, as the sheet's header", () => {
  const page = readFileSync("src/app/(dashboard)/production-control/haccp/policy/print/page.tsx", "utf8");
  assert.match(page, /loadPpkPrintOrg\(organizationId, scope\.buildingId\)/);
  assert.match(page, /loadPrintBrand\(organizationId, \{ buildingId: scope\.buildingId \}\)/);
});
