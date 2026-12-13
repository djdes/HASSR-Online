/**
 * Own brand style of an object (owner, 2026-12-13: «фирменный стиль … как для
 * всех объектов, так и точечно для разных объектов разный стиль»).
 *
 * The organization's style is the style of every object. An object (`Building`,
 * not the office) may override any part of it; what it leaves empty follows the
 * organization. Two parts are taken as a whole so that two brands never mix:
 *
 * - own logo → the organization's QR icon is not used (the object's own icon,
 *   else its logo or monogram goes to the QR centre);
 * - own primary colour → the organization's secondary and background colours
 *   are not used (they are derived from the object's primary unless it sets its own).
 *
 * Pure functions, no DB and no DOM: the cabinet layout, print, PDF, QR pages and
 * the settings form all apply the same rules. Loading — `point-brand.server.ts`.
 * Spec: .agent/tasks/object-brand-style-2026-12-13/spec.md
 */

/** Brand fields shared by `Organization` and `Building` (on `Building` all nullable). */
export const BRAND_FIELD_KEYS = [
  "logoUrl",
  "qrIconUrl",
  "brandColor",
  "brandColor2",
  "brandColor3",
  "website",
  "qrBrandFrame",
  "qrCenterLogo",
  "brandCabinet",
] as const;

export type BrandFieldKey = (typeof BRAND_FIELD_KEYS)[number];

/** The organization's style (the style of all objects). */
export type OrgBrandFields = {
  logoUrl: string | null;
  qrIconUrl: string | null;
  brandColor: string | null;
  brandColor2: string | null;
  brandColor3: string | null;
  website: string | null;
  qrBrandFrame: boolean;
  qrCenterLogo: boolean;
  brandCabinet: boolean;
};

/** An object's own style: null — as the organization. */
export type PointBrandOverride = {
  logoUrl: string | null;
  qrIconUrl: string | null;
  brandColor: string | null;
  brandColor2: string | null;
  brandColor3: string | null;
  website: string | null;
  qrBrandFrame: boolean | null;
  qrCenterLogo: boolean | null;
  brandCabinet: boolean | null;
};

export const EMPTY_POINT_BRAND: PointBrandOverride = {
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

/** Start of the file versions (see `brandFileStartVersion`). */
export const BRAND_FILE_VERSION_EPOCH_MS = Date.UTC(2026, 0, 1);

/**
 * Version of a new logo/icon file of an object: seconds since 2026-01-01,
 * not 1. A file removed by «Сделать как у всех» and uploaded (or copied)
 * again gets a new `?v=` address, so a browser or proxy never shows the old
 * picture from its 5-minute cache. Re-uploads of an existing file increment it.
 * Fits a Postgres integer until ~2094.
 */
export function brandFileStartVersion(now: number = Date.now()): number {
  return Math.max(1, Math.floor((now - BRAND_FILE_VERSION_EPOCH_MS) / 1000));
}

/** Parts of a style, in the order of the settings page. */
export const POINT_BRAND_PARTS = ["logo", "colors", "site", "qr", "cabinet"] as const;
export type PointBrandPart = (typeof POINT_BRAND_PARTS)[number];

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const flag = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null);

/** A row of `Building` (or any object with these keys) → an object's own style. */
export function readPointBrand(row: Partial<Record<BrandFieldKey, unknown>> | null | undefined): PointBrandOverride {
  if (!row) return { ...EMPTY_POINT_BRAND };
  return {
    logoUrl: text(row.logoUrl),
    qrIconUrl: text(row.qrIconUrl),
    brandColor: text(row.brandColor),
    brandColor2: text(row.brandColor2),
    brandColor3: text(row.brandColor3),
    website: text(row.website),
    qrBrandFrame: flag(row.qrBrandFrame),
    qrCenterLogo: flag(row.qrCenterLogo),
    brandCabinet: flag(row.brandCabinet),
  };
}

/**
 * Which parts the object sets itself. The QR icon belongs to «logo» (it is the
 * square version of the logo), both QR switches — to «qr».
 */
export function pointBrandParts(point: Partial<PointBrandOverride> | null | undefined): PointBrandPart[] {
  const own = readPointBrand(point);
  const parts: PointBrandPart[] = [];
  if (own.logoUrl || own.qrIconUrl) parts.push("logo");
  if (own.brandColor || own.brandColor2 || own.brandColor3) parts.push("colors");
  if (own.website) parts.push("site");
  if (own.qrBrandFrame !== null || own.qrCenterLogo !== null) parts.push("qr");
  if (own.brandCabinet !== null) parts.push("cabinet");
  return parts;
}

export function hasOwnPointBrand(point: Partial<PointBrandOverride> | null | undefined): boolean {
  return pointBrandParts(point).length > 0;
}

/**
 * The object's style over the organization's. Returns the same object shape as
 * `org` (a Prisma row, a print source…) with the brand fields replaced; without
 * an own style — `org` itself.
 */
