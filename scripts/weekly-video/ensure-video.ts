import { createWriteStream, existsSync, statSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import type { AgentConfig } from "./agent-config";

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Локальный путь MP4 выпуска: workDir/videos/<id>.mp4. Небезопасный id отклоняется. */
export function localVideoPath(workDir: string, id: string): string {
  if (!SAFE_ID.test(id)) throw new Error("Некорректный id выпуска");
  return path.join(workDir, "videos", `${id}.mp4`);
}

/** URL скачивания MP4 для Rutube с сервера (аренда Rutube-задачи в query). */
export function videoDownloadUrl(siteUrl: string, id: string, lease: string): string {
  const q = new URLSearchParams({ id, lease });
  return `${siteUrl.replace(/\/$/, "")}/api/weekly-video/agent/video?${q}`;
}

/**
 * Возвращает путь к локальному MP4; если файла нет (очистили) — скачивает с сервера
 * во временный `.part` и переименовывает после проверки размера.
 */
export async function ensureLocalVideo(id: string, lease: string, cfg: Pick<AgentConfig, "siteUrl" | "token" | "workDir">): Promise<string> {
  const target = localVideoPath(cfg.workDir, id);
  if (existsSync(target) && statSync(target).size > 0) return target;
  await mkdir(path.dirname(target), { recursive: true });
  const response = await fetch(videoDownloadUrl(cfg.siteUrl, id, lease), { headers: { authorization: `Bearer ${cfg.token}` } });
  if (!response.ok || !response.body) throw new Error(`Скачивание видео не удалось: HTTP ${response.status}`);
  const part = `${target}.part`;
  try {
    await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(part));
    const expected = Number(response.headers.get("content-length") ?? 0);
    const size = statSync(part).size;
    if (size === 0 || (expected > 0 && size !== expected)) throw new Error("Видео скачано не полностью");
    await rename(part, target);
  } catch (error) {
    await rm(part, { force: true });
    throw error;
  }
  return target;
}
