/**
 * Own brand style of an object — database side (2026-12-13). Rules —
 * `point-brand.ts`; addresses of files — `org-logo-file.ts`.
 *
 * Files (`BuildingBrandFile`) belong to one object: «Применить к другим
 * объектам» copies the bytes, so removing a logo on one object never removes
 * it on another (the lesson of 2026-11-01: a brand is not shared by pointer).
 */

import { db } from "@/lib/db";
import { readOrgLogo } from "@/lib/org-logo";
import { readOrgQrIcon } from "@/lib/org-qr-icon";
import { parseBrandAssetUrl, pointLogoUrl, pointQrIconUrl } from "@/lib/org-logo-file";
import {
  EMPTY_POINT_BRAND,
  brandFileStartVersion,
  pointBrandCopyFields,
  readPointBrand,
  type PointBrandOverride,
} from "@/lib/point-brand";

/** Brand fields of `Building` (Prisma `select`). */
export const POINT_BRAND_SELECT = {
  logoUrl: true,
  qrIconUrl: true,
  brandColor: true,
  brandColor2: true,
  brandColor3: true,
  website: true,
  qrBrandFrame: true,
  qrCenterLogo: true,
  brandCabinet: true,
} as const;

export type PointBrandFileKind = "logo" | "icon";

/** File column of `Building` for a kind of file. */
const FILE_COLUMN = { logo: "logoUrl", icon: "qrIconUrl" } as const;

/**
 * The object's own style; null — no object, not this organization's object or
 * the office (the office is not an object: it always shows the organization).
 */
export async function loadPointBrand(
  organizationId: string,
  buildingId: string | null | undefined,
): Promise<PointBrandOverride | null> {
  if (!buildingId) return null;
  const row = await db.building.findFirst({
    where: { id: buildingId, organizationId },
    select: { kind: true, ...POINT_BRAND_SELECT },
  });
  if (!row || row.kind === "office") return null;
  return readPointBrand(row);
}

/** Save a file and point the object's column at it. */
export async function setPointBrandFile(
  organizationId: string,
  buildingId: string,
  kind: PointBrandFileKind,
  file: { bytes: Uint8Array; mime: string },
): Promise<string> {
  // Prisma Bytes wants a Uint8Array over an ArrayBuffer — the copy detaches it from the Blob.
  const bytes = Uint8Array.from(file.bytes);
  const row = await db.buildingBrandFile.upsert({
    where: { buildingId_kind: { buildingId, kind } },
    // A new file never reuses an address served before a reset (see brandFileStartVersion).
    create: { buildingId, kind, bytes, mime: file.mime, version: brandFileStartVersion() },
    update: { bytes, mime: file.mime, version: { increment: 1 } },
    select: { version: true },
  });
  const url = kind === "logo" ? pointLogoUrl(organizationId, buildingId, row.version) : pointQrIconUrl(organizationId, buildingId, row.version);
  await db.building.update({ where: { id: buildingId }, data: kind === "logo" ? { logoUrl: url } : { qrIconUrl: url } });
  return url;
}

/**
 * Save fields of the object's own style (the PATCH of the settings page).
 * A logo given as a link, or cleared, replaces an uploaded file: the file goes.
 */
export async function updatePointBrand(
  buildingId: string,
  data: Partial<PointBrandOverride>,
): Promise<PointBrandOverride> {
  const row = await db.building.update({ where: { id: buildingId }, data, select: POINT_BRAND_SELECT });
  if ("logoUrl" in data && parseBrandAssetUrl(data.logoUrl)?.owner !== "point") {
    await db.buildingBrandFile.deleteMany({ where: { buildingId, kind: "logo" } });
  }
  return readPointBrand(row);
}

/** Remove the object's own logo (file and link) or icon: back to the organization's. */
export async function removePointBrandFile(buildingId: string, kind: PointBrandFileKind): Promise<void> {
  await db.$transaction([
    db.buildingBrandFile.deleteMany({ where: { buildingId, kind } }),
    db.building.update({ where: { id: buildingId }, data: kind === "logo" ? { logoUrl: null } : { qrIconUrl: null } }),
  ]);
}

