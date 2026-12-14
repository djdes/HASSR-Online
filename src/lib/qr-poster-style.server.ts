/**
 * Фирменный стиль карточек страницы «QR-коды» (server-only, 2026-12-14,
 * владелец: «сделай печать QR-плакатов в стиле каждого объекта»).
 *
 * Карточка — в стиле объекта своего кода (`QrPoster.buildingId`: объект
 * документа, цеха оборудования, здание помещения; основной QR — объект
 * экрана). Нет своего объекта — объект экрана. У объекта свой стиль — его
 * итоговый (`withPointBrand`: свой поверх общего); офис, объект без своего
 * стиля и «нет объекта» — стиль организации. То же правило, что у отдельного
 * QR (`GET /api/qr-fill/[kind]/[id]`).
 *
 * Стили объектов — одним запросом на страницу; центр QR (файлы значка и
 * логотипа) собирается один раз на каждый стиль, а не на каждую карточку.
 */

import { brandQrOptionsFor } from "@/lib/brand-qr-center.server";
import type { BrandQrOptions } from "@/lib/brand-qr";
import { db } from "@/lib/db";
import { hasOwnPointBrand, readPointBrand, withPointBrand } from "@/lib/point-brand";
import { POINT_BRAND_SELECT } from "@/lib/point-brand.server";
import { DEFAULT_PRINT_BRAND_SOURCE, resolvePrintBrand, type PrintBrand } from "@/lib/print-brand";
import { PRINT_BRAND_SELECT } from "@/lib/print-brand.server";

export type QrPosterStyle = {
  /** Объект со своим стилем, чей это стиль; null — стиль организации. */
  key: string | null;
  /** Шапка и цвета печати: логотип, сайт, цвета, «Ч/б». */
  brand: PrintBrand;
  /** Цвет рамки и центр кода. */
  qr: BrandQrOptions;
};

export type QrPosterStyles = {
  /** Стиль экрана: объекта экрана или организации. */
  page: QrPosterStyle;
  /** Стиль карточки, чей код — объекта `buildingId`; нет объекта — стиль экрана. */
  of(buildingId: string | null | undefined): Promise<QrPosterStyle>;
};

export async function loadQrPosterStyles(
  organizationId: string,
  options: { pointId?: string | null; mono?: boolean } = {},
): Promise<QrPosterStyles> {
  const [org, buildings] = await Promise.all([
    db.organization.findUnique({ where: { id: organizationId }, select: PRINT_BRAND_SELECT }),
    db.building.findMany({ where: { organizationId }, select: { id: true, kind: true, ...POINT_BRAND_SELECT } }),
  ]);
  const source = org ?? DEFAULT_PRINT_BRAND_SOURCE;
  // Объекты со своим стилем; офис — не объект, у него всегда стиль организации.
  const own = new Map(
    buildings
      .filter((building) => building.kind !== "office" && hasOwnPointBrand(readPointBrand(building)))
      .map((building) => [building.id, building]),
  );
  const cache = new Map<string, Promise<QrPosterStyle>>();
  const styleOf = (key: string | null): Promise<QrPosterStyle> => {
    let style = cache.get(key ?? "");
    if (!style) {
      const brand = resolvePrintBrand(key ? withPointBrand(source, own.get(key)) : source, { mono: options.mono });
      style = brandQrOptionsFor(organizationId, brand).then((qr) => ({ key, brand, qr }));
      cache.set(key ?? "", style);
    }
    return style;
  };
  const keyOf = (buildingId: string | null | undefined): string | null =>
    buildingId && own.has(buildingId) ? buildingId : null;
  const pointId = options.pointId ?? null;
  return {
    page: await styleOf(keyOf(pointId)),
    of: (buildingId) => styleOf(keyOf(buildingId ?? pointId)),
  };
}
