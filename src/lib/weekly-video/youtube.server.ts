import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { open, stat } from "node:fs/promises";

import { Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { privateMediaPath } from "@/lib/smm/media-storage.server";

import { seal, unseal } from "./crypto.server";
import { settlePublishing, type PlatformState } from "./state";
import { youtubeSnippet } from "./youtube-metadata";
import { privacyOutcome, transferYoutube, youtubeVideoUrl } from "./youtube-upload";

/** Токены YouTube (sealed). Непустое значение = канал подключён (см. connectedPlatforms). */
export const YOUTUBE_TOKENS_KEY = "weeklyVideo.youtubeTokens";
const CLIENT_KEY = "weeklyVideo.youtubeClient";
const OAUTH_KEY = "weeklyVideo.youtubeOauth";
const OAUTH_TTL_MS = 10 * 60_000;

export const YOUTUBE_REDIRECT_URI = "https://wesetup.ru/api/root/weekly-video/youtube/oauth";
const SCOPES = "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly";

interface Credentials {
  clientId: string;
  clientSecret: string;
}
interface Tokens {
  refresh_token: string;
  access_token: string;
  expires_at: number;
  channelId: string;
  channelTitle: string;
}

export type YoutubeConnectionView = {
  configured: boolean;
  connected: boolean;
  channelTitle: string | null;
  channelId: string | null;
  redirectUri: string;
};

/** Адрес возврата на вкладку «Видео» (публичный origin: за прокси Next видит localhost). */
/** Относительный путь возврата на вкладку «Видео» (для relativeRedirect). */
export function youtubeReturnUrl(outcome: { connected?: boolean; error?: string } = {}): string {
  const url = new URL("/root/max-channel", YOUTUBE_REDIRECT_URI);
  url.searchParams.set("tab", "video");
  url.searchParams.set("youtube", outcome.error ? "error" : outcome.connected ? "connected" : "idle");
  if (outcome.error) url.searchParams.set("youtubeError", outcome.error.slice(0, 120));
  return `${url.pathname}${url.search}`;
}

async function readSetting(key: string): Promise<string | null> {
  const row = await db.platformSetting.findUnique({ where: { key } });
  return row?.value?.trim() ? row.value : null;
}
async function writeSetting(key: string, value: string): Promise<void> {
  await db.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

async function credentials(): Promise<Credentials> {
  const raw = await readSetting(CLIENT_KEY);
  if (!raw) throw new Error("Сначала укажите OAuth Client ID и Client Secret");
  return unseal<Credentials>(raw);
}

async function readTokens(): Promise<{ raw: string; tokens: Tokens } | null> {
  const raw = await readSetting(YOUTUBE_TOKENS_KEY);
  return raw ? { raw, tokens: unseal<Tokens>(raw) } : null;
}

export async function saveYoutubeClient(clientId: string, clientSecret: string): Promise<void> {
  const id = clientId.trim();
  if (!id.endsWith(".apps.googleusercontent.com")) throw new Error("Проверьте Google OAuth Client ID");
  const old = await readSetting(CLIENT_KEY);
  const previous = old ? unseal<Credentials>(old) : null;
  const secret = clientSecret.trim() || (previous?.clientId === id ? previous.clientSecret : "");
  if (!secret) throw new Error("Укажите Client Secret для этого Client ID");
  // Другой клиент — старые токены ему не принадлежат.
  if (previous && previous.clientId !== id) await writeSetting(YOUTUBE_TOKENS_KEY, "");
  await writeSetting(CLIENT_KEY, seal({ clientId: id, clientSecret: secret } satisfies Credentials));
}

/** Состояние подключения для страницы. Без ключа шифрования или при порче данных — «не подключено», без исключения. */
export async function youtubeConnection(): Promise<YoutubeConnectionView> {
  const view: YoutubeConnectionView = { configured: false, connected: false, channelTitle: null, channelId: null, redirectUri: YOUTUBE_REDIRECT_URI };
  try {
    view.configured = Boolean(await readSetting(CLIENT_KEY));
    const t = await readTokens();
    if (t?.tokens.refresh_token) {
      view.connected = true;
      view.channelTitle = t.tokens.channelTitle || null;
      view.channelId = t.tokens.channelId || null;
    }
  } catch {
    // нет VIDEO_ENCRYPTION_KEY или значение повреждено
  }
  return view;
}

const challenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

export async function youtubeAuthorizeUrl(state: string, verifier: string): Promise<string> {
  const c = await credentials();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: YOUTUBE_REDIRECT_URI,
    response_type: "code",
    scope: SCOPES,
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: challenge(verifier),
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
}

/** Начало OAuth: одноразовые state и verifier лежат sealed в БД 10 минут. Возвращает адрес Google. */
export async function beginYoutubeOAuth(): Promise<string> {
  const state = randomBytes(32).toString("hex");
  const verifier = randomBytes(32).toString("base64url");
  const url = await youtubeAuthorizeUrl(state, verifier);
  await writeSetting(OAUTH_KEY, seal({ state, verifier, expiresAt: Date.now() + OAUTH_TTL_MS }));
  return url;
}

/** Забирает (и удаляет) сохранённые state/verifier: проверка одноразовая. */
export async function consumeYoutubeOAuth(state: string): Promise<string> {
  const raw = await readSetting(OAUTH_KEY);
  await writeSetting(OAUTH_KEY, "");
  if (!raw) throw new Error("Подключение отменено или истекло. Попробуйте ещё раз.");
  const saved = unseal<{ state: string; verifier: string; expiresAt: number }>(raw);
  const a = Buffer.from(state);
  const b = Buffer.from(saved.state);
  if (a.length !== b.length || !timingSafeEqual(a, b) || saved.expiresAt < Date.now()) {
    throw new Error("Подключение отменено или истекло. Попробуйте ещё раз.");
  }
  return saved.verifier;
}

async function tokenRequest(params: Record<string, string>) {
  const c = await credentials();
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, client_id: c.clientId, client_secret: c.clientSecret }),
    signal: AbortSignal.timeout(30_000),
  });
  const t = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error_description?: string };
  if (!r.ok || !t.access_token) throw new Error("Google: " + (t.error_description || "не удалось авторизоваться"));
  return t as { access_token: string; refresh_token?: string; expires_in?: number };
}

