/**
 * Keeps the single wesetup.ru link inside a GGL article in line with its slot.
 *
 * GoGetLinks refuses an article order unless the article holds exactly the slot's
 * link (canonical URL + anchor). A slot can be re-targeted or get a new anchor
 * after its article was written, so the link is rewritten rather than left stale.
 */

const LINK_RE = /<a\b([^>]*?)\bhref\s*=\s*(["'])(.*?)\2([^>]*)>([\s\S]*?)<\/a>/gi;

function isWesetupHref(href: string): boolean {
  try {
    return new URL(href, "https://wesetup.ru").hostname.replace(/^www\./, "") === "wesetup.ru";
  } catch {
    return false;
  }
}

function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export type ArticleLinkAlignment =
  | { status: "ok"; bodyHtml: string }
  | { status: "rewritten"; bodyHtml: string; previous: { href: string; anchor: string } }
  | { status: "no_link" | "several_links"; bodyHtml: string };

export function alignArticleLinkWithSlot(
  bodyHtml: string,
  canonicalTarget: string,
  anchor: string,
): ArticleLinkAlignment {
  const links = [...bodyHtml.matchAll(LINK_RE)].filter((m) => isWesetupHref(m[3] ?? ""));
  const wanted = plainText(anchor);
  if (links.some((m) => m[3] === canonicalTarget && plainText(m[5] ?? "") === wanted)) {
    return { status: "ok", bodyHtml };
  }
  if (links.length === 0) return { status: "no_link", bodyHtml };
  if (links.length > 1) return { status: "several_links", bodyHtml };
  const [match] = links;
  const [whole, before, quote, href, after, inner] = match as unknown as string[];
  const replacement = `<a${before}href=${quote}${canonicalTarget}${quote}${after}>${escapeHtml(anchor.trim())}</a>`;
  const index = match!.index ?? bodyHtml.indexOf(whole!);
  return {
    status: "rewritten",
    bodyHtml: bodyHtml.slice(0, index) + replacement + bodyHtml.slice(index + whole!.length),
    previous: { href: href!, anchor: plainText(inner!) },
  };
}

export function describeArticleLinkProblem(
  status: "no_link" | "several_links",
  targetPath: string,
  anchor: string,
): string {
  return status === "no_link"
    ? `В статье нет ссылки на wesetup.ru. Откройте «Статья / ТЗ» и вставьте ссылку на ${targetPath} с анкором «${anchor}».`
    : `В статье несколько ссылок на wesetup.ru — GoGetLinks примет только одну. Откройте «Статья / ТЗ» и оставьте одну ссылку на ${targetPath} с анкором «${anchor}».`;
}
