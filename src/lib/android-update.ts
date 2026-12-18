import { compareAppVersion } from "@/lib/mobile-app";

export type AndroidRelease = { version: string; build: number };
export type AndroidApk = AndroidRelease & { size: number; sha256: string };

export function isAndroidApk(value: unknown): value is AndroidApk {
  if (!isAndroidRelease(value)) return false;
  const { size, sha256 } = value as Partial<AndroidApk>;
  return typeof size === "number" && Number.isSafeInteger(size) && size > 0 && size <= 128 * 1024 * 1024
    && typeof sha256 === "string" && /^[0-9a-f]{64}$/.test(sha256);
}

export function isAndroidRelease(value: unknown): value is AndroidRelease {
  if (!value || typeof value !== "object") return false;
  const { version, build } = value as Partial<AndroidRelease>;
  return typeof version === "string" && /^\d{1,9}(?:\.\d{1,9}){1,3}$/.test(version)
    && typeof build === "number" && Number.isSafeInteger(build) && build > 0 && build < 1_000_000_000;
}

export function newerAndroidRelease(
  installed: { version: string; build?: number },
  release: AndroidRelease,
): boolean {
  const diff = compareAppVersion(release.version, installed.version);
  // Older shells report only the version in the user agent. Never offer a
  // downgrade or a build that Android would refuse to install over this one.
  return installed.build === undefined ? diff > 0 : diff >= 0 && release.build > installed.build;
}

export const UPDATE_REMINDER_MS = 24 * 60 * 60 * 1000;

export function reminderKey(release: AndroidRelease): string {
  return `wesetup:apk:later:${release.version}:${release.build}`;
}

export function reminderPending(until: number, now: number): boolean {
  return until > now && until <= now + UPDATE_REMINDER_MS;
}