export async function finishYoutubeOAuth(code: string, verifier: string): Promise<void> {
  const token = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: YOUTUBE_REDIRECT_URI, code_verifier: verifier });
  if (!token.refresh_token) throw new Error("Google не выдал постоянный доступ. Подключите канал повторно.");
  const r = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", {
    headers: { Authorization: `Bearer ${token.access_token}` },
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await r.json().catch(() => ({}))) as { items?: Array<{ id: string; snippet: { title: string } }> };
  const channel = data.items?.[0];
  if (!r.ok || !channel) throw new Error("У аккаунта не найден канал YouTube");
  const t: Tokens = {
    refresh_token: token.refresh_token,
    access_token: token.access_token,
    expires_at: Date.now() + (token.expires_in || 3600) * 1000,
    channelId: channel.id,
    channelTitle: channel.snippet.title,
  };
  await writeSetting(YOUTUBE_TOKENS_KEY, seal(t));
}

export async function disconnectYoutube(): Promise<void> {
  await writeSetting(YOUTUBE_TOKENS_KEY, "");
}

let refreshing: Promise<string> | null = null;
async function accessToken(): Promise<string> {
  const current = await readTokens();
  if (!current) throw new Error("Подключите канал YouTube");
  const { raw, tokens: t } = current;
  if (t.expires_at > Date.now() + 60_000) return t.access_token;
  // Одно обновление на процесс: параллельные запросы ждут тот же промис.
  return (refreshing ??= (async () => {
    try {
      const next = await tokenRequest({ grant_type: "refresh_token", refresh_token: t.refresh_token });
      const merged: Tokens = { ...t, access_token: next.access_token, expires_at: Date.now() + (next.expires_in || 3600) * 1000 };
      // Подключение могло смениться, пока шёл запрос — не затираем.
      const swapped = await db.platformSetting.updateMany({ where: { key: YOUTUBE_TOKENS_KEY, value: raw }, data: { value: seal(merged) } });
      if (!swapped.count) throw new Error("Подключение канала изменилось. Повторите отправку.");
      return next.access_token;
    } finally {
      refreshing = null;
    }
  })());
}