export function mergePointBrand<T extends Partial<OrgBrandFields>>(
  org: T,
  point: Partial<PointBrandOverride> | null | undefined,
): T {
  if (!point || !hasOwnPointBrand(point)) return org;
  const own = readPointBrand(point);
  const merged: Partial<OrgBrandFields> = {
    ...org,
    logoUrl: own.logoUrl ?? org.logoUrl ?? null,
    // The organization's square icon is its brand mark: an object with its own
    // logo puts its own icon (or its logo, or a monogram) in the QR centre.
    qrIconUrl: own.qrIconUrl ?? (own.logoUrl ? null : (org.qrIconUrl ?? null)),
    brandColor: own.brandColor ?? org.brandColor ?? null,
    // Own primary colour: secondary and background are derived from it, not
    // borrowed from the organization's palette.
    brandColor2: own.brandColor2 ?? (own.brandColor ? null : (org.brandColor2 ?? null)),
    brandColor3: own.brandColor3 ?? (own.brandColor ? null : (org.brandColor3 ?? null)),
    website: own.website ?? org.website ?? null,
    qrBrandFrame: own.qrBrandFrame ?? org.qrBrandFrame ?? true,
    qrCenterLogo: own.qrCenterLogo ?? org.qrCenterLogo ?? true,
    brandCabinet: own.brandCabinet ?? org.brandCabinet ?? false,
  };
  return merged as T;
}

/**
 * The style on a page of an object (a room or equipment QR page, an inspector
 * link): the organization's with the object's own over it. No object or the
 * office — the organization's.
 */
export function withPointBrand<T extends Partial<OrgBrandFields>>(
  org: T,
  building: ({ kind?: string | null } & Partial<Record<BrandFieldKey, unknown>>) | null | undefined,
): T {
  if (!building || building.kind === "office") return org;
  return mergePointBrand(org, readPointBrand(building));
}

/**
 * What the object would inherit from the organization for each field — the
 * hints «как у всех объектов» on the settings page. Same rules as the merge:
 * with an own logo there is no inherited icon, with an own primary colour no
 * inherited secondary and background.
 */
export function inheritedPointBrand(
  org: OrgBrandFields,
  point: Partial<PointBrandOverride> | null | undefined,
): OrgBrandFields {
  const own = readPointBrand(point);
  return {
    ...org,
    qrIconUrl: own.logoUrl ? null : org.qrIconUrl,
    brandColor2: own.brandColor ? null : org.brandColor2,
    brandColor3: own.brandColor ? null : org.brandColor3,
  };
}

/** Fields the PATCH of an object's style accepts (all — «как у всех» when empty). */
export type PointBrandPatchResult =
  | { ok: true; data: Partial<PointBrandOverride> }
  | { ok: false; errors: PointBrandPatchError[] };

export type PointBrandPatchError = "invalidBrandColor" | "invalidWebsite" | "invalidLogoUrl" | "noFields";

/** Same colour format as the organization's PATCH: #rgb, #rrggbb, #rrggbbaa. */
const HEX_COLOR = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const HTTP_URL = /^https?:\/\/[^\s"'<>]+$/i;

/**
 * Body of `PATCH /api/settings/buildings/[id]/brand`. A key that is absent is
 * left as it is; `null` or an empty string — back to the organization's value.
 * Files are not set here: an uploaded logo or icon has its own endpoint, so the
 * only file address accepted is the object's own current one (`ownFiles`).
 */
export function parsePointBrandPatch(
  body: unknown,
  options: {
    normalizeWebsite: (raw: unknown) => string | null;
    /** The object's current file addresses: a form may send them back unchanged. */
    ownFiles?: { logoUrl?: string | null; qrIconUrl?: string | null };
  },
): PointBrandPatchResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, errors: ["noFields"] };
  const input = body as Record<string, unknown>;
  const data: Partial<PointBrandOverride> = {};
  const errors = new Set<PointBrandPatchError>();
  const cleared = (value: unknown) => value === null || (typeof value === "string" && value.trim() === "");

  for (const key of ["brandColor", "brandColor2", "brandColor3"] as const) {
    if (!(key in input)) continue;
    const value = input[key];
    if (cleared(value)) data[key] = null;
    else if (typeof value === "string" && HEX_COLOR.test(value.trim())) data[key] = value.trim();
    else errors.add("invalidBrandColor");
  }
  if ("website" in input) {
    const value = input.website;
    if (cleared(value)) data.website = null;
    else {
      const site = options.normalizeWebsite(value);
      if (site === null) errors.add("invalidWebsite");
      else data.website = site;
    }
  }
  if ("logoUrl" in input) {
    const value = input.logoUrl;
    if (cleared(value)) data.logoUrl = null;
    else if (typeof value === "string" && value.trim() === (options.ownFiles?.logoUrl ?? "").trim()) data.logoUrl = value.trim();
    else if (typeof value === "string" && HTTP_URL.test(value.trim()) && value.trim().length <= 500) data.logoUrl = value.trim();
    else errors.add("invalidLogoUrl");
  }
  for (const key of ["qrBrandFrame", "qrCenterLogo", "brandCabinet"] as const) {
    if (!(key in input)) continue;
    const value = input[key];
    if (value === null || typeof value === "boolean") data[key] = value;
  }
  if (errors.size > 0) return { ok: false, errors: [...errors] };
  if (Object.keys(data).length === 0) return { ok: false, errors: ["noFields"] };
  return { ok: true, data };
}

/**
 * What «Применить к другим объектам» writes to a target: every field of the
 * source's own style; the files are copied separately (each object keeps its
 * own copy), so file addresses are left to the copy step.
 */
export function pointBrandCopyFields(source: PointBrandOverride): Omit<PointBrandOverride, "logoUrl" | "qrIconUrl"> {
  return {
    brandColor: source.brandColor,
    brandColor2: source.brandColor2,
    brandColor3: source.brandColor3,
    website: source.website,
    qrBrandFrame: source.qrBrandFrame,
    qrCenterLogo: source.qrCenterLogo,
    brandCabinet: source.brandCabinet,
  };
}
