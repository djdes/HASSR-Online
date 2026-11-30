export const GGL_CATALOG_URL = "https://gogetlinks.net/searchSites";

export function gglPersonalMessageUrl(pmOpen: boolean | null, campaignId: number | null, siteId: number): string | null {
  if (pmOpen !== true || !campaignId || !Number.isSafeInteger(campaignId) || campaignId <= 0 || !Number.isSafeInteger(siteId) || siteId <= 0) return null;
  return `https://gogetlinks.net/privateMessage/personal/comp_id/${campaignId}/site_id/${siteId}`;
}

export async function copyAndOpenGgl(
  text: string,
  href: string,
  copy: (text: string) => Promise<void>,
  open: (href: string) => void,
): Promise<void> {
  let copying: Promise<void>;
  try {
    copying = text ? copy(text) : Promise.resolve();
  } catch (error) {
    copying = Promise.reject(error);
  }
  // Keep window.open inside the click gesture even when clipboard access is slow.
  open(href);
  await copying;
}
