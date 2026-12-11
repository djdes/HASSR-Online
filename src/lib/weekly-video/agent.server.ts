import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { appendFile, mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { notifyPlatformAdmin } from "@/lib/platform-admin";
import { privateMediaPath } from "@/lib/smm/media-storage.server";

import { MAX_CHUNK_BYTES, RENDER_EXHAUSTED_ERROR, acceptChunk, renderAttemptsExhausted } from "./chunks";
import { slidesHash } from "./render-hash";
import { hasEncryptionKey } from "./crypto.server";
import type { VideoScript } from "./script";
import { AGENT_SEEN_KEY, RUTUBE_STATUS_KEY, connectedPlatforms } from "./service.server";
import { overallStatus, type PlatformState, type PlatformStatus } from "./state";

export const AGENT_HASH_KEY = "weeklyVideo.agentHash";
const LEASE_MS = 15 * 60_000;
const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;
const MAX_COVER_BYTES = 10 * 1024 * 1024;

export class AgentHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// ─────────────────────────────── токен ───────────────────────────────

/** Выдаёт новый токен агента (прежний перестаёт работать). Без VIDEO_ENCRYPTION_KEY отказывает. */
/** `actorId` — кто выдал (в PlatformSetting нет колонки автора, пишем в журнал). */
export async function issueAgentToken(actorId: string): Promise<string> {
  if (!hasEncryptionKey()) throw new Error("Не задан VIDEO_ENCRYPTION_KEY");
  const token = randomBytes(32).toString("hex");
  console.info("[weekly-video] agent token issued by", actorId);
  await db.platformSetting.upsert({
    where: { key: AGENT_HASH_KEY },
    create: { key: AGENT_HASH_KEY, value: sha256(token) },
    update: { value: sha256(token) },
  });
  return token;
}

/** Bearer-токен агента верен; заодно отмечает «агент на связи». */
export async function checkAgent(request: Request): Promise<boolean> {
  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!presented) return false;
  const row = await db.platformSetting.findUnique({ where: { key: AGENT_HASH_KEY } });
  if (!row?.value || !safeEqualHex(sha256(presented), row.value)) return false;
  const value = new Date().toISOString();
  await db.platformSetting
    .upsert({ where: { key: AGENT_SEEN_KEY }, create: { key: AGENT_SEEN_KEY, value }, update: { value } })
    .catch(() => undefined);
  return true;
}

/** Обёртка маршрута: без токена — 401 без деталей, AgentHttpError — в JSON. */
export function withAgent(handler: (request: Request) => Promise<Response>) {
  return async (request: Request): Promise<Response> => {
    try {
      if (!(await checkAgent(request))) return new NextResponse(null, { status: 401 });
      return await handler(request);
    } catch (error) {
      if (error instanceof AgentHttpError) return NextResponse.json({ error: error.message, ...error.extra }, { status: error.status });
      console.error("[weekly-video agent]", error);
      return NextResponse.json({ error: "Ошибка сервера" }, { status: 500 });
    }
  };
}

// ─────────────────────────────── рендер ───────────────────────────────

export type ClaimedRender = { id: string; lease: string; script: VideoScript; weekKey: string; voiceEnabled: boolean };

export async function claimRender(now: Date = new Date()): Promise<ClaimedRender | null> {
  const claimable: Prisma.WeeklyVideoWhereInput = {
    script: { not: Prisma.DbNull },
    OR: [{ status: "render" }, { status: "rendering", leaseUntil: { lt: now } }],
  };
  for (let i = 0; i < 3; i++) {
    const row = await db.weeklyVideo.findFirst({ where: claimable, orderBy: { createdAt: "asc" } });
    if (!row) return null;
    // Те же условия, что и при выборе: параллельный агент проиграет.
    const same = { id: row.id, updatedAt: row.updatedAt, OR: [{ status: "render" }, { status: "rendering", leaseUntil: { lt: now } }] };
    if (renderAttemptsExhausted(row.attempts)) {
      const failed = await db.weeklyVideo.updateMany({
        where: same,
        data: { status: "failed", error: RENDER_EXHAUSTED_ERROR, leaseHash: null, leaseUntil: null, progress: null, message: null },
      });
      if (failed.count) {
        await notifyPlatformAdmin(
          `⚠️ Еженедельное видео за неделю ${row.weekKey} не собрано: ${RENDER_EXHAUSTED_ERROR}. Откройте /root/max-channel.`,
          { kind: "weekly-video", dedupeKey: `weekly-video-render-failed:${row.id}` },
        ).catch(() => {});
      }
      continue;
    }
    const lease = randomBytes(24).toString("hex");
    const won = await db.weeklyVideo.updateMany({
      where: same,
      data: {
        status: "rendering",
        leaseHash: sha256(lease),
        leaseUntil: new Date(now.getTime() + LEASE_MS),
        attempts: { increment: 1 },
        progress: 0,
        message: null,
        error: null,
      },
    });
    if (won.count) return { id: row.id, lease, script: row.script as unknown as VideoScript, weekKey: row.weekKey, voiceEnabled: row.voiced };
  }
  return null;
}

