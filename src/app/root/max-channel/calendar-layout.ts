import { plainText } from "@/lib/smm/quality";

export function monthCells(start: string, days: string[]): Array<string | null> {
  const offset = (new Date(`${start}T12:00:00+03:00`).getUTCDay() + 6) % 7;
  const cells: Array<string | null> = [...Array<null>(offset).fill(null), ...days];
  while (cells.length % 7) cells.push(null);
  return cells;
}

export function groupCalendarPosts<T extends { id: string; groupingId?: string | null }>(posts: T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const post of posts) {
    const key = post.groupingId ? `group:${post.groupingId}` : `post:${post.id}`;
    groups.set(key, [...(groups.get(key) ?? []), post]);
  }
  return [...groups.values()];
}

export const calendarPreview = (text: string) => plainText(text).replace(/\s+/g, " ").trim();
