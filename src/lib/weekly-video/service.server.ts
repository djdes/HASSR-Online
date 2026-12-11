import { unlink } from "node:fs/promises";

import { Prisma } from "@prisma/client";

import { moscowDateKey } from "@/lib/channel-autopost/topics";
import { CodexGatewayError, codexGatewayConfigured, readTextJob, startTextJob } from "@/lib/codex-gateway";
import { db } from "@/lib/db";
import { notifyPlatformAdmin } from "@/lib/platform-admin";
import { privateMediaPath } from "@/lib/smm/media-storage.server";

import { collectVideoFacts } from "./facts.server";
import { videoWeekKey } from "./schedule";
import { rutubeConnected } from "./rutube-status";
import { REBUILD_FIRST_ERROR, needsRender } from "./render-hash";
import { buildScriptInput, buildScriptInstructions, parseVideoScript, videoScriptSchema, withUtm, type VideoScript } from "./script";
import { BLOCKED_AFTER_PROGRESS, canApply, canYoutubeReupload, hasPlatformProgress, nextStatusAfter, publishBlockedReason, shouldPurge, shouldReleaseRutube, type PlatformState, type VideoAction } from "./state";
import { VIDEO_TOPICS, pickTopic } from "./topics";
import { YOUTUBE_TOKENS_KEY, youtubeConnection, youtubeUploadTick, type YoutubeConnectionView } from "./youtube.server";

/**
 * Еженедельное видео о сервисе (ROOT → «Каналы Telegram и MAX» → «Видео»).
 *
 * Крон канала (`/api/cron/max-channel`, раз в минуту) зовёт `runWeeklyVideoTick`:
 *   1. с понедельника 08:00 МСК заводит выпуск недели (`weekKey` уникален),
 *      тема — ротация (`pickTopic`);
 *   2. сценарий: факты -> text job в шлюзе ProjectsFlow -> zod-проверка -> `render`;
 *   3. `render` забирает агент на ПК (`rendering` с арендой), потом `review`;
 *   4. публикация — только по нажатию root («publish»).
 */

export const VIDEO_SETTINGS_KEY = "channels.weeklyVideo";
export const AGENT_SEEN_KEY = "weeklyVideo.agentSeenAt";
export const RUTUBE_STATUS_KEY = "weeklyVideo.rutubeStatus";
export const PURGE_RAN_KEY = "weeklyVideo.purgeRanAt";

const MAX_ATTEMPTS = 3;
const PENDING = "pending";
const PENDING_STALE_MS = 10 * 60_000;
const AGENT_OFFLINE_MS = 24 * 3600_000;

export interface VideoSettings {
  enabled: boolean;
}

export async function readVideoSettings(): Promise<VideoSettings> {
  const row = await db.platformSetting.findUnique({ where: { key: VIDEO_SETTINGS_KEY } });
  if (!row) return { enabled: false };
  try {
    const value = JSON.parse(row.value) as Partial<VideoSettings>;
    return { enabled: value.enabled === true };
  } catch {
    return { enabled: false };
  }
}

export async function saveVideoSettings(patch: Partial<VideoSettings>): Promise<VideoSettings> {
  const next = { ...(await readVideoSettings()), ...patch };
  await db.platformSetting.upsert({
    where: { key: VIDEO_SETTINGS_KEY },
    create: { key: VIDEO_SETTINGS_KEY, value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });
  return next;
}

/** YouTube подключён, если сохранены токены; Rutube — только если агент сообщил об успешном входе. */
export async function connectedPlatforms(): Promise<{ youtube: boolean; rutube: boolean }> {
  const [row, rutube] = await Promise.all([
    db.platformSetting.findUnique({ where: { key: YOUTUBE_TOKENS_KEY } }),
    db.platformSetting.findUnique({ where: { key: RUTUBE_STATUS_KEY } }),
  ]);
  return { youtube: Boolean(row?.value && row.value.trim().length > 0), rutube: rutubeConnected(rutube?.value) };
}

type Row = Awaited<ReturnType<typeof db.weeklyVideo.findUniqueOrThrow>>;

function describe(error: unknown): string {
  if (error instanceof CodexGatewayError) return error.message;
  if (error instanceof Error && error.name === "TimeoutError") return "Шлюз ProjectsFlow не ответил вовремя";
  return (error as Error)?.message?.slice(0, 200) || "Неизвестная ошибка";
}

const readState = (value: Prisma.JsonValue | null): PlatformState | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as unknown as PlatformState) : null;