export async function assertLease(id: string, lease: string) {
  const row = id && lease ? await db.weeklyVideo.findUnique({ where: { id } }) : null;
  if (!row || row.status !== "rendering" || !row.leaseHash || !safeEqualHex(sha256(lease), row.leaseHash)) {
    throw new AgentHttpError(409, "Аренда недействительна");
  }
  return row;
}

export async function heartbeat(id: string, lease: string, progress: number, message: string): Promise<void> {
  await assertLease(id, lease);
  const pct = Number.isFinite(progress) ? Math.max(0, Math.min(100, Math.round(progress))) : 0;
  const won = await db.weeklyVideo.updateMany({
    where: { id, status: "rendering", leaseHash: sha256(lease) },
    data: { leaseUntil: new Date(Date.now() + LEASE_MS), progress: pct, message: String(message ?? "").slice(0, 200) },
  });
  if (!won.count) throw new AgentHttpError(409, "Аренда недействительна");
}

// ─────────────────────────────── файлы ───────────────────────────────

const EXT = { video: "mp4", cover: "jpg" } as const;
type FileKind = keyof typeof EXT;
const partPath = (id: string, kind: FileKind) => privateMediaPath(`weekly-video/${id}.${EXT[kind]}.part`);
const finalPath = (id: string, kind: FileKind) => privateMediaPath(`weekly-video/${id}.${EXT[kind]}`);

async function sizeOf(path: string): Promise<number> {
  return stat(path).then((s) => s.size, () => 0);
}

export async function receiveChunk(input: { id: string; lease: string; kind: string; offset: number; total: number; body: Buffer }) {
  const { id, kind, offset, total, body } = input;
  if (kind !== "video" && kind !== "cover") throw new AgentHttpError(400, "kind");
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(total) || total <= 0 || body.length === 0) throw new AgentHttpError(400, "Неверные параметры");
  if (total > (kind === "video" ? MAX_VIDEO_BYTES : MAX_COVER_BYTES)) throw new AgentHttpError(413, "Файл слишком большой");
  if (body.length > MAX_CHUNK_BYTES) throw new AgentHttpError(413, "Часть больше 4 МБ");
  await assertLease(id, input.lease);
  const path = partPath(id, kind);
  const partSize = await sizeOf(path);
  const verdict = acceptChunk(partSize, offset, body.length, total);
  if (verdict === "reject") throw new AgentHttpError(409, "Смещение не совпадает", { received: partSize });
  await mkdir(dirname(path), { recursive: true });
  if (verdict === "restart") await writeFile(path, body);
  else await appendFile(path, body);
  return { received: offset + body.length };
}

function fileSha256(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path).on("data", (c) => hash.update(c)).on("error", reject).on("end", () => resolve(hash.digest("hex")));
  });
}

export async function finishRender(input: { id: string; lease: string; sha256: string; size?: number; durationSec: number; voiced: boolean }) {
  const row = await assertLease(input.id, input.lease);
  const video = partPath(input.id, "video");
  const cover = partPath(input.id, "cover");
  const [videoSize, coverSize] = await Promise.all([sizeOf(video), sizeOf(cover)]);
  if (!videoSize) throw new AgentHttpError(409, "Нет файла видео");
  if (!coverSize) throw new AgentHttpError(409, "Нет файла обложки");
  if (input.size !== undefined && input.size !== videoSize) throw new AgentHttpError(409, "Размер видео не совпадает", { received: videoSize });
  const actual = await fileSha256(video);
  if (!safeEqualHex(actual, String(input.sha256 ?? "").toLowerCase())) throw new AgentHttpError(409, "sha256 видео не совпадает");
  await rm(finalPath(input.id, "video"), { force: true });
  await rm(finalPath(input.id, "cover"), { force: true });
  await rename(video, finalPath(input.id, "video"));
  await rename(cover, finalPath(input.id, "cover"));
  const script = row.script as unknown as VideoScript | null;
  const title = row.title || script?.title || row.weekKey;
  const won = await db.weeklyVideo.updateMany({
    where: { id: input.id, status: "rendering", leaseHash: row.leaseHash },
    data: {
      status: "review",
      videoPath: `weekly-video/${input.id}.mp4`,
      coverPath: `weekly-video/${input.id}.jpg`,
      fileSize: videoSize,
      fileSha256: actual,
      durationSec: Math.max(0, Math.round(input.durationSec) || 0),
      voiced: input.voiced === true,
      renderedScriptHash: slidesHash(script),
      title,
      description: row.description || script?.description || null,
      ...(row.tags.length ? {} : { tags: script?.tags ?? [] }),
      progress: 100,
      message: null,
      leaseHash: null,
      leaseUntil: null,
      error: null,
    },
  });
  if (!won.count) throw new AgentHttpError(409, "Аренда недействительна");
  await notifyPlatformAdmin(`Видео недели готово к просмотру: ${title}`, { kind: "weekly-video", dedupeKey: `weekly-video-review-${input.id}` }).catch(() => {});
}

