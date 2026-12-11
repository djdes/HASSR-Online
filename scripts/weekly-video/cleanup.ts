/** Уборка локальных файлов агента: MP4/JPG старше 14 дней (по mtime), кроме текущего выпуска. */
import { readdirSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";

export const LOCAL_KEEP_DAYS = 14;

/** Чистая часть: какие из файлов (имя + mtime) пора удалить. */
export function staleLocalFiles(entries: { name: string; mtimeMs: number }[], nowMs: number, keepId: string | null): string[] {
  const limit = LOCAL_KEEP_DAYS * 86_400_000;
  return entries
    .filter((e) => /\.(mp4|jpg)$/i.test(e.name) && nowMs - e.mtimeMs > limit && !(keepId && e.name.startsWith(`${keepId}.`)))
    .map((e) => e.name);
}

export function cleanupLocalVideos(dir: string, keepId: string | null, log: (m: string) => void, nowMs = Date.now()): void {
  try {
    const entries = readdirSync(dir).map((name) => ({ name, mtimeMs: statSync(path.join(dir, name)).mtimeMs }));
    for (const name of staleLocalFiles(entries, nowMs, keepId)) {
      unlinkSync(path.join(dir, name));
      log(`cleanup: удалён ${name}`);
    }
  } catch {
    /* папки может не быть, файл мог быть занят — уборка не должна ронять агента */
  }
}
