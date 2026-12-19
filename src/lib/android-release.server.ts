import { z } from "zod";
import { ANDROID_APK_FILE, ANDROID_APK_RELEASE_TAG, ANDROID_APK_URL } from "@/lib/app-links";
import { isAndroidApk, type AndroidApk } from "@/lib/android-update";

const RELEASE_API = `https://api.github.com/repos/djdes/HASSR-Online/releases/tags/${ANDROID_APK_RELEASE_TAG}`;
const published = z.object({
  tag_name: z.literal(ANDROID_APK_RELEASE_TAG),
  draft: z.literal(false),
  prerelease: z.literal(false),
  published_at: z.iso.datetime(),
  name: z.string(),
  assets: z.array(z.object({
    name: z.string(),
    browser_download_url: z.string(),
    state: z.string(),
    size: z.number(),
    digest: z.string().nullable(),
  })),
});

export function parseAndroidRelease(input: unknown): AndroidApk | null {
  const parsed = published.safeParse(input);
  if (!parsed.success) return null;
  // mobile-site-apk.yml uses a different title for the debug-key fallback.
  const title = /^WeSetup для Android (\d+(?:\.\d+){1,3}) \(сборка ([1-9]\d{0,8})\)$/.exec(parsed.data.name);
  if (!title) return null;
  const asset = parsed.data.assets.find(a => a.name === ANDROID_APK_FILE);
  if (!asset || asset.browser_download_url !== ANDROID_APK_URL || asset.state !== "uploaded"
      || asset.size <= 0 || !/^sha256:[a-f0-9]{64}$/.test(asset.digest ?? "")) return null;
  const release = { version: title[1], build: Number(title[2]), size: asset.size, sha256: asset.digest?.slice(7) };
  return isAndroidApk(release) ? release : null;
}

// Only the public release is authoritative. A version in the repository may
// still be building, unpublished or withdrawn. Never contact GitHub during SSR.
async function readRelease(): Promise<AndroidApk | null> {
  const response = await fetch(RELEASE_API, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "WeSetup-Android-Updates" },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  return response.ok ? parseAndroidRelease(await response.json()) : null;
}

export function createReleaseLookup(load = readRelease, now = Date.now) {
  let cached: Promise<AndroidApk | null> | undefined;
  let expires = 0;
  return () => {
    if (!cached || now() >= expires) {
      // Share the in-flight lookup and cache failures too, to bound public API usage.
      expires = now() + 5 * 60_000;
      cached = load().catch(() => null);
    }
    return cached;
  };
}

export const latestAndroidRelease = createReleaseLookup();