function uploadUrl(raw: string): string {
  const u = new URL(raw);
  if (u.protocol !== "https:" || u.hostname !== "www.googleapis.com" || u.pathname !== "/upload/youtube/v3/videos") {
    throw new Error("Google вернул неверный адрес загрузки");
  }
  return u.toString();
}

async function apiError(r: Response): Promise<string> {
  const j = (await r.json().catch(() => ({}))) as { error?: { message?: string } };
  return (j.error?.message || "YouTube отклонил загрузку").slice(0, 200);
}

const asState = (v: Prisma.JsonValue | null | undefined): PlatformState | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as unknown as PlatformState) : null;

/** Записывает состояние YouTube и, если выпуск «publishing», пересчитывает общий статус. */
async function finishState(id: string, youtube: PlatformState): Promise<void> {
  await db.weeklyVideo.update({ where: { id }, data: { youtube: youtube as unknown as Prisma.InputJsonValue } });
  const row = await db.weeklyVideo.findUnique({ where: { id } });
  if (!row) return;
  const settle = settlePublishing(row.status, youtube, asState(row.rutube));
  if (!settle) return;
  await db.weeklyVideo.updateMany({
    where: { id, status: "publishing" },
    data: { status: settle.status, ...(settle.setPublishedAt ? { publishedAt: new Date() } : {}) },
  });
}

/**
 * Загрузка на YouTube. Вызывается тиком после захвата (youtube.status = "uploading").
 * uploadUri сохраняется до первого PUT; ошибка при наличии uploadUri → «uncertain», иначе «failed».
 * Исключений наружу не бросает: результат пишется в строку.
 */
export async function uploadToYoutube(videoId: string): Promise<void> {
  let uploadUri: string | undefined;
  try {
    const row = await db.weeklyVideo.findUniqueOrThrow({ where: { id: videoId } });
    const state = asState(row.youtube);
    if (!state || state.status !== "uploading") return;
    uploadUri = state.uploadUri;
    if (!row.videoPath || !row.fileSize) throw new Error("Видеофайл отсутствует");
    const file = privateMediaPath(row.videoPath);
    const size = (await stat(file)).size;
    if (size !== row.fileSize) throw new Error("Размер видео изменился");

    if (!uploadUri) {
      const token = await accessToken();
      const metadata = {
        snippet: { ...youtubeSnippet(row), categoryId: "28", defaultLanguage: "ru" },
        status: { privacyStatus: "public", selfDeclaredMadeForKids: false },
      };
      const r = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Length": String(size),
          "X-Upload-Content-Type": "video/mp4",
        },
        body: JSON.stringify(metadata),
        signal: AbortSignal.timeout(60_000),
      });
      if (!r.ok) throw new Error(await apiError(r));
      const location = r.headers.get("location");
      if (!location) throw new Error("YouTube не вернул сессию загрузки");
      const uri = uploadUrl(location);
      // До первого байта: после сбоя повторная отправка будет только возобновлением этой сессии.
      await db.weeklyVideo.update({ where: { id: videoId }, data: { youtube: { status: "uploading", uploadUri: uri } satisfies PlatformState } });
      uploadUri = uri;
    }

    const uri = uploadUrl(uploadUri);
    const handle = await open(file, "r");
    try {
      await transferYoutube({
        size,
        request: async (range, body) => {
          const fresh = await db.weeklyVideo.findUnique({ where: { id: videoId }, select: { status: true, youtube: true } });
          if (!fresh || fresh.status !== "publishing" || asState(fresh.youtube)?.status !== "uploading") throw new Error("Загрузка остановлена");
          const token = await accessToken();
          return fetch(uri, {
            method: "PUT",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "video/mp4", "Content-Range": range, "Content-Length": String(body.length) },
            body: new Uint8Array(body),
            signal: AbortSignal.timeout(180_000),
          });
        },
        read: async (offset, length) => {
          const buffer = Buffer.alloc(length);
          const { bytesRead } = await handle.read(buffer, 0, length, offset);
          return buffer.subarray(0, bytesRead);
        },
        progress: async (offset) => {
          await db.weeklyVideo.update({ where: { id: videoId }, data: { message: `YouTube: ${Math.round((offset / size) * 100)}%` } });
        },
        complete: async (data) => {
          const v = data as { id?: string; status?: { privacyStatus?: string } };
          if (!v.id || !/^[-\w]{6,32}$/.test(v.id)) throw new Error("YouTube не подтвердил номер видео");
          const outcome = privacyOutcome("public", v.status?.privacyStatus);
          await finishState(videoId, { status: outcome, videoId: v.id, url: youtubeVideoUrl(v.id, outcome), uploadUri: uri });
        },
      });
    } finally {
      await handle.close();
    }
  } catch (error) {
    const message = (error instanceof Error ? error.message : "Ошибка загрузки").slice(0, 300);
    const fresh = await db.weeklyVideo.findUnique({ where: { id: videoId }, select: { youtube: true } }).catch(() => null);
    const current = asState(fresh?.youtube);
    // Уже записанный итог не затираем (сбой после complete).
    if (current && current.status !== "uploading") return;
    const uri = current?.uploadUri ?? uploadUri;
    await finishState(videoId, { status: uri ? "uncertain" : "failed", ...(uri ? { uploadUri: uri } : {}), error: message }).catch(() => undefined);
  }
}