// ─────────────────────────────── Rutube ───────────────────────────────

const RUTUBE_STATUSES: readonly PlatformStatus[] = ["queued", "uploading", "uncertain", "processing", "published", "forced-private", "needs-login", "failed", "idle"];

export async function claimRutube(now: Date = new Date()) {
  const where: Prisma.WeeklyVideoWhereInput = {
    status: "publishing",
    rutube: { path: ["status"], equals: "queued" },
    OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
  };
  const row = await db.weeklyVideo.findFirst({ where, orderBy: { createdAt: "asc" } });
  if (!row || !row.videoPath) return null;
  const lease = randomBytes(24).toString("hex");
  const won = await db.weeklyVideo.updateMany({
    where: { ...where, id: row.id, updatedAt: row.updatedAt },
    data: { leaseHash: sha256(lease), leaseUntil: new Date(now.getTime() + LEASE_MS) },
  });
  if (!won.count) return null;
  return {
    id: row.id,
    lease,
    title: row.title ?? row.weekKey,
    description: row.description ?? "",
    tags: row.tags,
    fileName: `${row.id}.mp4`,
  };
}

/** Аренда Rutube-задачи: выпуск «publishing», rutube queued/uploading, lease совпадает. */
export async function assertRutubeLease(id: string, lease: string) {
  const row = id && lease ? await db.weeklyVideo.findUnique({ where: { id } }) : null;
  const state = row?.rutube && typeof row.rutube === "object" && !Array.isArray(row.rutube) ? (row.rutube as unknown as PlatformState) : null;
  if (
    !row ||
    row.status !== "publishing" ||
    !row.leaseHash ||
    !safeEqualHex(sha256(lease), row.leaseHash) ||
    (state?.status !== "queued" && state?.status !== "uploading")
  ) {
    throw new AgentHttpError(409, "Аренда недействительна");
  }
  return row;
}

export async function reportRutube(input: { id: string; lease: string; state: PlatformState; loggedIn: boolean }) {
  const row = input.id && input.lease ? await db.weeklyVideo.findUnique({ where: { id: input.id } }) : null;
  if (!row || row.status !== "publishing" || !row.leaseHash || !safeEqualHex(sha256(input.lease), row.leaseHash)) {
    throw new AgentHttpError(409, "Аренда недействительна");
  }
  const s = input.state;
  if (!s || typeof s !== "object" || !RUTUBE_STATUSES.includes(s.status)) throw new AgentHttpError(400, "Неверное состояние");
  const state: PlatformState = {
    status: s.status,
    ...(s.videoId ? { videoId: String(s.videoId).slice(0, 100) } : {}),
    ...(s.url ? { url: String(s.url).slice(0, 500) } : {}),
    ...(s.error ? { error: String(s.error).slice(0, 300) } : {}),
  };
  const value = JSON.stringify({ loggedIn: input.loggedIn === true, checkedAt: new Date().toISOString() });
  await db.platformSetting.upsert({ where: { key: RUTUBE_STATUS_KEY }, create: { key: RUTUBE_STATUS_KEY, value }, update: { value } });
  const connected = await connectedPlatforms();
  const youtube = connected.youtube && row.youtube && typeof row.youtube === "object" ? (row.youtube as unknown as PlatformState) : null;
  const overall = overallStatus(youtube, state);
  const inFlight = state.status === "uploading" || state.status === "processing";
  const won = await db.weeklyVideo.updateMany({
    where: { id: row.id, status: "publishing", leaseHash: row.leaseHash },
    data: {
      rutube: state as unknown as Prisma.InputJsonValue,
      status: overall,
      ...(overall === "published" ? { publishedAt: new Date() } : {}),
      ...(inFlight ? { leaseUntil: new Date(Date.now() + LEASE_MS) } : { leaseHash: null, leaseUntil: null }),
    },
  });
  if (!won.count) throw new AgentHttpError(409, "Аренда недействительна");
}