/** File of an object — only if the object really is this organization's. */
export async function readPointBrandFile(
  organizationId: string,
  buildingId: string,
  kind: PointBrandFileKind,
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const row = await db.buildingBrandFile.findFirst({
    where: { buildingId, kind, building: { organizationId } },
    select: { bytes: true, mime: true },
  });
  return row ? { bytes: new Uint8Array(row.bytes), mime: row.mime } : null;
}

/**
 * Bytes of a logo or icon by its address in a style — for PDF and the QR
 * centre. Only files of this organization (its own or one of its objects');
 * links and other organizations' files are not read (SSRF, no shared brand).
 */
export async function readBrandAssetFile(
  organizationId: string,
  url: string | null | undefined,
  kind: PointBrandFileKind,
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const asset = parseBrandAssetUrl(url);
  if (!asset || asset.kind !== kind || asset.organizationId !== organizationId) return null;
  if (asset.owner === "organization") return kind === "logo" ? readOrgLogo(organizationId) : readOrgQrIcon(organizationId);
  return readPointBrandFile(organizationId, asset.buildingId, kind);
}

/** Drop everything own of the objects: fields and files. Returns how many objects changed. */
export async function resetPointBrands(organizationId: string, buildingIds: readonly string[]): Promise<number> {
  const targets = await db.building.findMany({
    where: { id: { in: [...buildingIds] }, organizationId, kind: { not: "office" } },
    select: { id: true },
  });
  const ids = targets.map((row) => row.id);
  if (ids.length === 0) return 0;
  await db.$transaction([
    db.buildingBrandFile.deleteMany({ where: { buildingId: { in: ids } } }),
    db.building.updateMany({ where: { id: { in: ids } }, data: { ...EMPTY_POINT_BRAND } }),
  ]);
  return ids.length;
}

/**
 * «Применить к другим объектам»: the source's own style replaces the targets'
 * own style. Uploaded files are copied (each target gets its own file and
 * address); a logo link is copied as a link. Returns the ids changed.
 */
export async function copyPointBrand(
  organizationId: string,
  sourceId: string,
  targetIds: readonly string[],
): Promise<string[]> {
  const source = await db.building.findFirst({
    where: { id: sourceId, organizationId, kind: { not: "office" } },
    select: { id: true, ...POINT_BRAND_SELECT, brandFiles: { select: { kind: true, bytes: true, mime: true } } },
  });
  if (!source) return [];
  const targets = await db.building.findMany({
    where: { id: { in: targetIds.filter((id) => id !== sourceId) }, organizationId, kind: { not: "office" } },
    select: { id: true },
  });
  const own = readPointBrand(source);
  const files = new Map(source.brandFiles.map((file) => [file.kind, file]));
  const sourceAsset = (url: string | null, kind: PointBrandFileKind) => {
    const asset = parseBrandAssetUrl(url);
    return asset?.owner === "point" && asset.kind === kind && asset.buildingId === source.id ? files.get(kind) ?? null : null;
  };
  const logoFile = sourceAsset(own.logoUrl, "logo");
  const iconFile = sourceAsset(own.qrIconUrl, "icon");

  const changed: string[] = [];
  for (const target of targets) {
    const data: Partial<PointBrandOverride> = { ...pointBrandCopyFields(own) };
    for (const [kind, file, value] of [
      ["logo", logoFile, own.logoUrl],
      ["icon", iconFile, own.qrIconUrl],
    ] as const) {
      if (file) {
        data[FILE_COLUMN[kind]] = await setPointBrandFile(organizationId, target.id, kind, {
          bytes: new Uint8Array(file.bytes),
          mime: file.mime,
        });
      } else {
        // A link (logo) is copied as it is; no own file — the target's file goes too.
        await db.buildingBrandFile.deleteMany({ where: { buildingId: target.id, kind } });
        data[FILE_COLUMN[kind]] = value && !parseBrandAssetUrl(value) ? value : null;
      }
    }
    await db.building.update({ where: { id: target.id }, data });
    changed.push(target.id);
  }
  return changed;
}
