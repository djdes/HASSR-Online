/**
 * Загрузка фирменного стиля печати организации (`print-brand.ts`).
 * Один `select` — без байтов логотипа и значка.
 *
 * С объектом (2026-12-13, `point-brand.ts`): свой стиль объекта поверх
 * стиля организации — плакаты, QR и таблички этого объекта.
 */

import { db } from "@/lib/db";
import { mergePointBrand } from "@/lib/point-brand";
import { loadPointBrand } from "@/lib/point-brand.server";
import {
  DEFAULT_PRINT_BRAND_SOURCE,
  resolvePrintBrand,
  type PrintBrand,
  type PrintBrandSource,
} from "@/lib/print-brand";

export const PRINT_BRAND_SELECT = {
  name: true,
  logoUrl: true,
  qrIconUrl: true,
  brandColor: true,
  brandColor2: true,
  brandColor3: true,
  website: true,
  qrBrandFrame: true,
  qrCenterLogo: true,
} as const;

/** Стиль организации; с `buildingId` — с наложенным своим стилем объекта. */
export async function loadPrintBrandSource(
  organizationId: string,
  buildingId: string | null = null,
): Promise<PrintBrandSource> {
  const [org, point] = await Promise.all([
    db.organization.findUnique({
      where: { id: organizationId },
      select: PRINT_BRAND_SELECT,
    }),
    loadPointBrand(organizationId, buildingId),
  ]);
  return org ? mergePointBrand(org, point) : DEFAULT_PRINT_BRAND_SOURCE;
}

export async function loadPrintBrand(
  organizationId: string,
  options: { mono?: boolean; buildingId?: string | null } = {},
): Promise<PrintBrand> {
  return resolvePrintBrand(await loadPrintBrandSource(organizationId, options.buildingId ?? null), options);
}