// ─────────────────────────────── тик крона ───────────────────────────────

const STALE_UPLOAD_MS = 15 * 60_000;
let uploadBusy = false;

/**
 * Берёт один выпуск с youtube «queued», захватывает его условным обновлением и запускает загрузку
 * в фоне (ответ крона не ждёт). Зависший «uploading» (процесс перезапущен) переводит в uncertain/failed.
 * Заодно чинит «publishing» после того, как обе площадки уже закончили.
 */
export async function youtubeUploadTick(now: Date = new Date()): Promise<void> {
  const publishing = await db.weeklyVideo.findMany({ where: { status: "publishing" }, orderBy: { weekKey: "asc" }, take: 5 });
  for (const row of publishing) {
    const youtube = asState(row.youtube);
    if (youtube?.status === "uploading" && !uploadBusy && now.getTime() - row.updatedAt.getTime() > STALE_UPLOAD_MS) {
      const uri = youtube.uploadUri;
      await finishState(row.id, { status: uri ? "uncertain" : "failed", ...(uri ? { uploadUri: uri } : {}), error: "Загрузка прервалась" }).catch(() => undefined);
      continue;
    }
    const settle = settlePublishing(row.status, youtube, asState(row.rutube));
    if (settle) {
      await db.weeklyVideo.updateMany({
        where: { id: row.id, status: "publishing" },
        data: { status: settle.status, ...(settle.setPublishedAt ? { publishedAt: new Date() } : {}) },
      });
    }
  }

  if (uploadBusy) return;
  const next = publishing.find((r) => asState(r.youtube)?.status === "queued");
  if (!next) return;
  uploadBusy = true;
  try {
    const claimed = await db.weeklyVideo.updateMany({
      where: { id: next.id, status: "publishing", youtube: { path: ["status"], equals: "queued" } },
      data: { youtube: { ...asState(next.youtube), status: "uploading" } as unknown as Prisma.InputJsonValue },
    });
    if (!claimed.count) {
      uploadBusy = false;
      return;
    }
  } catch (error) {
    uploadBusy = false;
    throw error;
  }
  void uploadToYoutube(next.id)
    .catch((error) => console.error("[weekly-video] youtube upload failed", error instanceof Error ? error.name : "UnknownError"))
    .finally(() => {
      uploadBusy = false;
    });
}