// ─────────────────────────────── сценарий ───────────────────────────────

async function fail(row: Row, message: string, retry: boolean): Promise<void> {
  const attempts = row.attempts + 1;
  if (retry && attempts < MAX_ATTEMPTS) {
    await db.weeklyVideo.update({ where: { id: row.id }, data: { status: "script", textJobId: null, attempts, error: `${message} — повторим` } });
    return;
  }
  await db.weeklyVideo.update({ where: { id: row.id }, data: { status: "failed", attempts, error: message } });
  await notifyPlatformAdmin(
    `⚠️ Еженедельное видео за неделю ${row.weekKey} не собрано: ${message}. Нажмите «Новый сценарий» на /root/max-channel.`,
    { kind: "weekly-video", dedupeKey: `weekly-video-failed:${row.id}:${attempts}` },
  ).catch(() => {});
}

async function stepScript(row: Row, now: Date): Promise<void> {
  if (!row.textJobId || (row.textJobId === PENDING && now.getTime() - row.updatedAt.getTime() > PENDING_STALE_MS)) {
    const claimed = await db.weeklyVideo.updateMany({
      where: { id: row.id, status: { in: ["queued", "script"] }, textJobId: row.textJobId },
      data: { status: "script", textJobId: PENDING },
    });
    if (!claimed.count) return;
    try {
      const topic = VIDEO_TOPICS.find((t) => t.key === row.topicKey) ?? VIDEO_TOPICS[0];
      const facts = await collectVideoFacts();
      const jobId = await startTextJob(buildScriptInput(topic, facts), buildScriptInstructions());
      await db.weeklyVideo.update({ where: { id: row.id }, data: { textJobId: jobId, facts: facts as unknown as Prisma.InputJsonValue, error: null } });
    } catch (error) {
      await db.weeklyVideo.update({ where: { id: row.id }, data: { textJobId: null, error: describe(error) } });
    }
    return;
  }
  if (row.textJobId === PENDING) return;
  const job = await readTextJob(row.textJobId);
  if (job.status === "queued" || job.status === "running") return;
  if (job.status !== "succeeded" || !job.text) {
    await fail(row, `Сценарий не написан: ${job.error ?? job.status}`, true);
    return;
  }
  const parsed = parseVideoScript(job.text);
  if (!parsed.ok) {
    await fail(row, `ИИ вернул сценарий не по правилам (${parsed.error.slice(0, 160)})`, true);
    return;
  }
  const { script } = parsed;
  await db.weeklyVideo.updateMany({
    where: { id: row.id, status: { in: ["queued", "script"] }, textJobId: row.textJobId },
    data: {
      status: "render",
      script: script as unknown as Prisma.InputJsonValue,
      title: script.title,
      description: withUtm(script.description, row.weekKey),
      tags: script.tags,
      attempts: 0,
      error: null,
    },
  });
}

/** Заводит выпуск недели. Повторный и параллельный вызов — no-op (weekKey уникален). */
async function ensureVideo(weekKey: string, trigger: "auto" | "manual"): Promise<boolean> {
  if (await db.weeklyVideo.findUnique({ where: { weekKey }, select: { id: true } })) return false;
  const published = await db.weeklyVideo.findMany({ where: { publishedAt: { not: null } }, select: { topicKey: true, publishedAt: true } });
  const topic = pickTopic(published.map((p) => ({ topicKey: p.topicKey, publishedAt: p.publishedAt as Date })));
  try {
    await db.weeklyVideo.create({ data: { weekKey, topicKey: topic.key, trigger, status: "script" } });
    return true;
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") return false;
    throw error;
  }
}

