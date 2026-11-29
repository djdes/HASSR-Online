const PROVIDERS = ["similarweb.com", "similarweb.io", "similarcdn.com", "awswaf.com", "amazonaws.com", "cloudfront.net", "google.com", "gstatic.com", "googleapis.com", "googleusercontent.com", "recaptcha.net", "hcaptcha.com", "auth0.com", "microsoftonline.com", "live.com", "linkedin.com", "licdn.com"];

export function isSimilarwebBrowserUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password && (!url.port || url.port === "443") && PROVIDERS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
  } catch { return false; }
}

export const SIMILARWEB_LOGIN_TTL_MS = 15 * 60_000;
export const SIMILARWEB_LOGIN_VIEWPORT = { width: 1280, height: 800 };

export function ownsSimilarwebLogin(ownerId: string, userId: string, expiresAt: number, now = Date.now()): boolean {
  return ownerId === userId && expiresAt > now;
}
