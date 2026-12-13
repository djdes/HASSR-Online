/**
 * Логотип организации: адрес и проверка файла — без БД, чтобы читать
 * из любого места и тестировать. Сохранение — `lib/org-logo.ts`.
 *
 * Проверка та же, что у логотипа партнёра (`lib/partners/validation.ts`):
 * PNG по заголовку или SVG после очистки. PNG ужимает браузер перед
 * загрузкой (`prepareLogo` в `components/partner/logo-uploader.tsx`).
 */

import { checkLogoBytes } from "@/lib/partners/validation";
import { sanitizeSvg } from "@/lib/partners/svg-sanitize";

export const ORG_LOGO_PATH_PATTERN = /^\/api\/org-assets\/[A-Za-z0-9_-]+\/logo(\?v=\d+)?$/;

export function orgLogoUrl(organizationId: string, version: number): string {
  return `/api/org-assets/${organizationId}/logo?v=${version}`;
}

/**
 * Чей загруженный файл логотипа стоит по адресу: id организации из
 * `/api/org-assets/<id>/logo`, для внешней ссылки или пустого — null.
 * Адрес чужой организации у себя значит общий файл: смена логотипа там
 * меняла его и здесь (2026-11-01, «фирменный стиль не делится»).
 */
export function orgLogoAssetOwner(logoUrl: string | null | undefined): string | null {
  if (!logoUrl || !ORG_LOGO_PATH_PATTERN.test(logoUrl)) return null;
  return logoUrl.split("/")[3] ?? null;
}

export type PreparedOrgLogo =
  | { ok: true; bytes: Uint8Array; mime: string }
  | { ok: false; error: string };

export function prepareOrgLogo(bytes: Uint8Array, declaredMime: string): PreparedOrgLogo {
  const check = checkLogoBytes(bytes, declaredMime);
  if (!check.ok) return { ok: false, error: check.error };
  if (check.mime !== "image/svg+xml") return { ok: true, bytes, mime: check.mime };
  const clean = sanitizeSvg(new TextDecoder("utf-8").decode(bytes));
  if (!clean.ok) return { ok: false, error: clean.error };
  return { ok: true, bytes: new TextEncoder().encode(clean.svg), mime: check.mime };
}

export const ORG_QR_ICON_PATH_PATTERN = /^\/api\/org-assets\/[A-Za-z0-9_-]+\/icon(\?v=\d+)?$/;

/** Значок для центра QR: тот же способ раздачи, что у логотипа. */
export function orgQrIconUrl(organizationId: string, version: number): string {
  return `/api/org-assets/${organizationId}/icon?v=${version}`;
}

/*
 * Own brand files of an object (2026-12-13, `point-brand.ts`): served like the
 * organization's logo, one file per object and kind.
 */
export const POINT_LOGO_PATH_PATTERN = /^\/api\/org-assets\/[A-Za-z0-9_-]+\/point-logo\/[A-Za-z0-9_-]+(\?v=\d+)?$/;
export const POINT_QR_ICON_PATH_PATTERN = /^\/api\/org-assets\/[A-Za-z0-9_-]+\/point-icon\/[A-Za-z0-9_-]+(\?v=\d+)?$/;

export function pointLogoUrl(organizationId: string, buildingId: string, version: number): string {
  return `/api/org-assets/${organizationId}/point-logo/${buildingId}?v=${version}`;
}

export function pointQrIconUrl(organizationId: string, buildingId: string, version: number): string {
  return `/api/org-assets/${organizationId}/point-icon/${buildingId}?v=${version}`;
}

/** Logo or QR icon file the cabinet stores itself: the organization's or one object's. */
export type BrandAsset =
  | { owner: "organization"; kind: "logo" | "icon"; organizationId: string }
  | { owner: "point"; kind: "logo" | "icon"; organizationId: string; buildingId: string };

/**
 * Which stored file an address points to. An external link, an empty value or
 * any other path — null: the server never fetches those (SSRF).
 */
export function parseBrandAssetUrl(url: string | null | undefined): BrandAsset | null {
  const value = url?.trim();
  if (!value) return null;
  const parts = value.split("?")[0].split("/");
  // ["", "api", "org-assets", "<org>", "logo" | "icon" | "point-logo" | "point-icon", "<building>"?]
  const organizationId = parts[3] ?? "";
  if (ORG_LOGO_PATH_PATTERN.test(value)) return { owner: "organization", kind: "logo", organizationId };
  if (ORG_QR_ICON_PATH_PATTERN.test(value)) return { owner: "organization", kind: "icon", organizationId };
  if (POINT_LOGO_PATH_PATTERN.test(value)) return { owner: "point", kind: "logo", organizationId, buildingId: parts[5] ?? "" };
  if (POINT_QR_ICON_PATH_PATTERN.test(value)) return { owner: "point", kind: "icon", organizationId, buildingId: parts[5] ?? "" };
  return null;
}

/** An uploaded logo file (the organization's or an object's) — a path, not a link. */
export function isUploadedLogoPath(url: string | null | undefined): boolean {
  return parseBrandAssetUrl(url)?.kind === "logo";
}