/** Ключ недели для ручной сборки: в окне «не заводим» (воскресенье, понедельник до 08:00) — понедельник по Москве. */
function manualWeekKey(now: Date): string {
  const key = videoWeekKey(now);
  if (key) return key;
  const shifted = new Date(now.getTime() + 3 * 3600_000);
  const back = shifted.getUTCDay() === 0 ? 6 : 0;
  return new Date(Date.parse(`${moscowDateKey(now)}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
}

async function releaseUnclaimedRutube(now: Date): Promise<void> {
  if ((await connectedPlatforms()).rutube) return;
  const rows = await db.weeklyVideo.findMany({ where: { status: "publishing", rutube: { path: ["status"], equals: "queued" } }, take: 20 });
  for (const row of rows) {
    if (!shouldReleaseRutube(row.status, readState(row.rutube), row.leaseUntil, false, now)) continue;
    await db.weeklyVideo.updateMany({
      where: {
        id: row.id,
        status: "publishing",
        rutube: { path: ["status"], equals: "queued" },
        OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
      },
      data: { rutube: Prisma.DbNull },
    });
  }
}

/** Один проход крона. Повторный и параллельный запуск безопасны. */
export async function runWeeklyVideoTick(now: Date = new Date()): Promise<{ active: number }> {
  const settings = await readVideoSettings();
  if (settings.enabled && codexGatewayConfigured()) {
    const weekKey = videoWeekKey(now);
    if (weekKey) await ensureVideo(weekKey, "auto");
  }

  const scripting = codexGatewayConfigured()
    ? await db.weeklyVideo.findMany({ where: { status: { in: ["queued", "script"] } }, orderBy: { weekKey: "asc" }, take: 3 })
    : [];
  for (const row of scripting) {
    try {
      await stepScript(row, now);
    } catch (error) {
      console.error(`[weekly-video] ${row.weekKey} script step failed:`, describe(error));
      await db.weeklyVideo.update({ where: { id: row.id }, data: { error: describe(error) } }).catch(() => {});
    }
  }

  // Агент пропал посреди рендера: аренда истекла — задача снова в очереди.
  await db.weeklyVideo.updateMany({
    where: { status: "rendering", leaseUntil: { lt: now } },
    data: { status: "render", leaseHash: null, leaseUntil: null, progress: null, message: null },
  });

  const waiting = await db.weeklyVideo.findMany({ where: { status: { in: ["render", "rendering"] } }, orderBy: { weekKey: "asc" }, take: 5 });
  for (const row of waiting) {
    if (row.status === "render" && now.getTime() - row.updatedAt.getTime() > AGENT_OFFLINE_MS) {
      await notifyPlatformAdmin(
        `⚠️ Видео за неделю ${row.weekKey} ждёт сборки больше суток: агент на ПК не в сети. Запустите его, чтобы видео собралось.`,
        { kind: "weekly-video", dedupeKey: `weekly-video-agent:${row.id}` },
      ).catch(() => {});
    }
  }

  // Rutube не подключён, а задача в очереди и не взята агентом — снимаем, чтобы выпуск не завис.
  await releaseUnclaimedRutube(now).catch((error) => console.error("[weekly-video] rutube release failed", describe(error)));

  // Публикация: загрузка на YouTube стартует в фоне, ответ крона её не ждёт.
  await youtubeUploadTick(now).catch((error) => console.error("[weekly-video] youtube tick failed", describe(error)));
  await purgeOldVideoFiles(now).catch((error) => console.error("[weekly-video] purge failed", describe(error)));
  return { active: scripting.length + waiting.length };
}

/**
 * Раз в сутки удаляет MP4/JPG опубликованных выпусков старше 8 недель (`shouldPurge`) и обнуляет пути.
 * Возвращает число очищенных выпусков; `null` — сегодня уже запускалось.
 */
export async function purgeOldVideoFiles(now: Date = new Date()): Promise<number | null> {
  const last = await db.platformSetting.findUnique({ where: { key: PURGE_RAN_KEY } });
  const lastAt = last && typeof last.value === "string" ? Date.parse(last.value) : NaN;
  if (Number.isFinite(lastAt) && now.getTime() - lastAt < 24 * 3600_000) return null;
  await db.platformSetting.upsert({
    where: { key: PURGE_RAN_KEY },
    create: { key: PURGE_RAN_KEY, value: now.toISOString() },
    update: { value: now.toISOString() },
  });

  const rows = await db.weeklyVideo.findMany({
    where: { status: "published", publishedAt: { not: null }, OR: [{ videoPath: { not: null } }, { coverPath: { not: null } }] },
    select: { id: true, status: true, publishedAt: true },
  });
  let purged = 0;
  for (const row of rows) {
    if (!shouldPurge(row, now)) continue;
    try {
      for (const ext of ["mp4", "jpg"]) {
        try {
          await unlink(privateMediaPath(`weekly-video/${row.id}.${ext}`));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
      await db.weeklyVideo.update({ where: { id: row.id }, data: { videoPath: null, coverPath: null } });
      purged += 1;
    } catch (error) {
      console.error(`[weekly-video] purge ${row.id} failed:`, describe(error));
    }
  }
  return purged;
}

// ─────────────────────────────── действия ROOT ───────────────────────────────

const RESET_SCRIPT = {
  status: "script",
  textJobId: null,
  attempts: 0,
  error: null,
  script: Prisma.DbNull,
  facts: Prisma.DbNull,
  title: null,
  description: null,
  tags: [] as string[],
  videoPath: null,
  coverPath: null,
  fileSize: null,
  fileSha256: null,
  durationSec: null,
  voiced: true,
  renderedScriptHash: null,
  leaseHash: null,
  leaseUntil: null,
  progress: null,
  message: null,
  youtube: Prisma.DbNull,
  rutube: Prisma.DbNull,
} satisfies Prisma.WeeklyVideoUpdateManyMutationInput;

/** «Собрать видео сейчас»: нет выпуска недели — заводим; есть неопубликованный — новый сценарий. */
export async function buildVideoNow(now: Date = new Date()): Promise<{ weekKey: string; rebuilt: boolean }> {
  if (!codexGatewayConfigured()) throw new Error("ИИ не подключён: не задан CODEX_GATEWAY_TOKEN.");
  const weekKey = manualWeekKey(now);
  if (await ensureVideo(weekKey, "manual")) return { weekKey, rebuilt: false };
  const row = await db.weeklyVideo.findUniqueOrThrow({ where: { weekKey } });
  if (!canApply(row.status, "build-now") || hasPlatformProgress(readState(row.youtube), readState(row.rutube))) {
    throw new Error("Видео этой недели уже публикуется или опубликовано — пересобрать нельзя.");
  }
  await db.weeklyVideo.update({ where: { id: row.id }, data: { ...RESET_SCRIPT, trigger: "manual" } });
  return { weekKey, rebuilt: true };
}

export async function videoAction(id: string, action: VideoAction, actorId: string): Promise<WeeklyVideoView> {
  const row = await db.weeklyVideo.findUniqueOrThrow({ where: { id } });
  // Двойной клик «Опубликовать» — no-op.
  if (action === "publish" && (row.status === "publishing" || row.status === "published")) return toView(row);
  if (!canApply(row.status, action)) throw new Error(`Действие «${action}» недоступно в статусе «${row.status}».`);
  if (BLOCKED_AFTER_PROGRESS.includes(action) && hasPlatformProgress(readState(row.youtube), readState(row.rutube))) {
    throw new Error("Видео уже ушло на площадку (или это неясно): повторно публиковать, пересобирать и отменять нельзя. Используйте «Возобновить» или «Повторить» у площадки.");
  }
  const status = nextStatusAfter(action, row.status, row.script !== null);

  let data: Prisma.WeeklyVideoUpdateManyMutationInput;
  switch (action) {
    case "build-now":
    case "new-script":
      data = { ...RESET_SCRIPT };
      break;
    case "rebuild":
      // Сценария нет (упал на этапе ИИ) — «пересобрать» запускает новый сценарий.
      if (status === "script") {
        data = { ...RESET_SCRIPT };
        break;
      }
      data = {
        status,
        leaseHash: null,
        leaseUntil: null,
        progress: null,
        message: null,
        error: null,
        videoPath: null,
        coverPath: null,
        fileSize: null,
        fileSha256: null,
        durationSec: null,
        voiced: true,
        renderedScriptHash: null,
        attempts: 0,
        youtube: Prisma.DbNull,
        rutube: Prisma.DbNull,
      };
      break;
    case "cancel":
      data = { status, leaseHash: null, leaseUntil: null };
      break;
    case "publish": {
      if (!row.videoPath) throw new Error("Видео ещё не загружено.");
      if (needsRender(row.script as unknown as VideoScript | null, row.renderedScriptHash)) throw new Error(REBUILD_FIRST_ERROR);
      const connected = await connectedPlatforms();
      const blocked = publishBlockedReason(connected);
      if (blocked) throw new Error(blocked);
      data = {
        status,
        approvedById: actorId,
        approvedAt: new Date(),
        error: null,
        youtube: connected.youtube ? ({ status: "queued" } satisfies PlatformState) : Prisma.DbNull,
        rutube: connected.rutube ? ({ status: "queued" } satisfies PlatformState) : Prisma.DbNull,
      };
      break;
    }
    case "resume-youtube": {
      const state = readState(row.youtube);
      if (!state || (state.status !== "uncertain" && state.status !== "failed")) throw new Error("YouTube: возобновлять нечего.");
      const { error: _error, ...rest } = state;
      data = { status, error: null, youtube: { ...rest, status: "queued" } satisfies PlatformState };
      break;
    }
    case "youtube-reupload": {
      // Только из «uncertain»: сессия потеряна, а видео могло дойти — root сначала смотрит YouTube Studio.
      if (!canYoutubeReupload(readState(row.youtube))) throw new Error("YouTube: заново загружать можно только при статусе «неясно, принято ли».");
      data = { status, error: null, youtube: { status: "queued" } satisfies PlatformState };
      break;
    }
    case "retry-rutube": {
      const state = readState(row.rutube);
      if (!state || (state.status !== "failed" && state.status !== "needs-login")) throw new Error("Rutube: повторять нечего.");
      data = { status, error: null, rutube: { status: "queued" } satisfies PlatformState };
      break;
    }
    case "edit-fields":
      return toView(row);
  }
  const updated = await db.weeklyVideo.updateMany({ where: { id, status: row.status }, data });
  if (!updated.count) throw new Error("Статус видео уже изменился — обновите страницу.");
  return toView(await db.weeklyVideo.findUniqueOrThrow({ where: { id } }));
}

export type VideoFieldsPatch = {
  title?: string;
  description?: string;
  tags?: string[];
  /** Только текстовые поля слайдов (heading, body, bullets, stat, say); число и порядок слайдов те же. */
  slides?: Array<{ heading?: string; body?: string; bullets?: string[]; stat?: string; say?: string }>;
};

/** Правка заголовка, описания, тегов и текстов слайдов на просмотре. Статус не меняется; для слайдов нужна пересборка. */
export async function editVideoFields(id: string, patch: VideoFieldsPatch): Promise<WeeklyVideoView> {
  const row = await db.weeklyVideo.findUniqueOrThrow({ where: { id } });
  if (!canApply(row.status, "edit-fields")) throw new Error("Править можно только видео на просмотре.");
  if (hasPlatformProgress(readState(row.youtube), readState(row.rutube))) throw new Error("Видео уже ушло на площадку — править поля нельзя.");
  const script = row.script as unknown as VideoScript | null;
  if (!script) throw new Error("У видео нет сценария.");
  const title = patch.title ?? script.title;
  // Ссылку с UTM не теряем, даже если root стёр её из текста.
  const description = patch.description !== undefined ? withUtm(patch.description, row.weekKey) : (row.description ?? script.description);
  const tags = patch.tags ?? script.tags;
  let slides = script.slides;
  if (patch.slides) {
    const edits = patch.slides;
    if (edits.length !== script.slides.length) throw new Error("Число слайдов менять нельзя.");
    slides = script.slides.map((slide, i) => {
      const { heading, body, bullets, stat, say } = edits[i] ?? {};
      return {
        ...slide,
        ...(heading !== undefined ? { heading } : {}),
        ...(body !== undefined ? { body } : {}),
        ...(bullets !== undefined ? { bullets } : {}),
        ...(stat !== undefined ? { stat } : {}),
        ...(say !== undefined ? { say } : {}),
      };
    });
  }
  const checked = videoScriptSchema.safeParse({ ...script, title, description, tags, slides });
  if (!checked.success) {
    throw new Error(`Поля не прошли проверку: ${checked.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 200)}`);
  }
  const updated = await db.weeklyVideo.update({
    where: { id },
    data: { script: checked.data as unknown as Prisma.InputJsonValue, title, description, tags },
  });
  return toView(updated);
}

// ─────────────────────────────── вид для страницы ───────────────────────────────

export type WeeklyVideoView = {
  id: string;
  weekKey: string;
  topicKey: string;
  topicTitle: string;
  status: string;
  trigger: string;
  title: string | null;
  description: string | null;
  tags: string[];
  script: VideoScript | null;
  hasVideo: boolean;
  hasCover: boolean;
  /** Слайды правили после сборки — публиковать нельзя до пересборки. */
  needsRender: boolean;
  fileSize: number | null;
  durationSec: number | null;
  voiced: boolean;
  progress: number | null;
  message: string | null;
  youtube: PlatformState | null;
  rutube: PlatformState | null;
  attempts: number;
  error: string | null;
  approvedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
};

function toView(row: Row): WeeklyVideoView {
  return {
    id: row.id,
    weekKey: row.weekKey,
    topicKey: row.topicKey,
    topicTitle: VIDEO_TOPICS.find((t) => t.key === row.topicKey)?.title ?? row.topicKey,
    status: row.status,
    trigger: row.trigger,
    title: row.title,
    description: row.description,
    tags: row.tags,
    script: (row.script as unknown as VideoScript | null) ?? null,
    hasVideo: Boolean(row.videoPath),
    hasCover: Boolean(row.coverPath),
    needsRender: needsRender(row.script as unknown as VideoScript | null, row.renderedScriptHash),
    fileSize: row.fileSize,
    durationSec: row.durationSec,
    voiced: row.voiced,
    progress: row.progress,
    message: row.message,
    youtube: readState(row.youtube),
    rutube: readState(row.rutube),
    attempts: row.attempts,
    error: row.error,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

async function readJsonSetting<T>(key: string): Promise<T | null> {
  const row = await db.platformSetting.findUnique({ where: { key } });
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export async function loadWeeklyVideoView(): Promise<{
  settings: VideoSettings;
  current: WeeklyVideoView | null;
  past: WeeklyVideoView[];
  agentSeenAt: string | null;
  youtube: YoutubeConnectionView;
  rutube: { loggedIn: boolean | null; checkedAt: string | null };
  connected: { youtube: boolean; rutube: boolean };
}> {
  const [settings, rows, youtube, seen, rutube, connected] = await Promise.all([
    readVideoSettings(),
    db.weeklyVideo.findMany({ orderBy: { weekKey: "desc" }, take: 6 }),
    youtubeConnection(),
    db.platformSetting.findUnique({ where: { key: AGENT_SEEN_KEY } }),
    readJsonSetting<{ loggedIn?: boolean; checkedAt?: string }>(RUTUBE_STATUS_KEY),
    connectedPlatforms(),
  ]);
  const currentRow = rows.find((r) => r.status !== "cancelled") ?? null;
  const pastRows = rows.filter((r) => r !== currentRow).slice(0, 5);
  return {
    settings,
    current: currentRow ? toView(currentRow) : null,
    past: pastRows.map(toView),
    agentSeenAt: seen?.value || null,
    youtube,
    connected,
    rutube: { loggedIn: typeof rutube?.loggedIn === "boolean" ? rutube.loggedIn : null, checkedAt: rutube?.checkedAt ?? null },
  };
}
