import { withUtm } from "./script";

/** YouTube: описание — до 5000 БАЙТ, `<` и `>` в названии, описании и тегах отклоняются. */

export const YOUTUBE_DESCRIPTION_MAX_BYTES = 4900;
const LINK = /https?:\/\/(?:www\.)?wesetup\.ru\S*/i;

export const stripAngles = (value: string): string => value.replace(/[<>]/g, "");

function cutBytes(text: string, maxBytes: number): string {
  let out = "";
  let used = 0;
  for (const ch of text) {
    const size = Buffer.byteLength(ch, "utf8");
    if (used + size > maxBytes) break;
    out += ch;
    used += size;
  }
  return out;
}

/** Описание для YouTube: без угловых скобок, со ссылкой с UTM, ≤ maxBytes; режется текст, а не ссылка. */
export function youtubeDescription(description: string, weekKey: string, maxBytes = YOUTUBE_DESCRIPTION_MAX_BYTES): string {
  const full = withUtm(stripAngles(description), weekKey);
  if (Buffer.byteLength(full, "utf8") <= maxBytes) return full;
  const match = LINK.exec(full);
  if (!match) return cutBytes(full, maxBytes).trimEnd();
  const link = match[0];
  const tail = `\n\n${link}`;
  const body = cutBytes(full.slice(0, match.index).trimEnd(), Math.max(0, maxBytes - Buffer.byteLength(tail, "utf8"))).trimEnd();
  return body ? `${body}${tail}` : link;
}

export function youtubeSnippet(row: { title: string | null; description: string | null; tags: string[]; weekKey: string }) {
  return {
    title: stripAngles(row.title ?? row.weekKey).trim().slice(0, 100),
    description: youtubeDescription(row.description ?? "", row.weekKey),
    tags: row.tags.map((t) => stripAngles(t).trim()).filter(Boolean),
  };
}
